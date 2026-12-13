import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Short-clip recording for the browser tools (`browser_record`).
//
// The capture is a CDP `Page.startScreencast` on the agent's own page: frames
// arrive only when the page repaints, per page (not per display), so parallel
// agents sharing the one Xvfb display never bleed into each other's clips the
// way an x11grab of DISPLAY would. Frames are staged on the container FS (not
// the tenant volume — a recording is transient), then assembled into a webm at
// stop time by ffmpeg.
//
// "Zoom follows the action" is an ENCODE-time effect, not a page mutation: the
// page is never scaled or scrolled to get the shot (that would move the very
// element refs the agent is about to click). Instead, listeners injected via
// CDP report where clicks/typing land, and those (time, x, y) events become a
// piecewise `zoompan` expression — zoom in as an action happens, hold, pan to
// the next one, ease back out. The plan/expression builders are pure and
// unit-tested; only the capture/encode shell around them touches IO.
//
// ffmpeg: the runtime image bakes the Debian build (the `zoompan` filter is
// the whole point — Playwright's bundled ffmpeg ships only crop/scale/pad).
// When only the bundled binary is available (dev boxes), the clip still
// encodes, just without the zoom effect.

// --- Tunables ----------------------------------------------------------------

export const RECORD_LIMITS = {
  /** Output frame rate of the encoded clip. */
  fps: 20,
  /** Hard cap on capture length; `start` clamps its `max_seconds` to this. */
  maxDurationMs: 120_000,
  /** Default auto-stop when `start` gives no `max_seconds`. */
  defaultDurationMs: 60_000,
  /** Stop capturing past this many frames (disk/encode-time guard). */
  maxFrames: 1_500,
  /** Stop capturing past this many staged JPEG bytes. */
  maxCaptureBytes: 256 * 1024 * 1024,
  /**
   * Render at 2× the CSS viewport while recording (CDP device-metrics
   * override) so the zoomed crop has real pixels instead of upscale blur.
   */
  captureScale: 2,
  jpegQuality: 70,
  /**
   * Screencast sends up to one frame per vsync; every 3rd of 60 Hz ≈ the
   * 20 fps output rate, so we never stage frames the encode would drop.
   */
  everyNthFrame: 3,
} as const;

export const ZOOM_DEFAULTS = {
  /** Zoom factor at full focus. */
  zoom: 1.8,
  /** The clip starts zooming this long before the action that triggered it. */
  leadMs: 700,
  /** Stay zoomed this long after the last action of a burst. */
  holdMs: 1600,
  /** Actions closer than this share one zoom segment (pan between them). */
  mergeGapMs: 2500,
  /** Zoom in/out ramp length. */
  rampMs: 600,
  /** Pan time between actions inside one segment. */
  panMs: 400,
  /** Expression-size guards. */
  maxSegments: 12,
  maxKeyframesPerSegment: 8,
  /** Segments shorter than this after clamping aren't worth the wobble. */
  minSegmentMs: 400,
} as const;

export type ZoomOptions = { [K in keyof typeof ZOOM_DEFAULTS]: number };

export const RIPPLE_DEFAULTS = {
  /** Ripple diameter at full expansion, in CSS px (scaled by coordScale). */
  cssSize: 96,
  /** Animation length in frames, rendered at the clip fps (14 ≈ 700 ms). */
  frames: 14,
  /** Hard cap on rendered ripples — each one is an ffmpeg overlay branch. */
  maxRipples: 24,
  /** Ripple ring RGB — amber, legible on both light and dark pages. */
  color: { r: 255, g: 145, b: 0 },
} as const;

// --- Zoom plan (pure) --------------------------------------------------------

/** What kind of interaction produced an event — clicks additionally get a
 *  visible ripple at encode time; all kinds steer the zoom camera. */
export type FocusKind = "click" | "focus" | "input";

/** One page interaction: ms since recording start, CSS-px viewport coords. */
export type FocusEvent = { tMs: number; x: number; y: number; kind: FocusKind };

export type FocusSegment = {
  startMs: number;
  endMs: number;
  /** Where the camera looks over the segment, in event order. */
  keyframes: FocusEvent[];
};

