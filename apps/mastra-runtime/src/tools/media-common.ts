import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname } from "node:path";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";

// Shared plumbing for the video/audio post-production tools and the browser
// recorder: chat-display upload for finished videos, an ffmpeg runner, the
// per-container encoder choice, and small pure parsers. Kept free of
// tool-specific logic on purpose.

/** What the chat-display lane accepts for agent-made media (the presign `kind`). */
const CHAT_MEDIA_TYPES = {
  webm: "video/webm",
  mp4: "video/mp4",
  gif: "image/gif",
} as const;
type ChatMediaKind = keyof typeof CHAT_MEDIA_TYPES;

/**
 * Upload a finished video (webm or mp4) — or an animated GIF — to R2 through
 * the control plane and return the stable serving path the chat UI renders
 * inline (`/api/browser-screenshots/…`). The kind follows the file's
 * extension; anything else is treated as webm, the recordings' format.
 * Null on any failure — callers report the miss and keep the on-disk file;
 * there is deliberately no inline-base64 fallback for video.
 */
export async function uploadVideoForChat(
  filePath: string,
  logTag: string,
): Promise<string | null> {
  const ext = extname(filePath).slice(1).toLowerCase();
  const kind: ChatMediaKind = ext === "mp4" || ext === "gif" ? ext : "webm";
  const env = loadEnv();
  if (!env.agentOsApiUrl) return null;
  try {
    const mint = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/browser-screenshots`,
      env.gatewaySecret,
      { tenantId: env.tenantId, kind },
      { timeoutMs: 10_000 },
    );
    if (!mint.ok) {
      // A control plane predating mp4/gif presigns answers 400 for those
      // kinds; webm is accepted by every one since browser_record.
      console.warn(`[${logTag}] presign mint failed (HTTP ${mint.status}) kind=${kind}`);
      return null;
    }
    const body = (await mint.json().catch(() => null)) as
      | { uploadUrl?: unknown; imagePath?: unknown }
      | null;
    if (typeof body?.uploadUrl !== "string" || typeof body?.imagePath !== "string") return null;
    // A control plane predating `kind` mints a PNG presign; PUTting video
    // against it fails the signature, which lands in the catch below.
    if (!body.imagePath.endsWith(`.${kind}`)) {
      console.warn(`[${logTag}] control plane does not support ${kind} uploads yet`);
      return null;
    }
    const put = await fetch(body.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": CHAT_MEDIA_TYPES[kind] },
      body: new Uint8Array(readFileSync(filePath)),
      signal: AbortSignal.timeout(120_000),
    });
    if (!put.ok) {
      console.warn(`[${logTag}] R2 upload failed (HTTP ${put.status})`);
      return null;
    }
    return body.imagePath;
  } catch (err) {
    console.warn(`[${logTag}] upload errored`, err);
    return null;
  }
}

// --- containers ------------------------------------------------------------------

/**
 * The two containers the video tools write. WebM is the recordings' format
 * (`browser_record`); MP4 is what generated video (`video_generate`) and most
 * uploads arrive in — and what people can post anywhere. H.264/AAC cannot be
 * stream-copied into WebM, so a tool that copies has to stay in the source's
 * container unless it re-encodes.
 */
export type VideoContainer = "mp4" | "webm";

const MP4_EXTENSIONS = new Set([".mp4", ".m4v", ".mov"]);

/** The container a file's derivatives default to: MP4 for MP4/MOV sources, WebM otherwise. */
export function videoContainerFor(path: string): VideoContainer {
  return MP4_EXTENSIONS.has(extname(path.trim()).toLowerCase()) ? "mp4" : "webm";
}

/** Re-encode flags for the container's video codec (H.264 / VP8). */
export function videoEncodeArgs(container: VideoContainer): string[] {
  return container === "mp4"
    ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
    : [
        "-c:v", "libvpx", "-b:v", "1200k", "-crf", "12", "-qmin", "0", "-qmax", "48",
        "-deadline", "realtime", "-cpu-used", "5",
      ];
}

/** Encode flags for the container's audio codec (AAC / Opus). */
export function audioEncodeArgs(container: VideoContainer): string[] {
  return container === "mp4" ? ["-c:a", "aac", "-b:a", "160k"] : ["-c:a", "libopus", "-b:a", "96k"];
}

/** Container flags that go right before the output path (MP4: playable before it fully loads). */
export function containerArgs(container: VideoContainer): string[] {
  return container === "mp4" ? ["-movflags", "+faststart"] : [];
}

/**
 * The output path for a derived video. A requested path keeps its name and
 * picks the container by its extension (`.mp4` / `.webm`; anything else
 * gets the source's container appended). The default is
 * `<stem>-<suffix>.<ext>` next to the source, in the source's container.
 */
export function normalizeVideoOutputPath(
  requested: string | undefined,
  sourceRel: string,
  suffix: string,
): string {
  const sourceContainer = videoContainerFor(sourceRel);
  if (requested && requested.trim()) {
    const rel = requested.trim().split("\\").join("/");
    const ext = extname(rel).toLowerCase();
    if (ext === ".mp4" || ext === ".webm") return rel;
    return `${rel}.${sourceContainer}`;
  }
  const source = sourceRel.trim().split("\\").join("/");
  const stem = source.replace(/\.[a-z0-9]+$/i, "");
  return `${stem}-${suffix}.${sourceContainer}`;
}

/**
 * Run ffmpeg to completion. Rejects with the stderr tail — ffmpeg's actual
 * diagnostic — rather than a bare exit code.
 */
export function runFfmpeg(binPath: string, args: readonly string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(binPath, ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`));
    });
  });
}