/**
 * Group raw interaction events into non-overlapping camera segments: nearby
 * events merge (the camera pans between them instead of bouncing out and back
 * in), each segment gets lead-in/hold padding, and the result is clamped to
 * the clip. Pure — exported for the unit tests.
 */
export function buildFocusSegments(
  events: readonly FocusEvent[],
  durationMs: number,
  o: ZoomOptions = ZOOM_DEFAULTS,
): FocusSegment[] {
  const sorted = events
    .filter((e) => Number.isFinite(e.tMs) && Number.isFinite(e.x) && Number.isFinite(e.y))
    .filter((e) => e.tMs >= 0 && e.tMs <= durationMs)
    .sort((a, b) => a.tMs - b.tMs);

  const groups: FocusEvent[][] = [];
  for (const e of sorted) {
    const current = groups[groups.length - 1];
    const currentLast = current?.at(-1);
    if (current && currentLast && e.tMs - currentLast.tMs <= o.mergeGapMs) current.push(e);
    else groups.push([e]);
  }

  const merged: FocusSegment[] = [];
  for (const g of groups) {
    const first = g[0];
    const last = g.at(-1);
    if (!first || !last) continue;
    const seg: FocusSegment = {
      startMs: Math.max(0, first.tMs - o.leadMs),
      endMs: Math.min(durationMs, last.tMs + o.holdMs),
      keyframes: g.slice(0, o.maxKeyframesPerSegment),
    };
    const prev = merged[merged.length - 1];
    // Lead/hold padding can make neighbours overlap even though the raw
    // groups were > mergeGap apart — fold those together too.
    if (prev && seg.startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, seg.endMs);
      prev.keyframes = [...prev.keyframes, ...seg.keyframes].slice(0, o.maxKeyframesPerSegment);
    } else {
      merged.push(seg);
    }
  }
  return merged.filter((s) => s.endMs - s.startMs >= o.minSegmentMs).slice(0, o.maxSegments);
}

/**
 * Compile the segments into ffmpeg `zoompan` z/x/y expressions.
 *
 * Time is derived from the input frame counter (`in`/fps) rather than the
 * `it` timestamp variable — deterministic for a piped image sequence and
 * immune to version quirks around timestamps on image inputs. Zoom is a
 * trapezoid per segment (ramp in — hold — ramp out); the camera centre is the
 * first keyframe, panning linearly to each subsequent one; between segments
 * zoom is 1 so the centre term is inert. `frame` is the real (scaled) frame
 * size; `coordScale` maps CSS-px event coords onto it. Pure — exported for
 * the unit tests.
 */
export function zoomFilterExpressions(
  segments: readonly FocusSegment[],
  frame: { width: number; height: number },
  coordScale: number,
  o: ZoomOptions = ZOOM_DEFAULTS,
  fps: number = RECORD_LIMITS.fps,
): { z: string; x: string; y: string } | null {
  if (segments.length === 0) return null;
  const t = `(in/${fps})`;
  const num = (v: number): string => {
    const rounded = Math.round(v * 1000) / 1000;
    return Object.is(rounded, -0) ? "0" : String(rounded);
  };
  const clampX = (v: number) => Math.min(Math.max(v * coordScale, 0), frame.width);
  const clampY = (v: number) => Math.min(Math.max(v * coordScale, 0), frame.height);

  const windows: string[] = [];
  const betweens: string[] = [];
  const centersX: string[] = [];
  const centersY: string[] = [];
  for (const seg of segments) {
    const first = seg.keyframes[0];
    if (!first) continue; // buildFocusSegments never emits an empty segment
    const S = seg.startMs / 1000;
    const E = seg.endMs / 1000;
    // A clamped segment may be too short for the full ramp — shrink it so the
    // trapezoid still reaches zoom 1 at both edges.
    const ramp = Math.max(0.05, Math.min(o.rampMs / 1000, (E - S) / 2 - 0.05));
    windows.push(`clip(min((${t}-${num(S)})/${num(ramp)},(${num(E)}-${t})/${num(ramp)}),0,1)`);
    betweens.push(`between(${t},${num(S)},${num(E)})`);

    let cx = num(clampX(first.x));
    let cy = num(clampY(first.y));
    const pan = o.panMs / 1000;
    let prev = first;
    for (const k of seg.keyframes.slice(1)) {
      const dx = clampX(k.x) - clampX(prev.x);
      const dy = clampY(k.y) - clampY(prev.y);
      const ridge = `clip((${t}-${num(k.tMs / 1000)})/${num(pan)},0,1)`;
      if (dx !== 0) cx += `+${num(dx)}*${ridge}`;
      if (dy !== 0) cy += `+${num(dy)}*${ridge}`;
      prev = k;
    }
    centersX.push(`(${cx})`);
    centersY.push(`(${cy})`);
  }
  if (windows.length === 0) return null;

  const anyActive = betweens.join("+");
  const z = `1+${num(o.zoom - 1)}*(${windows.join("+")})`;
  const cxExpr = `${segments.map((_, i) => `${betweens[i]}*${centersX[i]}`).join("+")}+(1-(${anyActive}))*iw/2`;
  const cyExpr = `${segments.map((_, i) => `${betweens[i]}*${centersY[i]}`).join("+")}+(1-(${anyActive}))*ih/2`;
  return {
    z,
    x: `clip((${cxExpr})-iw/(2*zoom),0,iw-iw/zoom)`,
    y: `clip((${cyExpr})-ih/(2*zoom),0,ih-ih/zoom)`,
  };
}

// --- Click ripples (pure) ----------------------------------------------------
// Clips carry no mouse cursor (the screencast captures the page surface, not a
// pointer), so a viewer sees pages change with no visible cause. Each click
// gets an expanding, fading ring composited at ENCODE time — same philosophy
// as the zoom: the live page is never touched. The overlay runs UPSTREAM of
// zoompan, so ripples live in page coordinates and zoom/pan with the content.

/** One ripple: when (ms since recording start) and where (CSS px). */
export type ClickRipple = { tMs: number; x: number; y: number };

/**
 * Pick which events get a ripple: trusted clicks only (typing and focus steer
 * the camera but should not splash), clamped to the clip, capped. Pure —
 * exported for the unit tests.
 */
export function planClickRipples(
  events: readonly FocusEvent[],
  durationMs: number,
  max: number = RIPPLE_DEFAULTS.maxRipples,
): ClickRipple[] {
  return events
    .filter((e) => e.kind === "click")
    .filter((e) => Number.isFinite(e.tMs) && Number.isFinite(e.x) && Number.isFinite(e.y))
    .filter((e) => e.tMs >= 0 && e.tMs <= durationMs)
    .sort((a, b) => a.tMs - b.tMs)
    .slice(0, max)
    .map((e) => ({ tMs: e.tMs, x: e.x, y: e.y }));
}

/**
 * Render the ripple animation as raw RGBA frames (concatenated, straight
 * alpha) — fed to ffmpeg as a `rawvideo` input, so no image encoder is
 * needed. An expanding ring with a soft edge that fades out; a small centre
 * dot marks the exact click point on the first frames. Pure — exported for
 * the unit tests.
 */
export function renderRippleSprite(
  sizePx: number,
  frameCount: number = RIPPLE_DEFAULTS.frames,
  color: { r: number; g: number; b: number } = RIPPLE_DEFAULTS.color,
): Buffer {
  const size = Math.max(8, Math.round(sizePx));
  const c = (size - 1) / 2;
  const out = Buffer.alloc(size * size * 4 * frameCount);
  // 1.5px soft edge on both sides of the ring, so it reads as a ring rather
  // than an aliased circle even at small radii.
  const feather = 1.5;
  const smooth = (edge0: number, edge1: number, v: number): number => {
    const t = Math.min(Math.max((v - edge0) / (edge1 - edge0), 0), 1);
    return t * t * (3 - 2 * t);
  };
  for (let f = 0; f < frameCount; f++) {
    const p = frameCount > 1 ? f / (frameCount - 1) : 1; // 0 → 1
    const radius = (size / 2) * (0.34 + 0.6 * p);
    const ringW = size * 0.11 * (1 - 0.35 * p);
    const fade = Math.pow(1 - p, 1.1) * 0.95;
    // Translucent fill inside the ring — keeps the splash legible on busy or
    // saturated backgrounds where a thin ring alone would vanish.
    const fillFade = Math.pow(1 - p, 1.6) * 0.3;
    const dotR = size * 0.06;
    const dotFade = Math.pow(Math.max(0, 1 - p * 2.5), 1.5) * 0.95;
    const base = f * size * size * 4;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - c, y - c);
        const ring =
          smooth(radius - ringW / 2 - feather, radius - ringW / 2, d) *
          (1 - smooth(radius + ringW / 2, radius + ringW / 2 + feather, d));
        const fill = 1 - smooth(radius - ringW / 2 - feather, radius - ringW / 2, d);
        const dot = 1 - smooth(dotR, dotR + feather, d);
        const alpha = Math.min(1, ring * fade + fill * fillFade + dot * dotFade);
        if (alpha <= 0) continue;
        const i = base + (y * size + x) * 4;
        out[i] = color.r;
        out[i + 1] = color.g;
        out[i + 2] = color.b;
        out[i + 3] = Math.round(alpha * 255);
      }
    }
  }
  return out;
}