/**
 * A media file's duration in seconds, parsed from `ffmpeg -i`'s banner
 * (`Duration: HH:MM:SS.cc`) — works on any container without needing ffprobe.
 * Null when ffmpeg does not report one.
 */
export function mediaDurationSeconds(binPath: string, filePath: string): number | null {
  const probe = spawnSync(binPath, ["-hide_banner", "-i", filePath], {
    encoding: "utf8",
    timeout: 15_000,
  });
  // `ffmpeg -i` with no output always exits non-zero; the banner is on stderr.
  const banner = `${probe.stderr ?? ""}${probe.stdout ?? ""}`;
  return parseDurationBanner(banner);
}

/** What a video tool needs to know about a media file before it touches it. */
export type MediaInfo = {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
};

/** Duration, frame size, frame rate, and which streams exist — from the same `ffmpeg -i` banner. */
export function probeMedia(binPath: string, filePath: string): MediaInfo {
  const probe = spawnSync(binPath, ["-hide_banner", "-i", filePath], {
    encoding: "utf8",
    timeout: 15_000,
  });
  return parseMediaBanner(`${probe.stderr ?? ""}${probe.stdout ?? ""}`);
}

/**
 * A picture's size as it is displayed. A phone photo is often stored on its
 * side with a rotation tag: the file's header gives the stored size, so this
 * decodes one frame and reads the size ffmpeg hands on, rotation applied.
 * Null when ffmpeg cannot say.
 */
export function displayedPictureSize(
  binPath: string,
  filePath: string,
): { width: number; height: number } | null {
  const probe = spawnSync(binPath, ["-hide_banner", "-i", filePath, "-frames:v", "1", "-f", "null", "-"], {
    encoding: "utf8",
    timeout: 15_000,
  });
  const banner = `${probe.stderr ?? ""}${probe.stdout ?? ""}`;
  const output = banner.lastIndexOf("Output #0");
  if (output < 0) return null;
  const info = parseMediaBanner(banner.slice(output));
  return info.width && info.height ? { width: info.width, height: info.height } : null;
}

/** Pure parser behind `probeMedia` — exported for the unit tests. */
export function parseMediaBanner(banner: string): MediaInfo {
  const videoLine = /Stream #[^\n]*?: Video: ([^\n]*)/.exec(banner)?.[1] ?? null;
  // The frame size is the first `WxH` after the codec/pixel format, e.g.
  // `h264 (High), yuv420p(progressive), 1280x720 [SAR 1:1 DAR 16:9], 24 fps`.
  const size = videoLine ? /(?:^|[\s,])(\d{2,5})x(\d{2,5})(?=[\s,]|$)/.exec(videoLine) : null;
  const fps = videoLine ? /([\d.]+) fps/.exec(videoLine) : null;
  return {
    durationSeconds: parseDurationBanner(banner),
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    fps: fps && Number(fps[1]) > 0 ? Number(fps[1]) : null,
    hasVideo: videoLine !== null,
    hasAudio: /Stream #[^\n]*?: Audio: /.test(banner),
  };
}

/**
 * Write one frame of a video as a PNG: at a timestamp, the first frame, or
 * the LAST one — the frame a continuation shot starts from. The last frame
 * is found by seeking to the final second and letting `-update` overwrite
 * the output with every frame decoded, so the file ends on the true last
 * frame whatever the clip's frame rate.
 */
export async function extractFrame(
  binPath: string,
  videoAbs: string,
  outAbs: string,
  at: number | "first" | "last",
): Promise<void> {
  const args =
    at === "last"
      ? ["-sseof", "-1", "-i", videoAbs, "-update", "1", "-an", outAbs]
      : ["-ss", (at === "first" ? 0 : at).toFixed(3), "-i", videoAbs, "-frames:v", "1", "-an", outAbs];
  await runFfmpeg(binPath, args);
}

/** Pure parser behind `mediaDurationSeconds` — exported for the unit tests. */
export function parseDurationBanner(banner: string): number | null {
  const m = /Duration:\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(banner);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(s)) return null;
  return h * 3600 + min * 60 + s;
}

/**
 * A WAV file's duration from its RIFF headers (`fmt ` byte rate + `data`
 * size) — exact for the PCM files the speech API returns, no decoder needed.
 * Pure — exported for the unit tests. Null when the buffer is not RIFF/WAVE.
 */
export function wavDurationSeconds(buf: Buffer): number | null {
  if (buf.length < 12) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let byteRate: number | null = null;
  let dataBytes: number | null = null;
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = buf.toString("ascii", i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    if (id === "fmt " && i + 16 <= buf.length) {
      byteRate = buf.readUInt32LE(i + 16);
    } else if (id === "data") {
      // The speech API streams WAV with an unknown-length data header
      // (0 or 0xffffffff): everything after the header is samples.
      dataBytes = size === 0 || size === 0xffffffff ? buf.length - (i + 8) : size;
      break;
    }
    // Chunks are word-aligned.
    i += 8 + size + (size % 2);
  }
  if (!byteRate || dataBytes === null || dataBytes < 0) return null;
  return dataBytes / byteRate;
}

/**
 * Raw mono 16-bit little-endian PCM wrapped in a canonical 44-byte WAV header
 * — what `text_to_speech` writes, since the realtime voice model streams bare
 * samples. The inverse of `wavDurationSeconds`. Pure — exported for the tests.
 */
export function pcm16Wav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