/**
 * Build the `-filter_complex` chain that composites the ripple sprite (input
 * `[1:v]`) onto the base frames (input `[0:v]`) once per click. Each branch is
 * front-padded with transparent frames (`tpad start_mode=add`) so its first
 * frame exists at t=0 — overlay never stalls waiting for a delayed stream —
 * and `eof_action=pass` lets the base run on after the ripple ends. Returns
 * the chain writing `[rippled]`. Pure — exported for the unit tests.
 */
export function rippleFilterChain(
  ripples: readonly ClickRipple[],
  frame: { width: number; height: number },
  coordScale: number,
  spriteSize: number,
): string | null {
  if (ripples.length === 0) return null;
  const clampX = (v: number) => Math.min(Math.max(v * coordScale, 0), frame.width);
  const clampY = (v: number) => Math.min(Math.max(v * coordScale, 0), frame.height);
  const n = ripples.length;
  const splits = ripples.map((_, i) => `[rs${i}]`).join("");
  const parts: string[] = [`[1:v]split=${n}${splits}`];
  let prev = "[0:v]";
  for (let i = 0; i < n; i++) {
    const r = ripples[i];
    if (!r) continue;
    const t = Math.max(0, r.tMs / 1000);
    const x = Math.round(clampX(r.x) - spriteSize / 2);
    const y = Math.round(clampY(r.y) - spriteSize / 2);
    const startSec = (Math.round(t * 1000) / 1000).toFixed(3);
    parts.push(`[rs${i}]tpad=start_duration=${startSec}:start_mode=add:color=black@0.0[rp${i}]`);
    const out = i === n - 1 ? "[rippled]" : `[rb${i}]`;
    parts.push(`${prev}[rp${i}]overlay=eof_action=pass:x=${x}:y=${y}${out}`);
    prev = `[rb${i}]`;
  }
  return parts.join(";");
}

/**
 * Screencast frames arrive only on repaint (variable rate); the encode wants a
 * constant-fps sequence. For each output tick, pick the index of the latest
 * source frame at or before it (the first frame backfills any leading gap).
 * Pure — exported for the unit tests.
 */
export function resampleTimeline(
  frameTimesMs: readonly number[],
  fps: number,
  durationMs: number,
): number[] {
  if (frameTimesMs.length === 0) return [];
  const step = 1000 / fps;
  const ticks = Math.max(1, Math.round(durationMs / step));
  const out: number[] = [];
  let src = 0;
  for (let i = 0; i < ticks; i++) {
    const tick = i * step;
    while (src + 1 < frameTimesMs.length && (frameTimesMs[src + 1] ?? Infinity) <= tick) src++;
    out.push(src);
  }
  return out;
}

/**
 * Width/height from a JPEG's SOF header — enough to size the encode without a
 * decode dependency. Pure — exported for the unit tests.
 */
export function jpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === undefined) return null;
    // Standalone markers (no length field): fill bytes, SOI, RSTn, TEM.
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9) return null; // EOI before any SOF

    const len = buf.readUInt16BE(i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

// --- ffmpeg resolution -------------------------------------------------------

export type FfmpegBinary = { path: string; hasZoompan: boolean };

let cachedFfmpeg: FfmpegBinary | null | undefined;

function* ffmpegCandidates(): Generator<string> {
  if (process.env.FUNFO_FFMPEG) yield process.env.FUNFO_FFMPEG;
  // The runtime image bakes Debian ffmpeg (full filter set, incl. zoompan).
  yield "ffmpeg";
  // Playwright's bundled build (crop/scale/pad + VP8 only) — last resort so a
  // dev box without system ffmpeg still records, just without the zoom effect.
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || "/ms-playwright";
  let entries: string[] = [];
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const dir of entries) {
    if (dir.startsWith("ffmpeg")) yield join(root, dir, "ffmpeg-linux");
  }
}

/**
 * Locate a usable ffmpeg and whether it carries `zoompan`. `-h filter=zoompan`
 * exits 0 either way; presence is signalled by "Filter zoompan" in the output.
 * Cached for the process lifetime.
 */
export function resolveFfmpeg(): FfmpegBinary | null {
  if (cachedFfmpeg !== undefined) return cachedFfmpeg;
  cachedFfmpeg = null;
  for (const candidate of ffmpegCandidates()) {
    const probe = spawnSync(candidate, ["-hide_banner", "-h", "filter=zoompan"], {
      encoding: "utf8",
      timeout: 10_000,
    });
    if (probe.error || probe.status !== 0) continue;
    const output = `${probe.stdout ?? ""}${probe.stderr ?? ""}`;
    cachedFfmpeg = { path: candidate, hasZoompan: /Filter zoompan/i.test(output) };
    break;
  }
  return cachedFfmpeg;
}

/** Test hook: reset the process-wide ffmpeg cache. */
export function resetFfmpegCacheForTest(): void {
  cachedFfmpeg = undefined;
}

// --- Encode ------------------------------------------------------------------

type StagedFrame = { file: string; tMs: number };

async function encodeClip(opts: {
  ffmpeg: FfmpegBinary;
  frames: readonly StagedFrame[];
  durationMs: number;
  events: readonly FocusEvent[];
  viewport: { width: number; height: number };
  zoomEnabled: boolean;
  outFile: string;
}): Promise<{ zoomApplied: boolean; rippleCount: number }> {
  const firstFrame = opts.frames[0];
  if (!firstFrame) throw new Error("no frames to encode");
  const dims = jpegDimensions(readFileSync(firstFrame.file)) ?? opts.viewport;
  const coordScale = dims.width / opts.viewport.width;
  const fps = RECORD_LIMITS.fps;

  // `hasZoompan` marks the full Debian build — the ripple filters (overlay,
  // tpad, split) ride along with it; Playwright's bundled ffmpeg has neither.
  const wantEffects = opts.ffmpeg.hasZoompan;
  const expressions =
    opts.zoomEnabled && wantEffects
      ? zoomFilterExpressions(buildFocusSegments(opts.events, opts.durationMs), dims, coordScale)
      : null;
  const ripples = wantEffects ? planClickRipples(opts.events, opts.durationMs) : [];
  const spriteSize = Math.max(8, Math.round(RIPPLE_DEFAULTS.cssSize * coordScale));
  const rippleChain = rippleFilterChain(ripples, dims, coordScale, spriteSize);
  // Output at the CSS viewport size (even dimensions for yuv420p): the 2×
  // capture exists to feed the zoom real pixels, not to double the file.
  const outW = opts.viewport.width & ~1;
  const outH = opts.viewport.height & ~1;
  // `fps=` pins zoompan's OUTPUT rate to the input rate — its default is 25,
  // which silently retimed every zoomed clip to play 1.25× fast (a 26s
  // capture showed as 0:20) and would desync any audio merged in later.
  const zoomTail = expressions
    ? `zoompan=z='${expressions.z}':x='${expressions.x}':y='${expressions.y}':d=1:s=${outW}x${outH}:fps=${fps},format=yuv420p`
    : null;

  let rippleArgs: string[] = [];
  let filters: string[];
  if (rippleChain) {
    // Ripples need a second input (the sprite) → -filter_complex. The
    // overlays preserve the base frame count and run before zoompan, so the
    // zoom expressions' frame-counter timing is untouched.
    const spritePath = join(dirname(opts.outFile), "ripple.rgba");
    writeFileSync(spritePath, renderRippleSprite(spriteSize));
    rippleArgs = [
      "-f", "rawvideo",
      "-pix_fmt", "rgba",
      "-s", `${spriteSize}x${spriteSize}`,
      "-r", String(fps),
      "-i", spritePath,
    ];
    const tail = zoomTail ?? `scale=${outW}:${outH},format=yuv420p`;
    filters = ["-filter_complex", `${rippleChain};[rippled]${tail}[vout]`, "-map", "[vout]"];
  } else {
    filters = zoomTail
      ? ["-vf", zoomTail]
      : dims.width !== outW || dims.height !== outH
        ? ["-vf", `scale=${outW}:${outH}`]
        : [];
  }

  const args = [
    "-hide_banner",
    "-loglevel", "error",
    "-y",
    "-f", "image2pipe",
    "-framerate", String(fps),
    "-c:v", "mjpeg",
    "-i", "pipe:0",
    ...rippleArgs,
    ...filters,
    "-c:v", "libvpx",
    "-b:v", "1200k",
    "-crf", "12",
    "-qmin", "0",
    "-qmax", "48",
    "-deadline", "realtime",
    "-cpu-used", "5",
    "-an",
    opts.outFile,
  ];

  const order = resampleTimeline(
    opts.frames.map((f) => f.tMs),
    fps,
    opts.durationMs,
  );

  await new Promise<void>((resolve, reject) => {
    const child = spawn(opts.ffmpeg.path, args, { stdio: ["pipe", "ignore", "pipe"] });
    // An early ffmpeg exit makes stdin writes EPIPE; without a handler that
    // becomes an uncaught stream error. The close handler carries the report.
    child.stdin.on("error", () => undefined);
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`));
    });

    void (async () => {
      // Duplicate ticks reuse the previously read buffer — duplicates are
      // always consecutive, so at most one frame is resident at a time.
      let lastIndex = -1;
      let lastBuf: Buffer | null = null;
      try {
        for (const index of order) {
          if (index !== lastIndex) {
            const frame = opts.frames[index];
            if (!frame) continue;
            lastBuf = readFileSync(frame.file);
            lastIndex = index;
          }
          if (!lastBuf) continue;
          if (!child.stdin.write(lastBuf)) {
            await new Promise<void>((drained) => child.stdin.once("drain", drained));
          }
        }
      } catch {
        // Writing can fail if ffmpeg died first; the close handler carries
        // the real diagnostic.
      } finally {
        child.stdin.end();
      }
    })();
  });

  return { zoomApplied: expressions !== null, rippleCount: rippleChain ? ripples.length : 0 };
}

// --- Capture -----------------------------------------------------------------

/**
 * The one binding name the injected listener script reports through. Exported
 * for the unit tests.
 */
export const FOCUS_BINDING = "__agentOsRecordTap";

// Installed via Page.addScriptToEvaluateOnNewDocument (so it survives
// navigations) AND evaluated once into the already-loaded document. Reports
// clicks by pointer position and typing/focus/selection by the target
// element's centre. Passive capture-phase listeners: observation only, no
// page impact. Exported for the unit tests (evaluated in a stub DOM).
//
// Only trusted events steer the camera: a synthetic click the page dispatches
// on itself (el.click()) carries clientX/Y (0,0) and would zoom the clip into
// the top-left corner. Trusted clicks can land at (0,0) too (keyboard
// activation), so those fall back to the target's centre. The `input`
// listener is what tracks typing — an autofocused field (e.g. a search
// homepage) fires no focusin for a fill that happens mid-recording.
export const FOCUS_LISTENER_SOURCE = `(() => {
  if (window.${FOCUS_BINDING}__installed) return;
  window.${FOCUS_BINDING}__installed = true;
  const send = (k, x, y) => {
    try { window.${FOCUS_BINDING}(JSON.stringify({ t: Date.now(), k, x, y })); } catch {}
  };
  const centerOf = (el) => {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    const r = el.getBoundingClientRect();
    return r.width || r.height ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  };
  addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    if (e.clientX || e.clientY) { send('click', e.clientX, e.clientY); return; }
    const c = centerOf(e.target);
    if (c) send('click', c.x, c.y);
  }, { capture: true, passive: true });
  const fromTarget = (k) => (e) => {
    if (!e.isTrusted) return;
    const c = centerOf(e.target);
    if (c) send(k, c.x, c.y);
  };
  addEventListener('focusin', fromTarget('focus'), { capture: true, passive: true });
  addEventListener('input', fromTarget('input'), { capture: true, passive: true });
  addEventListener('change', fromTarget('focus'), { capture: true, passive: true });
})();`;

/** The minimal shape of a Playwright CDPSession, kept structural on purpose. */
type CdpSessionLike = {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, handler: (payload: never) => void): void;
  detach(): Promise<void>;
};

/** The minimal shape of a Playwright Page this module needs. */
export type RecorderPageLike = {
  context(): { newCDPSession(page: unknown): Promise<unknown> };
  /** The size Playwright keeps for the page; null when it follows its window. */
  viewportSize?(): { width: number; height: number } | null;
  setViewportSize?(size: { width: number; height: number }): Promise<void>;
};

/**
 * Put the page back to the size Playwright keeps for it, once this module's
 * own device-metrics override is gone.
 *
 * Clearing an override does not hand the page back to Playwright's. It turns
 * emulation off for the page, which then takes the real size of its window
 * (1288 x 844 for a 1280 x 800 page) and the real pixel density of its
 * screen, and keeps them: every screenshot after a clip was that odd size,
 * and a click through the live view, which maps onto 1280 x 800, landed up to
 * 44 pixels above where it was aimed. Playwright still believes the size it
 * set, so asking it for that size again does nothing. Asking for another size
 * and then for the right one makes it send its override again: two resizes
 * at the end of a clip, where there used to be one that stayed wrong.
 *
 * Resolves whether the size was put back. A page that is gone, or one that
 * cannot be resized, is left as it is. Exported for the unit test.
 */
export async function restorePageSize(
  page: RecorderPageLike,
  fallback: { width: number; height: number },
): Promise<boolean> {
  if (!page.setViewportSize) return false;
  try {
    const size = page.viewportSize?.() ?? fallback;
    const nudged = { width: size.width, height: size.height + 1 };
    await page.setViewportSize(nudged);
    // Whoever gave the page another size in the meantime (the live view
    // fitting it to its panel) has already had Playwright send that one.
    const now = page.viewportSize?.() ?? nudged;
    if (now.width !== nudged.width || now.height !== nudged.height) return true;
    await page.setViewportSize({ width: size.width, height: size.height });
    return true;
  } catch {
    return false;
  }
}

type ScreencastFramePayload = {
  data: string;
  sessionId: number;
  metadata?: { timestamp?: number };
};

export type ClipResult = {
  /** Path of the encoded webm inside the recording's temp dir. */
  file: string;
  durationMs: number;
  frameCount: number;
  actionCount: number;
  zoomApplied: boolean;
  /** How many click ripples were composited into the clip. */
  rippleCount: number;
};

export type RecordingHandle = {
  isActive(): boolean;
  /** Stop capturing (if still on) and encode. Null when nothing was captured. */
  stop(): Promise<ClipResult | null>;
  /** Remove the staged frames + encoded file. Safe to call repeatedly. */
  dispose(): void;
};

/**
 * Start recording the given page. The returned handle owns a temp dir of
 * staged frames until `dispose` is called; `stop` encodes them into a webm
 * inside that same dir. Capture ends on `stop`, on the `maxMs` timer, or on
 * hitting the frame/byte caps — whichever comes first; a page (or browser)
 * that goes away mid-recording simply stops producing frames, and `stop`
 * encodes what was captured.
 */
export async function startClipRecording(
  page: RecorderPageLike,
  viewport: { width: number; height: number },
  opts: { maxMs: number; zoomEnabled: boolean },
): Promise<RecordingHandle> {
  const ffmpeg = resolveFfmpeg();
  if (!ffmpeg) throw new Error("No ffmpeg available on this runtime");

  const cdp = (await page.context().newCDPSession(page)) as CdpSessionLike;
  const dir = mkdtempSync(join(tmpdir(), "agent-os-browser-rec-"));
  const frames: StagedFrame[] = [];
  const events: FocusEvent[] = [];
  let capturedBytes = 0;
  let capturing = true;
  let stopped = false;
  let startEpochMs = 0;
  let captureEndEpochMs: number | null = null;
  let metricsOverridden = false;
  // Declared before the handlers below: a frame-cap endCapture can fire
  // before the timer is armed.
  let timer: NodeJS.Timeout | undefined;

  const endCapture = async (): Promise<void> => {
    if (!capturing) return;
    capturing = false;
    captureEndEpochMs = Date.now();
    clearTimeout(timer);
    if (metricsOverridden) {
      await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => undefined);
    }
    await cdp.send("Page.stopScreencast").catch(() => undefined);
    await cdp.detach().catch(() => undefined);
    // The override is gone, and with it the page's size: put that back.
    if (metricsOverridden) await restorePageSize(page, viewport);
  };

  cdp.on("Runtime.bindingCalled", (payload: never) => {
    const p = payload as { name?: string; payload?: string };
    if (p.name !== FOCUS_BINDING || typeof p.payload !== "string") return;
    try {
      const parsed = JSON.parse(p.payload) as { t?: number; k?: string; x?: number; y?: number };
      if (
        typeof parsed.t === "number" &&
        typeof parsed.x === "number" &&
        typeof parsed.y === "number"
      ) {
        // Unknown kinds degrade to "focus": they still steer the camera but
        // never draw a ripple.
        const kind: FocusKind =
          parsed.k === "click" || parsed.k === "input" ? parsed.k : "focus";
        events.push({ tMs: parsed.t - startEpochMs, x: parsed.x, y: parsed.y, kind });
      }
    } catch {
      // Malformed payloads are dropped; the clip just zooms less.
    }
  });

  cdp.on("Page.screencastFrame", (payload: never) => {
    const frame = payload as ScreencastFramePayload;
    // Ack first: an unacked frame stalls the whole screencast.
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
    if (!capturing || typeof frame.data !== "string") return;
    const buf = Buffer.from(frame.data, "base64");
    const timestampMs =
      typeof frame.metadata?.timestamp === "number"
        ? frame.metadata.timestamp * 1000
        : Date.now();
    const file = join(dir, `frame-${String(frames.length).padStart(6, "0")}.jpg`);
    try {
      writeFileSync(file, buf);
    } catch {
      return; // Out of disk — stop growing, keep what we have.
    }
    frames.push({ file, tMs: Math.max(0, timestampMs - startEpochMs) });
    capturedBytes += buf.length;
    if (frames.length >= RECORD_LIMITS.maxFrames || capturedBytes >= RECORD_LIMITS.maxCaptureBytes) {
      void endCapture();
    }
  });

  await cdp.send("Runtime.addBinding", { name: FOCUS_BINDING });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FOCUS_LISTENER_SOURCE });
  // The current document predates the injection hook — install there directly.
  await cdp
    .send("Runtime.evaluate", { expression: FOCUS_LISTENER_SOURCE, silent: true })
    .catch(() => undefined);
  // 2× render for sharp zoom crops; same CSS size, so layout and element refs
  // are untouched. Best-effort — native sharpness on failure.
  metricsOverridden = await cdp
    .send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: RECORD_LIMITS.captureScale,
      mobile: false,
    })
    .then(
      () => true,
      () => false,
    );

  startEpochMs = Date.now();
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: RECORD_LIMITS.jpegQuality,
    maxWidth: viewport.width * RECORD_LIMITS.captureScale,
    maxHeight: viewport.height * RECORD_LIMITS.captureScale,
    everyNthFrame: RECORD_LIMITS.everyNthFrame,
  });

  const maxMs = Math.min(Math.max(opts.maxMs, 5_000), RECORD_LIMITS.maxDurationMs);
  timer = setTimeout(() => void endCapture(), maxMs);
  timer.unref?.();

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    void endCapture();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Temp-dir cleanup is best-effort.
    }
  };

  return {
    isActive: () => capturing,
    dispose,
    stop: async () => {
      if (stopped || disposed) return null;
      stopped = true;
      await endCapture();
      if (frames.length === 0) return null;
      const durationMs = Math.max(
        (captureEndEpochMs ?? Date.now()) - startEpochMs,
        (frames.at(-1)?.tMs ?? 0) + 1000 / RECORD_LIMITS.fps,
      );
      const outFile = join(dir, "clip.webm");
      const { zoomApplied, rippleCount } = await encodeClip({
        ffmpeg,
        frames,
        durationMs,
        events,
        viewport,
        zoomEnabled: opts.zoomEnabled,
        outFile,
      });
      return {
        file: outFile,
        durationMs,
        frameCount: frames.length,
        actionCount: events.length,
        zoomApplied,
        rippleCount,
      };
    },
  };
}
