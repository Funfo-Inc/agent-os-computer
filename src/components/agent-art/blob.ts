/**
 * Generative agent marks — the seeded blob that replaced the pixel minions.
 *
 * Everything an agent's avatar looks like is DERIVED from its slug: silhouette,
 * gradient, eyes, tilt. Nothing is stored and nothing is hand-drawn, so a new
 * agent has a stable identity the moment it exists, and a new specialist never
 * needs art commissioned for it.
 *
 * This module is pure — no React, no DOM — because it renders three ways:
 *   1. `agent-avatar.tsx` (SVG in the app),
 *   2. `@/lib/agents/avatar-png` (server-side PNG for Slack app icons),
 *   3. tests.
 * Keep it that way; the PNG path in particular runs in a Node route handler.
 *
 * The geometry contract every consumer relies on:
 *   - a 100×100 user-space box, mark centred on (50, 50),
 *   - `rAt(theta)` is the analytic outline radius, which is what lets the PNG
 *     rasterizer fill the shape without a bezier rasteriser (see avatar-png.ts),
 *   - the mark never exceeds radius ~45, leaving room for the glow.
 */

/** The user-space box every mark is authored in. */
export const BLOB_BOX = 100;

/** Below this rendered size a fitted name is decoration, not a label. */
export const LABEL_MIN_AVATAR_PX = 96;

// --- seeded randomness -------------------------------------------------------
//
// FNV-1a, the same hash `sprites.ts` used for the pixel builds, so an agent's
// identity does not shift under existing users just because the renderer
// changed. The salt lets each dial advance independently from one slug.

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32, seeded per (slug, salt). Deterministic across runs and engines. */
function rng(seed: string, salt: string): () => number {
  let a = fnv1a(`${seed || "agent"}#${salt}`);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: () => number, lo: number, hi: number) => lo + r() * (hi - lo);
const choose = <T>(r: () => number, items: T[]): T => items[Math.floor(r() * items.length) % items.length]!;

// --- shape -------------------------------------------------------------------

const LOBES = [4, 5, 6, 7, 8, 9, 10, 12];
const BASE_RADIUS = 28;

export type BlobShape = {
  /** Closed cubic-bezier path in the 100×100 box. */
  path: string;
  /** Analytic outline radius at a world angle, in user-space units. */
  rAt: (theta: number) => number;
  lobes: number;
  amplitude: number;
  jitter: number;
};

/** Closed Catmull-Rom through the sampled points, emitted as cubic beziers. */
function catmullRomClosed(points: [number, number][], tension: number): string {
  const n = points.length;
  let d = `M${points[0]![0].toFixed(2)},${points[0]![1].toFixed(2)}`;
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    const c1x = p1[0] + ((p2[0] - p0[0]) / 6) * tension;
    const c1y = p1[1] + ((p2[1] - p0[1]) / 6) * tension;
    const c2x = p2[0] - ((p3[0] - p1[0]) / 6) * tension;
    const c2y = p2[1] - ((p3[1] - p1[1]) / 6) * tension;
    d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return `${d}Z`;
}

/**
 * Two polar harmonics sampled at every lobe peak and valley, rounded by
 * Catmull-Rom. Few lobes + high amplitude reads as a cloud; many lobes + low
 * amplitude as a scalloped coin.
 *
 * The per-lobe JITTER is load-bearing, not decoration: with pure harmonics
 * every N-lobe blob is a rotation of every other one, and across only 8 lobe
 * counts a 14-agent roster collided five times. An independent 4–12% radius
 * wobble per lobe breaks that regularity — see `blob.test.ts`, which pins the
 * rotation-invariant collision rate.
 */
export function blobShape(seed: string): BlobShape {
  const r = rng(seed, "shape");
  const lobes = choose(r, LOBES);
  const amplitude = between(r, 0.07, lobes <= 5 ? 0.26 : lobes <= 8 ? 0.19 : 0.13);
  const harmonic2 = choose(r, [2, 3, 5]);
  const amplitude2 = between(r, 0, 0.05);
  const phase = r() * Math.PI * 2;
  const rotation = r() * Math.PI * 2;
  const tension = between(r, 1.0, 1.45);

  const samples = lobes * 2;
  const jitterAmount = between(r, 0.04, 0.12);
  const jitter: number[] = [];
  for (let i = 0; i < samples; i += 1) jitter.push(1 + (r() * 2 - 1) * jitterAmount);

  const base = (t: number) =>
    1 + amplitude * Math.cos(lobes * t + phase) + amplitude2 * Math.cos(harmonic2 * t + phase * 1.7);

  /** Smoothstep between adjacent lobe jitters so `rAt` stays continuous. */
  const jitterAt = (t: number) => {
    const f = (t / (Math.PI * 2)) * samples;
    const i0 = ((Math.floor(f) % samples) + samples) % samples;
    const i1 = (i0 + 1) % samples;
    let u = f - Math.floor(f);
    u = u * u * (3 - 2 * u);
    return jitter[i0]! * (1 - u) + jitter[i1]! * u;
  };

  const points: [number, number][] = [];
  for (let i = 0; i < samples; i += 1) {
    const t = (i / samples) * Math.PI * 2;
    const rad = BASE_RADIUS * base(t) * jitter[i]!;
    points.push([50 + rad * Math.cos(t + rotation), 50 + rad * Math.sin(t + rotation)]);
  }

  // Catmull-Rom bulges past its sample points; inflate the analytic radius to
  // match so the PNG fill lands on the same outline the SVG path draws.
  const bulge = 1 + (tension - 1) * 0.28;

  return {
    path: catmullRomClosed(points, tension),
    lobes,
    amplitude,
    jitter: jitterAmount,
    rAt: (theta: number) => {
      const t = (((theta - rotation) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      return BASE_RADIUS * bulge * base(t) * jitterAt(t);
    },
  };
}

// --- colour ------------------------------------------------------------------

export type BlobPalette = {
  hue: number;
  /** Gradient stops, light → mid → deep. */
  light: string;
  mid: string;
  deep: string;
  glow: string;
  /** Gradient axis in degrees. */
  angle: number;
  /**
   * Four colours in a 2×2 arrangement — the brand mark's paint, and no hashed
   * agent ever sets it. When present the renderers skip the linear ramp
   * entirely: each quadrant is a hard field of its colour, re-asserted by a
   * soft radial anchored in that quadrant so the seams cross-blend instead of
   * cutting. The geometry every renderer must agree on lives in `QUAD_CENTER`,
   * `QUAD_RADIUS` and `quadFalloff`.
   */
  quad?: { tl: string; tr: string; bl: string; br: string };
  /**
   * Peak opacity of the top-left sheen. Lower it when a saturated warm stop
   * sits under the highlight: white over red reads as PINK, which is exactly
   * the colour the brand ramp was changed to avoid.
   */
  sheen?: number;
};

/** Default gradient half-axis. Marks never exceed radius ~45. */
export const GRADIENT_SPAN = 40;

/** Default peak opacity of the sheen highlight. */
export const SHEEN_PEAK = 0.5;

/**
 * A base hue plus a signed drift across three stops. `pinHue` overrides the
 * slug hash — every specialist template owns a colour (see `SPECIALIST_HUE`),
 * so `freee` can never come out pink and the hub row stays recognisable
 * between releases. Workspace agents hash across the full wheel.
 *
 * `muted` drops saturation and lightness for the templates whose brand is a
 * neutral rather than a colour (GitHub's near-black). Those are excluded from
 * the hue-spacing rule in `blob.test.ts`: two greys do not collide the way two
 * blues do, so they do not need to hold a slot on the wheel.
 */
export function blobPalette(seed: string, pinHue?: number, muted = false): BlobPalette {
  const r = rng(seed, "colour");
  const hue = pinHue ?? Math.floor(r() * 360);
  const drift = between(r, 18, 54) * (r() < 0.5 ? -1 : 1);
  if (muted) {
    return {
      hue,
      light: `hsl(${hue} 12% 44%)`,
      mid: `hsl(${hue} 14% 30%)`,
      deep: `hsl(${hue} 16% 19%)`,
      glow: `hsl(${hue} 12% 34%)`,
      angle: between(r, 15, 75),
    };
  }
  return {
    hue,
    light: `hsl(${(hue + drift + 360) % 360} 92% 68%)`,
    mid: `hsl(${hue} 88% 56%)`,
    deep: `hsl(${(hue - drift * 0.6 + 360) % 360} 82% 46%)`,
    glow: `hsl(${hue} 95% 60%)`,
    angle: between(r, 15, 75),
  };
}

// --- eyes --------------------------------------------------------------------

export type BlobEyes = {
  width: number;
  height: number;
  gap: number;
  /** Whether the eyes sit above the label or below it. */
  above: boolean;
  wink: boolean;
  tilt: number;
};

export function blobEyes(seed: string): BlobEyes {
  const r = rng(seed, "eyes");
  return {
    width: between(r, 2.6, 4.0),
    height: between(r, 5.5, 10.0),
    gap: between(r, 5.0, 9.0),
    above: r() < 0.62,
    wink: r() < 0.18,
    tilt: between(r, -6, 6),
  };
}

/** Small seeded rotation of the whole mark. */
export function blobTilt(seed: string): number {
  return between(rng(seed, "tilt"), -9, 9);
}

// --- label fitting -----------------------------------------------------------
//
// The label is the agent's DISPLAY NAME — whatever the operator typed, in any
// script. It has to fit a silhouette whose width varies per seed, so it is
// measured rather than guessed.

export const LABEL_MAX_SIZE = 9.2;
export const LABEL_MIN_SIZE = 5.6;
export const LABEL_LINE_HEIGHT = 1.2;

/** Mono advance width at font-size 1. CJK occupies a full em, Latin ~0.6. */
export function textUnits(s: string): number {
  let w = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    const wide =
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6);
    w += wide ? 1.0 : 0.6;
  }
  return w;
}

/** Half-width of the mark at a vertical offset from centre, by bisection. */
export function halfWidthAt(shape: BlobShape, dy: number): number {
  let lo = 0;
  let hi = 46;
  for (let k = 0; k < 22; k += 1) {
    const mid = (lo + hi) / 2;
    if (Math.hypot(mid, dy) <= shape.rAt(Math.atan2(dy, mid))) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Best two-line split: prefer a space, then a camelCase boundary, else halve. */
function wrapTwo(name: string): { lines: [string, string]; units: number } {
  const candidates: [string, string][] = [];
  for (let i = 0; i < name.length; i += 1) {
    if (/\s/.test(name[i]!)) candidates.push([name.slice(0, i), name.slice(i + 1)]);
  }
  if (!candidates.length) {
    for (let i = 1; i < name.length; i += 1) {
      if (/[a-z0-9]/.test(name[i - 1]!) && /[A-Z]/.test(name[i]!)) {
        candidates.push([name.slice(0, i), name.slice(i)]);
      }
    }
  }
  if (!candidates.length) {
    const h = Math.ceil(name.length / 2);
    candidates.push([name.slice(0, h), name.slice(h)]);
  }
  let best = candidates[0]!;
  let bestWidth = Infinity;
  for (const c of candidates) {
    const w = Math.max(textUnits(c[0]), textUnits(c[1]));
    if (w < bestWidth) {
      bestWidth = w;
      best = c;
    }
  }
  return { lines: best, units: bestWidth };
}

/** Trim to an advance-width budget, with an ellipsis when anything is cut. */
function truncateTo(s: string, budget: number): string {
  if (textUnits(s) <= budget) return s;
  let out = s;
  while (out.length > 1 && textUnits(`${out}…`) > budget) out = out.slice(0, -1);
  return `${out}…`;
}

export type FittedLabel = { lines: string[]; size: number; truncated: boolean };

/**
 * Fit `name` inside `shape` at vertical centre `cy`: one line if it holds
 * LABEL_MIN_SIZE, else two, else truncate at the floor. A name that has shrunk
 * to unreadable is not "fitted" — it is invisible, so the floor is hard.
 *
 * Available width is the MINIMUM across the block's whole y-range, not just its
 * top and bottom edges: a concave lobe can pinch the mark narrower at an
 * interior line than at either extreme.
 */
export function fitLabel(shape: BlobShape, name: string, cy: number): FittedLabel {
  const availableAt = (lineCount: number, size: number) => {
    const half = (lineCount * size * LABEL_LINE_HEIGHT) / 2;
    let min = Infinity;
    for (let k = 0; k <= 4; k += 1) {
      const dy = cy - 50 - half + (k / 4) * 2 * half;
      min = Math.min(min, halfWidthAt(shape, dy));
    }
    return 2 * min * 0.88;
  };

  /** Fixed point: a bigger size makes a taller block, which narrows available. */
  const solve = (lines: string[]) => {
    const units = lines.reduce((max, l) => Math.max(max, textUnits(l)), 0);
    let size = LABEL_MAX_SIZE;
    for (let k = 0; k < 6; k += 1) size = Math.min(LABEL_MAX_SIZE, availableAt(lines.length, size) / units);
    return size;
  };

  const oneLine = solve([name]);
  if (oneLine >= LABEL_MIN_SIZE) return { lines: [name], size: oneLine, truncated: false };

  const wrapped = wrapTwo(name);
  const twoLine = solve(wrapped.lines);
  if (twoLine >= LABEL_MIN_SIZE) return { lines: wrapped.lines, size: twoLine, truncated: false };

  const budget = availableAt(2, LABEL_MIN_SIZE) / LABEL_MIN_SIZE;
  return {
    lines: wrapped.lines.map((l) => truncateTo(l, budget)),
    size: LABEL_MIN_SIZE,
    truncated: true,
  };
}

// --- badge fitting -----------------------------------------------------------

/** A badge is 1–3 characters, so it gets far more room than a fitted name. */
export const BADGE_MAX_SIZE = 46;

/**
 * Advance width of one badge glyph, in ems.
 *
 * NOT `textUnits`, which measures the monospace face the label uses. The badge
 * is set in bold sans capitals, and a bold cap is far wider than the 0.6 em a
 * mono cell gives it — measuring it as mono oversizes the text until the O's
 * bowl and the S's spine hang outside the silhouette.
 */
const BADGE_CAP_UNIT = 0.74;

/**
 * How far below the baseline a badge glyph may reach, in ems. "OS" carries no
 * descender, but `fitBadge` also sizes agent initials, and a CJK initial inks
 * slightly below the baseline — the allowance stays for them.
 */
export const BADGE_DESCENDER = 0.12;

function badgeUnits(text: string): number {
  // CJK still occupies a full em; Latin caps take the bold-sans advance.
  return Array.from(text).reduce((w, ch) => w + (textUnits(ch) >= 1 ? 1 : BADGE_CAP_UNIT), 0);
}

/**
 * Size a short badge — the brand mark's "OS" — across the mark at height `cy`.
 *
 * Deliberately not `fitLabel`: a label is prose that must stay subordinate to
 * the face, while a badge is the mark's headline and should fill what the eyes
 * leave it. Single line always, no wrapping, no truncation.
 */
export function fitBadge(shape: BlobShape, text: string, cy = 50): number {
  const units = Math.max(badgeUnits(text), BADGE_CAP_UNIT);

  /**
   * Is the whole glyph box inside the outline at this size?
   *
   * Tested RADIALLY over a grid, not by comparing against `halfWidthAt`. The
   * mark is star-shaped about its centre but its lobes are concave, so
   * "leftmost x still inside at this height" is not a monotone predicate and
   * the bisection inside `halfWidthAt` can settle on the wrong side of a
   * pinch. `rAt` is exact at every angle, so ask it directly. The grid covers
   * the interior too — a lobe can dip inside the box without crossing an edge
   * a perimeter-only walk would sample.
   */
  const fits = (size: number): boolean => {
    const halfW = (units * size) / 2;
    const top = cy - 50 - (size * 0.72) / 2;
    // The box runs past the baseline: a descending glyph (a CJK initial, or
    // the old badge's "Q" tail) inks below it, and checking only the cap
    // height let that ink cross the outline.
    const bottom = cy - 50 + (size * 0.72) / 2 + BADGE_DESCENDER * size;
    for (let i = 0; i <= 16; i += 1) {
      const dx = -halfW + (i / 16) * 2 * halfW;
      for (let j = 0; j <= 8; j += 1) {
        const dy = top + (j / 8) * (bottom - top);
        // 0.985 keeps the glyphs off the edge rather than tangent to it.
        if (Math.hypot(dx, dy) > shape.rAt(Math.atan2(dy, dx)) * 0.985) return false;
      }
    }
    return true;
  };

  // BISECTION, not the fixed point this used to be. Iterating
  // `size = available(size)` oscillates: a bigger size makes a taller block,
  // which reaches into narrower parts of the mark, which shrinks the size,
  // which makes the block shorter and wide again. It settled well above the
  // true fit and the badge hung outside the silhouette. `fits` is monotone —
  // growing the size raises what is needed and lowers what is available — so
  // bisection converges on the real answer.
  if (fits(BADGE_MAX_SIZE)) return BADGE_MAX_SIZE;
  let lo = 0;
  let hi = BADGE_MAX_SIZE;
  for (let k = 0; k < 24; k += 1) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

// --- agent initials ----------------------------------------------------------

/** Whether a glyph occupies a full em — CJK and friends — rather than a cap. */
export function isWideGlyph(text: string): boolean {
  return textUnits(text) >= 1;
}

/**
 * The fraction of the available fit an initial actually takes.
 *
 * Set higher than `BRAND_BADGE_SCALE` because one glyph is the whole content
 * here and there is no second letter to lend it presence — and because the
 * ceiling is low to begin with: swept across 60 seeds the narrowest silhouette
 * only fits ~24 units even flush to the limit, so backing off much costs
 * legibility the sidebar cannot spare.
 *
 * Two scales, not one. `fitBadge` measures the box a Latin cap needs — 0.72 em
 * of cap height over a ~0.74 em advance — but a CJK glyph inks nearly the whole
 * em in both axes, so a 入 sized by the Latin allowance runs past the outline at
 * a size where a W sits comfortably inside it.
 */
export const INITIAL_SCALE = 0.88;
export const INITIAL_CJK_SCALE = 0.84;

/**
 * Where an initial's baseline sits, as a fraction of the font size below `cy`.
 *
 * A bold Latin cap inks from the baseline up 0.72 em, so 0.35 em below the
 * anchor puts its optical middle on it — the same offset the brand badge uses.
 * A CJK glyph inks ~0.88 em up and ~0.06 em below, so that offset hangs it high
 * enough to collide with the eyes; 0.44 em re-centres it. `blob.test.ts` sweeps
 * both against the actual silhouette.
 */
export const INITIAL_BASELINE = 0.35;
export const INITIAL_CJK_BASELINE = 0.44;

/**
 * The drawn size of an agent's initial. Every renderer goes through this, for
 * the same reason `brandBadgeSize` exists.
 */
export function initialSize(shape: BlobShape, text: string, cy: number): number {
  return fitBadge(shape, text, cy) * (isWideGlyph(text) ? INITIAL_CJK_SCALE : INITIAL_SCALE);
}

/** The `y` a drawn initial takes, so no renderer places it on its own guess. */
export function initialBaselineY(text: string, cy: number, size: number): number {
  return cy + size * (isWideGlyph(text) ? INITIAL_CJK_BASELINE : INITIAL_BASELINE);
}

/**
 * The character a generated mark wears: the first letter of the agent's display
 * name.
 *
 * Leading non-letters are skipped rather than drawn — an agent named "@ops" or
 * "[WIP] Sales" should read as O and S, not as @ and [. Emoji are skipped for
 * the same reason plus one more: a colour emoji font ignores `fill`, so a
 * rocket would paint full-colour on the gradient while every other mark carries
 * a white glyph.
 *
 * Latin is upper-cased with `toUpperCase`, NOT `toLocaleUpperCase` — the latter
 * reads the runtime's default locale, which turns "istanbul" into "İ" on a
 * Turkish host and makes an agent's mark depend on where it was rendered.
 * Scripts without case pass through untouched.
 */
export function agentInitial(name?: string | null): string | null {
  for (const ch of Array.from((name ?? "").trim())) {
    // A letter/number class rather than a punctuation blocklist: the names are
    // Japanese, Chinese and English today, and a blocklist would quietly pick
    // the wrong glyph for whatever script shows up next.
    if (/[\p{L}\p{N}]/u.test(ch)) return ch.toUpperCase();
  }
  return null;
}

/** Largest outline radius, for cropping a mark to its own extent. */
export function shapeMaxRadius(shape: BlobShape): number {
  let max = 0;
  for (let i = 0; i < 360; i += 1) max = Math.max(max, shape.rAt((i / 360) * Math.PI * 2));
  return max;
}

// --- specialists -------------------------------------------------------------
//
// A specialist is a productized template, so it gets more than the hash: its
// own colour and an emblem naming the job. The SILHOUETTE still comes from the
// slug, which is what keeps the blue-branded tools (browser / zengin / gws /
// lark) readable apart despite sitting close on the wheel.
//
// Every template owns a hue. Adding one without an entry here is a test
// failure, not a silent fallback — see `blob.test.ts`.

export const SPECIALIST_HUE: Record<string, number> = {
  "claude-code": 12,
  moneyforward: 28,
  reviews: 44,
  line: 146,
  // Supabase's brand green (#3ECF8E ≈ 153°), as close as the wheel allows: the
  // spacing floor of 10 from line's green puts it at 156, and salesforce moved
  // from 164 to 168 to make room. Its profile card is built on the same green.
  supabase: 156,
  // Data-pipeline teal, in the gap between line's green and browser's cyan —
  // deliberately not Salesforce's brand blue (#00A1E0 ≈ 197°): that band is
  // fully occupied by zengin/gws/freee/lark, and the teal is what its profile
  // card is built around. (164 until supabase took the slot beside line.)
  salesforce: 168,
  browser: 182,
  zengin: 196,
  gws: 210,
  // freee's brand blue (#2864f0 ≈ 224). Pulling it out of the green band forced
  // the four tools that were already blue to re-space; they now sit 14° apart,
  // which is the tightest gap `blob.test.ts` allows.
  freee: 224,
  lark: 240,
  // Sentry's brand blurple (#7553FF ≈ 252°), in the gap between lark's blue and
  // office's violet — 12° from both, inside the spacing rule's floor of 10.
  // Its profile card's issue pane is built on the same violet.
  "ai-visibility": 275,
  sentry: 252,
  // Violet, deliberately nowhere near the old Excel green this agent used to
  // carry: it now hands back documents and decks as well as sheets, so a
  // spreadsheet colour would undersell it. (Renamed from `excel` — these
  // registries are keyed by TEMPLATE slug and only ever read with one, so the
  // retired slug needs no entry; installed instances render through
  // `AgentAvatar`, which never passes a specialist key.)
  office: 264,
  // Rosa's blue: she's a named contact on our homepage, in blue next to Sana's
  // orange. No gap is left in the blue band, so this sits between gws and freee,
  // the one exception to the spacing rule. Her phone emblem and silhouette tell
  // them apart. The profile card is built on it.
  receptionist: 217,
  // LinkedIn's own blue (#0A66C2 ≈ 210°). Like Rosa's, it sits inside the full
  // blue band — between zengin and gws — as a named exception to the spacing
  // rule: its briefcase emblem and the LinkedIn logo badge tell it apart, and
  // any other hue would read as some other network.
  linkedin: 203,
  // YouTube's own red (#FF0000 = 0°). The red band is full — zapier's ember
  // (358°) and claude-code (12°) sit on either side — so, like linkedin, it is
  // a named exception to the spacing rule: its screen-and-play emblem and the
  // YouTube logo badge tell it apart, and any other hue would read as some
  // other platform.
  youtube: 0,
  // TikTok's own cyan (#25F4EE ≈ 178°). The band is taken — salesforce's teal
  // (168°) and browser's cyan (182°) sit on either side — so, like linkedin
  // and youtube, it is a named exception to the spacing rule: its musical-note
  // emblem and the TikTok logo badge tell it apart. Cyan rather than TikTok's
  // red (#FE2C55 ≈ 348°): that one lands between demo, zapier and youtube,
  // and would put the two video-posting specialists in the same colour.
  tiktok: 178,
  // Facebook's own blue (#1877F2 ≈ 214°). Like linkedin and receptionist it
  // sits inside the full blue band — between gws (210) and receptionist
  // (217) — as a named exception to the spacing rule: its thumbs-up emblem
  // and the Facebook logo badge tell it apart, and any other hue would read
  // as some other network.
  facebook: 214,
  // Instagram's own magenta (#E1306C ≈ 340°). The warm-pink band is full —
  // voice (334) and demo (344) sit on either side — so, like facebook and
  // tiktok, it is a named exception to the spacing rule: its camera emblem
  // and the Instagram logo badge tell it apart, and the magenta is what its
  // profile card's sunset gradient turns on.
  instagram: 340,
  // Meta's own blue (#0467DF ≈ 213°) is the slot Facebook Fiona already
  // holds, and the two sit side by side under Marketing, so Milo takes the
  // deeper blue eighteen degrees on. The band is full there too (freee 224,
  // lark 240), so like facebook it is a named exception to the spacing rule:
  // its target emblem and the Meta logo badge tell it apart. Its profile
  // card is built on the same blue.
  "meta-ads": 232,
  // Violet in the open gap below exa-research (324), shared with video-gen
  // (312) — 12° apart. AWS brand orange (≈36°)
  // sits between moneyforward and reviews, already full, and the profile
  // card is built around this violet.
  aws: 300,
  // Rose, the one warm-magenta slot left on the wheel: research is the odd job
  // out in a roster of tool integrations, and the blue/violet band is full.
  // Also the accent its profile card is built around.
  "exa-research": 324,
  // Recording-light red — the REC dot is this agent's whole job (it records
  // product-demo clips), and the slot between exa-research and claude-code
  // was the last warm gap on the wheel.
  demo: 344,
  // Archival gold — the librarian's brass-and-vellum slot, in the wide gap
  // between reviews' star-yellow and line's green that no other template
  // holds. Its profile card is built on the same amber.
  "screenshot-librarian": 62,
  // Lime — the wide green-yellow gap past the librarian's gold, well short of
  // line's green. Deliberately NOT another slate/violet or clay for the third
  // coding agent: its profile card is a light review pane whose added lines
  // land on this lime, so the hub card and the card agree.
  codex: 96,
  // Viridian — the painter's green, in the wide gap between codex's lime and
  // line's brand green that no other template holds. A picture-making agent
  // wants a pigment name, not a tool colour; its profile card's canvas
  // develops in the same green.
  "image-gen": 120,
  // Hue only feeds the grey's slight blue cast — see SPECIALIST_MUTED.
  github: 213,
  // Vercel's brand is black and white, so it renders muted like github; the
  // hue only gives the grey a faint warm cast, so the two greys differ.
  vercel: 30,
  // Warm, muted proof paper. The page emblem matches the editable headline on the profile.
  "landing-page": 55,
  // X is black and white too — the third muted grey, with a faint violet cast
  // so it differs from github's blue-grey and vercel's warm grey.
  x: 270,
  // note's brand is a black wordmark on white, so it's the fourth muted grey,
  // with a faint green cast (a nod to note's old mint) so it differs from
  // github's blue-grey, vercel's warm grey and x's violet grey. Its bookmark
  // emblem tells it apart; the profile card adds the teal ribbon.
  note: 160,
  // Ember red-orange — as close to Zapier's brand orange (#FF4F00 ≈ 19°) as
  // the wheel allows: the orange band itself is taken (claude-code 12°,
  // moneyforward 28°), so the bolt sits in the warm gap past demo's
  // recording-light red, 14° from both neighbours.
  zapier: 358,
  // Google green (#34A853 ≈ 136°), in the narrow gap between image-gen's
  // viridian and line's brand green (14° and 12° away — the spacing rule's
  // floor is 10). The blue band Google's mark would prefer is full, and the
  // magenta slot next to exa-research fails the shape-and-colour collision
  // check: this slug hashes to a silhouette close to exa-research's, so the
  // hue has to sit ≥ 25° from its rose. Its profile card's report pane is
  // built on the same green.
  "google-ads": 134,
  // Google Analytics' own amber (#F9AB00 ≈ 41°, its darker bar #E37400 ≈
  // 30°). The orange band is full — moneyforward (28) and reviews (44) sit on
  // either side — so, like youtube and tiktok, it is a named exception to the
  // spacing rule: its rising-bars emblem and the Google Analytics logo badge
  // tell it apart, and any other hue would read as some other product. Its
  // profile card's report is built on the same amber.
  "google-analytics": 37,
  // Cinema magenta — the stage-light gel colour, in the gap between aws's
  // violet and exa-research's rose, sharing it with aws (300) — 12° from
  // each. Video is image-gen's sibling job, but its viridian band is crowded
  // by google-ads and line, so the moving-picture agent takes the warm-violet
  // slot of a projector beam.
  // Its profile card's timeline is built on the same magenta.
  "video-gen": 312,
  // Chartreuse — drafting-ink green-yellow in the one wide gap left on the
  // wheel, between the librarian's gold (62) and codex's lime (96), 17° from
  // each. No brand to match; its profile card's drafting board is inked in
  // the same colour.
  diagram: 79,
  // Violet ink, in the gap between x (270) and aws (300), 15° from each. Its
  // profile card is built on it, with teal and amber as the other two voices.
  "meeting-minutes": 285,
  // Planner green, in the gap between codex's lime (96) and image-gen's
  // viridian (120), 12° from each. Google's own blue band is full (zengin,
  // linkedin, gws, receptionist, freee), and Sam already wears it; the day
  // planner on Gina's profile card is inked in this green.
  "google-calendar-docs": 108,
  // Raspberry, the on-air light's warm pink, in the gap between exa-research's
  // rose (324) and demo's recording red (344), 10° from each: the last slot
  // left on the warm side. Its profile card's waveform is built on it.
  voice: 334,
};

/**
 * Templates whose brand is a neutral, not a colour. They render a desaturated
 * ramp and are exempt from the hue-spacing rule, since greys cannot be confused
 * with each other the way two blues can.
 */
export const SPECIALIST_MUTED = new Set(["github", "vercel", "x", "note", "landing-page"]);

/**
 * Templates that state their job with a letter instead of a glyph.
 *
 * A drawn emblem only works when the shape is a recognisable object (a
 * spreadsheet grid, a terminal chevron). For tools whose identity IS their
 * wordmark, an abstract mark reads as noise, so the initial does the work.
 * A letter here wins over `SPECIALIST_EMBLEM`.
 */
export const SPECIALIST_LETTER: Record<string, string> = {
  freee: "F",
  moneyforward: "M",
  gws: "G",
  // X's name IS its mark; a drawn cross would read as "close".
  x: "X",
};

/**
 * Emblem paths, authored on a ±6 unit box centred on the origin, so the caller
 * only has to translate. Stroked unless listed in `SPECIALIST_EMBLEM_FILLED`.
 */
export const SPECIALIST_EMBLEM: Record<string, string> = {
  freee: "M-5 0.5 L-1.6 4 L5.2 -3.6",
  moneyforward: "M-5.6 3.4 L-1 -1.2 L1.6 1.4 L5.6 -3.2 M5.6 -3.2 h-3.4 M5.6 -3.2 v3.4",
  lark: "M-5.4 -4 h10.8 v6.6 h-6.2 l-3.2 3.1 v-3.1 h-1.4 z",
  browser: "M-5.6 -4.2 h11.2 v8.4 h-11.2 z M-5.6 -1.6 h11.2 M-3.9 -2.9 v0.01 M-2.1 -2.9 v0.01",
  // A briefcase: work, careers, the professional network. Body, handle and the
  // band across the middle.
  linkedin: "M-5.4 -2.2 h10.8 v7 h-10.8 z M-2.2 -2.2 v-2 h4.4 v2 M-5.4 0.9 h10.8",
  // A rounded screen with a play button inside — a video player. Not demo's
  // bare filled triangle, and rounded so it isn't browser's window either.
  youtube:
    "M-4.2 -3.6 h8.4 a1.6 1.6 0 0 1 1.6 1.6 v4 a1.6 1.6 0 0 1 -1.6 1.6 h-8.4 a1.6 1.6 0 0 1 -1.6 -1.6 v-4 a1.6 1.6 0 0 1 1.6 -1.6 z M-1.3 -1.8 L2.1 0 L-1.3 1.8 z",
  // An eighth note — head, stem and flag: the sound a short video is cut to.
  // Filled: a stroked head this small reads as a ring on a stick. Both
  // subpaths wind the same way, or the stem would punch a hole in the head.
  // A thumbs-up: the cuff on the left, the hand with its thumb raised — the
  // Like a Page post collects. Not a letter: freee already wears "F".
  facebook:
    "M-5.6 -0.8 h2.2 v6 h-2.2 z M-3.4 -0.6 L-0.8 -5 c0.5 -0.8 2 -0.5 1.9 0.6 L0.8 -1.6 h3.4 c0.9 0 1.5 0.8 1.3 1.6 l-1 4.2 c-0.2 0.6 -0.7 1 -1.3 1 H-3.4",
  // Instagram's own camera: a rounded square body, the round lens in the
  // middle and the viewfinder dot top-right. Square, with a ring inside, so
  // it is neither youtube's wide screen with a play button nor image-gen's
  // framed landscape.
  instagram:
    "M-3.2 -4.8 h6.4 a1.6 1.6 0 0 1 1.6 1.6 v6.4 a1.6 1.6 0 0 1 -1.6 1.6 h-6.4 a1.6 1.6 0 0 1 -1.6 -1.6 v-6.4 a1.6 1.6 0 0 1 1.6 -1.6 z M-2.2 0 a2.2 2.2 0 1 0 4.4 0 a2.2 2.2 0 1 0 -4.4 0 M2.9 -2.9 v0.01",
  tiktok:
    "M-4.1 3.4 a2.7 2.1 0 1 1 5.4 0 a2.7 2.1 0 1 1 -5.4 0 z M0.1 -5.6 h1.2 c0.3 2 1.6 3 3.6 3.4 v1.5 c-1.5 -0.3 -2.7 -0.8 -3.6 -1.7 V3.4 h-1.2 z",
  // A target: two rings and the centre. An ad on Meta is aimed at an
  // audience, and the megaphone is Google Ads Max's.
  "meta-ads":
    "M-5.4 0 a5.4 5.4 0 1 0 10.8 0 a5.4 5.4 0 1 0 -10.8 0 z M-2.6 0 a2.6 2.6 0 1 0 5.2 0 a2.6 2.6 0 1 0 -5.2 0 z M0 0 v0.01",
  // A bookmark ribbon (しおり means "bookmark"): a tall strip with a V notch
  // cut into its foot, and one line of text beside it on the page.
  note: "M-4.6 -5.4 h5 v10.8 l-2.5 -2.4 l-2.5 2.4 z M2.6 -3 h2.4 M2.6 0 h2.4",
  // A microphone on its stand: the capsule, the cradle around it, the stem and
  // the base. The recording the minutes are made from; no other template
  // carries one.
  "meeting-minutes":
    "M-1.9 -2.6 a1.9 1.9 0 0 1 3.8 0 v2.4 a1.9 1.9 0 0 1 -3.8 0 z M-4 -0.6 a4 4 0 0 0 8 0 M0 3.4 v2 M-2.2 5.4 h4.4",
  // A sound wave: five bars rising to the middle and falling, the shape a
  // voice makes on a meter. Meeting Minutes Emma has the microphone (she
  // listens); this one speaks.
  voice: "M-4.8 -1 v2 M-2.4 -3.2 v6.4 M0 -5 v10 M2.4 -2.4 v4.8 M4.8 -1.2 v2.4",
  // A telephone handset, earpiece top-left, mouthpiece bottom-right.
  receptionist: "M-5.2 -3.4 C-5.2 1.4 -1.4 5.2 3.4 5.2 L5 3 L2.2 1.2 L0.8 2.6 C-1 1.8 -2.4 0.4 -3.2 -1.4 L-1.8 -2.8 L-3.6 -5.6 Z",
  reviews: "M0 -5.4 L1.7 -1.6 L5.8 -1.2 L2.7 1.6 L3.6 5.6 L0 3.5 L-3.6 5.6 L-2.7 1.6 L-5.8 -1.2 L-1.7 -1.6 Z",
  // A page with a folded corner — the one shape that means "document" whatever
  // the format, where the grid this replaced could only mean a spreadsheet.
  office: "M-4.4 -5 h5.6 l3.2 3.2 v6.8 h-8.8 z M1.2 -5 v3.2 h3.2",
  zengin: "M0 -5 v6.6 M-3.4 -1.2 L0 2.4 L3.4 -1.2",
  // A desk calendar: the page, its header band, two binder pegs standing
  // above it, and one marked day. The pegs have to rise clear of the page or
  // at mark size it reads as browser's window with its title bar.
  "google-calendar-docs":
    "M-5 -3.4 h10 v8.6 h-10 z M-5 -0.4 h10 M-2.6 -5.8 v3.6 M2.6 -5.8 v3.6 M-1.2 2.4 h2.4",
  gws: "M-5 -5 h4.2 v4.2 h-4.2 z M0.8 -5 h4.2 v4.2 h-4.2 z M-5 0.8 h4.2 v4.2 h-4.2 z M0.8 0.8 h4.2 v4.2 h-4.2 z",
  // A database cylinder — the specialist's whole job is getting records OUT
  // of one. No other template carries the silhouette.
  salesforce:
    "M-4.4 -3.4 a4.4 1.8 0 0 0 8.8 0 a4.4 1.8 0 0 0 -8.8 0 v6.8 a4.4 1.8 0 0 0 8.8 0 v-6.8 M-4.4 0 a4.4 1.8 0 0 0 8.8 0",
  // Supabase's own mark — two offset halves meeting on a vertical seam. It
  // reads as a bolt, but a squat, upright one with a straight seam, unlike
  // zapier's slanted zigzag, and the two sit at opposite ends of the wheel.
  // Filled, like zapier's: a stroked bolt this small collapses into a line.
  supabase: "M0.4 -5.6 L-5.4 1.4 H0 V5.6 L5.4 -1.4 H0 Z",
  // An upward triangle — Vercel's own mark, and "ship it" at any size.
  // Filled: sentry owns the stroked upward triangle (with its bang), and demo
  // the filled one pointing right.
  vercel: "M0 -4.8 L5.6 4.4 H-5.6 Z",
  "landing-page": "M-5.5 -4.5 H5.5 V4.5 H-5.5 Z M-5.5 -1.5 H5.5 M-3 1.4 H1",
  // A cloud — the account the specialist works in. No other template carries
  // the silhouette.
  aws: "M-3.6 3.6 h7 a2.5 2.5 0 0 0 .4 -5 a3.6 3.6 0 0 0 -6.5 -1.1 a3.1 3.1 0 0 0 -.9 6.1 z",
  // A six-spoke spark — the coding agents sit side by side in the hub and
  // must read apart at mark size; the chevrons belong to the coding category.
  "claude-code": "M0 -5.4 V5.4 M-4.7 -2.7 L4.7 2.7 M-4.7 2.7 L4.7 -2.7",
  // A pair of curly braces — code itself, where claude-code owns the spark;
  // the coding agents sit together in the hub and must read apart at mark
  // size.
  codex:
    "M-1.6 -5.4 c-1.8 0 -2.4 .7 -2.4 2.1 v1.5 c0 1 -.7 1.6 -1.6 1.8 c.9 .2 1.6 .8 1.6 1.8 v1.5 c0 1.4 .6 2.1 2.4 2.1 M1.6 -5.4 c1.8 0 2.4 .7 2.4 2.1 v1.5 c0 1 .7 1.6 1.6 1.8 c-.9 .2 -1.6 .8 -1.6 1.8 v1.5 c0 1.4 -.6 2.1 -2.4 2.1",
  // A branch merging back into the trunk. The arc has to LAND on the trunk:
  // an earlier version ended at x = -2.4 while the trunk sits at -3.2, which
  // drew a floating stub that read as a stray hook rather than a merge.
  github: "M-3.2 -5 v10 M3.2 -5 v2.6 a2.4 2.4 0 0 1 -2.4 2.4 h-4",
  line: "M-5.4 -1.6 L1 -5 v10 L-5.4 1.6 z M3.4 -2.4 v4.8",
  // A magnifier: lens circle up-left, handle running to the lower right. The
  // arc has to CLOSE on itself (two half-arcs back to the start point) — an
  // open arc drew a crescent that read as a moon rather than a lens.
  "exa-research": "M-4.6 -1.2 a3.4 3.4 0 1 0 6.8 0 a3.4 3.4 0 1 0 -6.8 0 M1.4 1.4 L4.9 4.9",
  // A framed landscape — the one glyph that means "picture" everywhere: a
  // frame, two peaks, and a sun dot. The peaks have to reach the frame's
  // sides or at mark size the shape collapses into office's document page.
  "image-gen": "M-5.4 -4.4 h10.8 v8.8 h-10.8 z M-5.4 2.2 L-1.8 -1.4 L0.6 1 L2.4 -0.8 L5.4 2.2 M2.8 -2.2 v0.01",
  // A megaphone — the one glyph that means "ads" everywhere: a mouthpiece
  // block, the flared horn, and a short handle. The horn has to reach the
  // box's edge or at mark size it flattens into office's document page.
  "google-ads": "M-5.4 -2 h2.6 l7.2 -3.8 v11.6 l-7.2 -3.8 h-2.6 z M-3.6 2 l1 3.6",
  // Three bars rising from a baseline — Google Analytics' own mark, and the
  // glyph for "a report". The baseline has to be there or at mark size the
  // bars read as voice's waveform.
  "google-analytics": "M-5.4 5.2 h10.8 M-3.6 5.2 v-3.4 M0 5.2 v-6.6 M3.6 5.2 v-10.2",
  // A play button — the one shape that means "video" at any size. Filled:
  // a stroked triangle this small reads as an arrowhead, not a player.
  demo: "M-3.2 -4.6 L4.8 0 L-3.2 4.6 z",
  // A bookmark — the mark of something kept to come back to, which is this
  // agent's whole job (screenshots filed into a collection). The notch has to
  // reach visibly INTO the ribbon (to y=2.2 against a y=5 bottom) or at mark
  // size the shape flattens into a plain page and reads as office's document.
  "screenshot-librarian": "M-3.4 -5 h6.8 v10 L0 2.2 L-3.4 5 z",
  // A lightning bolt — the literal "zap". Filled: at mark size a stroked bolt
  // collapses into a zigzag line. (Zapier's own asterisk logomark is
  // off-limits — claude-code already owns the spark silhouette.)
  zapier: "M1.6 -5.8 L-3.8 0.9 L-0.7 0.9 L-1.6 5.8 L3.8 -0.9 L0.7 -0.9 Z",
  // A warning triangle with an exclamation mark — the one glyph that means
  // "something broke" everywhere, which is this agent's whole job. Stroked: a
  // filled triangle this small swallows the bang, and it has to point UP or at
  // mark size it reads as demo's play button.
  "ai-visibility": "M-6 0 Q0 -7 6 0 Q0 7 -6 0 Z M-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0",
  sentry: "M0 -5.2 L5.6 4.6 H-5.6 Z M0 -1.6 v3 M0 3.3 v0.01",
  // A clapperboard — the slate that starts every take: the board, and the
  // striped clapstick hinged open above it. The stick has to stand OPEN at an
  // angle: lying flat, the two bars read as browser's window with its title
  // bar. Stroked, and never a play button — demo already owns that silhouette.
  "video-gen":
    "M-5.4 0.3 h10.8 v5.4 h-10.8 z M-5.4 -0.9 L5 -3.7 L4.4 -5.9 L-5.8 -3.1 z M-2.8 -1.6 L-2.2 -4 M0.3 -2.4 L0.9 -4.9 M3.4 -3.3 L4 -5.7",
  // The fallback behind the `x` letter badge (SPECIALIST_LETTER wins): two
  // crossing strokes, X's own shape.
  x: "M-4.6 -5 L4.6 5 M4.6 -5 L-4.6 5",
  // A tiny flowchart: one box feeding two, one across and one down-and-over.
  // The connectors have to stay visible between the boxes or at mark size the
  // three squares read as gws's four-tile grid.
  diagram:
    "M-5.4 -5.2 h4 v3.2 h-4 z M1.4 -5.2 h4 v3.2 h-4 z M1.4 2 h4 v3.2 h-4 z M-1.4 -3.6 h2.8 M-3.4 -2 v5.6 h4.8",
};

export const SPECIALIST_EMBLEM_FILLED = new Set([
  "lark",
  "reviews",
  "line",
  "demo",
  "zapier",
  "supabase",
  "vercel",
  "tiktok",
]);

// --- composition -------------------------------------------------------------

export type BlobMark = {
  seed: string;
  shape: BlobShape;
  palette: BlobPalette;
  eyes: BlobEyes;
  tilt: number;
  /** Set when the seed is a known specialist template. */
  specialist: string | null;
};

/**
 * Resolve a slug to everything needed to draw it. Pass `specialist` to take
 * that template's pinned colour and emblem; the silhouette always hashes from
 * the slug. An unrecognised template degrades to a plain hashed mark.
 */
/**
 * Sana, our contact on the homepage, is orange. Nothing about an agent's colour
 * is stored, and a slug alone isn't enough: slugs are drawn from a short list, so
 * other agent computers have unrelated agents with the slug `sana`. Requiring the
 * name as well leaves those on their own colours. (Rosa's blue is her template's:
 * see `SPECIALIST_HUE`.) Exported for tests.
 */
export function agentPinnedHue(slug: string | null | undefined, name: string | null | undefined): number | undefined {
  return slug?.trim() === "sana" && name?.trim().toLowerCase() === "sana" ? 28 : undefined;
}

export function blobMark(seedInput: string, specialist?: string | null, pinnedHue?: number): BlobMark {
  const seed = (seedInput || "agent").replace(/^@/, "").trim() || "agent";
  const key = specialist && SPECIALIST_HUE[specialist] != null ? specialist : null;
  return {
    seed,
    shape: blobShape(seed),
    palette: blobPalette(seed, key ? SPECIALIST_HUE[key] : pinnedHue, key ? SPECIALIST_MUTED.has(key) : false),
    eyes: blobEyes(seed),
    tilt: blobTilt(seed),
    specialist: key,
  };
}

/**
 * Suffixes minted onto an agent slug that are NOT part of its family name: one
 * or more `-<8 hex>` user-hash segments, each optionally followed by a `-<n>`
 * collision counter (`screenshot-librarian-c639fcc9`, `zengin-0f11a15c-2`).
 *
 * Restated from `agentSlugFamilyBase` (src/lib/mastra/agent-slugs.ts), which
 * mints them but pulls in `node:crypto` and so cannot be imported into a client
 * bundle. `blob.test.ts` cross-checks the two.
 */
const INSTANCE_SUFFIX = /(?:-[0-9a-f]{8}(?:-\d+)?)+$/i;

/**
 * Template slugs that have since been renamed. Installed rows keep the id they
 * were stamped with, so `excel-<hash>` has to resolve to `office`'s colour or a
 * member's installed copy loses the identity its hub card has.
 *
 * Mirrors `legacySlugs` in `src/lib/specialists/templates.ts`, which this module
 * cannot import: that module pulls in every specialist's copy AND profile HTML,
 * and this one is in the bundle of every surface that draws an avatar (the
 * sidebar included). `blob.test.ts` keeps the two in sync.
 */
export const SPECIALIST_SLUG_ALIAS: Record<string, string> = {
  excel: "office",
};

/** A template slug (current or renamed-away-from) as an art-registry key. */
function specialistKey(slug: string | null | undefined): string | null {
  const key = (slug ?? "").trim().toLowerCase();
  if (!key) return null;
  const current = SPECIALIST_SLUG_ALIAS[key] ?? key;
  return SPECIALIST_HUE[current] != null ? current : null;
}

/**
 * The specialist template an installed AGENT belongs to, or null for an
 * ordinary one.
 *
 * A specialist is installed per member as `<template>-<userHash>` (older,
 * workspace-scoped ones are the bare template slug), so an instance carries its
 * template in its own slug. That is what lets an installed copy wear the
 * template's pinned colour and emblem — the silhouette still hashes from the
 * instance slug, so two members' copies stay apart while both read as the same
 * specialist (`blobMark`'s contract).
 *
 * Pass the row's stamped `agents.template_id` when the caller has it: it wins
 * over the slug, so an agent converted to another template (slugs are never
 * rewritten) wears the template it is on now. A stamped id the art registry
 * doesn't know falls through to the slug rather than erasing the identity —
 * every live template owns a hue (`blob.test.ts`), so that only happens for a
 * row stamped with something retired.
 */
export function specialistKeyForAgentSlug(
  slug: string | null | undefined,
  templateId?: string | null,
): string | null {
  const stamped = specialistKey(templateId);
  if (stamped) return stamped;
  const normalized = (slug ?? "").replace(/^@/, "").trim().toLowerCase();
  if (!normalized) return null;
  return specialistKey(normalized) ?? specialistKey(normalized.replace(INSTANCE_SUFFIX, ""));
}

// --- accent tokens -----------------------------------------------------------
//
// An agent's mark is the only colour the app ever assigns it, so it is also the
// only honest answer to "what colour is this agent?". These tokens carry that
// answer to surfaces that are NOT the mark — today the agent's profile card,
// which renders in a sandboxed frame directly under the avatar and used to pick
// its own unrelated palette (see `profileAccentCss` in
// src/lib/agents/profile-html.ts).
//
// The gradient stops themselves are wrong for the job: they are tuned to be
// read as a small saturated object against the page, not as text, borders and
// fills on a card background. So the hue carries over and everything else is
// re-derived for surface use.

/**
 * Hue the brand mark lends to a card. The quad has no single hue — `palette.hue`
 * is a nominal 25 kept honest for the spacing checks — so the accent is pinned
 * to its amber corner (`BRAND_QUAD.bl`, ≈43°): the Agent OS yellow the workspace
 * 管理者's card is built on, and the corner the sheen does not wash out.
 */
export const BRAND_ACCENT_HUE = 43;

export type MarkAccent = {
  hue: number;
  /** Light theme: readable ink, a tinted fill, a hairline border. */
  accent: string;
  accentSoft: string;
  accentLine: string;
  /** Dark theme, same three roles. */
  darkAccent: string;
  darkAccentSoft: string;
  darkAccentLine: string;
};

/**
 * Surface colours for a mark: an accent that reads as text on a card, a soft
 * fill for chips and panels, and a hairline border — in both themes.
 *
 * Lightness is hue-compensated. Perceived lightness peaks in the yellow–green
 * band, so at one CSS lightness 60° reads far brighter than 240°: an accent
 * tuned on blue washes out on gold, and one tuned on gold goes muddy on blue.
 * `warmth` is +1 at 90° and −1 at 270°; the light accent darkens as it warms and
 * the dark accent lightens as it cools, which keeps both ends legible against
 * their own background.
 */
export function markAccent(mark: BlobMark): MarkAccent {
  const muted = Boolean(mark.specialist && SPECIALIST_MUTED.has(mark.specialist));
  const hue = Math.round(mark.palette.quad ? BRAND_ACCENT_HUE : mark.palette.hue);
  if (muted) {
    // A neutral brand (GitHub's near-black) has to stay neutral here too — the
    // ramp is desaturated, and a saturated card accent would contradict the
    // mark sitting right above it.
    return {
      hue,
      accent: `hsl(${hue} 12% 30%)`,
      accentSoft: `hsl(${hue} 10% 94%)`,
      accentLine: `hsl(${hue} 10% 85%)`,
      darkAccent: `hsl(${hue} 10% 78%)`,
      darkAccentSoft: `hsl(${hue} 8% 20%)`,
      darkAccentLine: `hsl(${hue} 8% 31%)`,
    };
  }
  const warmth = Math.cos(((hue - 90) * Math.PI) / 180);
  const lightL = round1(40 - 9 * Math.max(0, warmth));
  const darkL = round1(70 + 7 * Math.max(0, -warmth));
  return {
    hue,
    accent: `hsl(${hue} 62% ${lightL}%)`,
    accentSoft: `hsl(${hue} 82% 95.5%)`,
    accentLine: `hsl(${hue} 46% 86%)`,
    darkAccent: `hsl(${hue} 78% ${darkL}%)`,
    darkAccentSoft: `hsl(${hue} 40% 16%)`,
    darkAccentLine: `hsl(${hue} 26% 30%)`,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// --- brand mark --------------------------------------------------------------

/**
 * The Agent OS service icon: the same generated silhouette as every agent, but
 * swept through several hues instead of one, carrying the product badge rather
 * than a face.
 *
 * The seed is pinned, not hashed from the brand name: a logo is chosen, not
 * rolled. It was picked by scoring ~65 candidates on roundness (min/max radius,
 * so no lobe pinches into a notch) and fill, then judging the shortlist at
 * 16 px — a silhouette that reads fine at 96 px can turn to mush in a browser
 * tab. Changing this seed changes the favicon: treat it as an asset, not a
 * parameter, and re-run `node scripts/gen-agent-os-mark-svg.mjs` after.
 */
export const BRAND_SEED = "funfo-mark-8";

/** The badge the brand mark carries. */
export const BRAND_BADGE = "OS";

/**
 * The fraction of the available fit the wordmark actually takes.
 *
 * `fitBadge` answers "what is the largest that still fits", which is not the
 * same question as "what looks right". Set flush to the limit the letters read
 * as crowded against the silhouette even though they are technically inside.
 */
export const BRAND_BADGE_SCALE = 0.88;

/**
 * The drawn size of the brand wordmark. Every renderer goes through this — the
 * React component, the SVG serializer and the PNG rasterizer — so the three
 * cannot drift apart on it.
 */
export function brandBadgeSize(shape: BlobShape, cy: number): number {
  return fitBadge(shape, BRAND_BADGE, cy) * BRAND_BADGE_SCALE;
}

/**
 * The product mark's four colours, one per quadrant — fire orange, deep
 * emerald, golden yellow, azure, taken from the elemental-nebula reference
 * the palette was chosen against. This replaced the five-stop spectral
 * sweep: four fields read as a composition where the rainbow read as
 * decoration.
 *
 * Placement is load-bearing: the warm pair stacks on the LEFT (orange over
 * yellow — their seam blends to amber, not mud) and the cool pair on the
 * RIGHT (emerald over azure — teal), so the muddier warm↔cool blends only
 * happen across the vertical seam, reading as the reference's murky
 * transition zones rather than a dirty mark. The sheen peaks over `tl`, and
 * the white eyes and badge sit against the top and bottom rows respectively.
 */
export const BRAND_QUAD = {
  tl: "#f0862f",
  tr: "#1f8055",
  bl: "#f2b63b",
  br: "#3a8fe0",
};

/**
 * The 2×2 paint geometry every renderer must agree on (SVG string, React SVG,
 * PNG rasterizer — same numbers or the favicon drifts from the app).
 *
 * The quad is a true bilinear blend, built from plain gradients: the TOP
 * row's left→right gradient fills the whole mark, and the BOTTOM row's
 * gradient paints over it through a mask whose luminance ramps white across
 * the horizontal seam. Both blends hold solid outside `±QUAD_SEAM_HALF`, so
 * the corners stay pure. Continuous everywhere — a strip-quantised version
 * of this banded visibly, and radial mesh blending before it washed the mark
 * toward whichever colour painted last. No filters (favicons render them
 * inconsistently); a luminance mask rasterises reliably where SVG favicons
 * render at all.
 *
 * The seam width is the design's one dial, and both ends were rejected: 6
 * cut the mark into a hard four-pane window, and past ~half the radius the
 * fields wash out. 14 is the "four colours, one creature" middle.
 */
export const QUAD_SEAM_HALF = 14;

/**
 * The logo's eyes are authored, not seeded. A hashed agent may squint, wink or
 * sit crooked — that variety is the point of a roster. A logo has one face, and
 * it renders at 16 px, so the eyes are wide, level and symmetric.
 */
export const BRAND_EYES: BlobEyes = {
  width: 6.2,
  // Shorter than an agent's. The mark has to carry a wordmark as well as a
  // face, and vertical room is the scarce thing — see `BADGE_EYE_Y`.
  height: 9,
  gap: 16,
  above: true,
  wink: false,
  tilt: 0,
};

export function brandMark(): BlobMark {
  const shape = blobShape(BRAND_SEED);
  return {
    seed: BRAND_SEED,
    shape,
    palette: {
      // Nominal only — the quad below is what actually paints the mark. Kept
      // at the orange corner so anything reading `palette.hue` (the hue
      // spacing checks) sees something honest.
      hue: 25,
      light: BRAND_QUAD.tl,
      mid: BRAND_QUAD.bl,
      deep: BRAND_QUAD.br,
      glow: BRAND_QUAD.br,
      angle: 52,
      quad: BRAND_QUAD,
      // The sheen peaks at (34, 26), right over the fire-orange corner. At
      // the usual 0.5 that washes it to salmon — dimmed until orange stays
      // orange.
      sheen: 0.26,
    },
    eyes: BRAND_EYES,
    tilt: blobTilt(BRAND_SEED),
    specialist: null,
  };
}

/**
 * The brand mark as a standalone SVG string, for the surfaces that need markup
 * rather than React: the favicon and static logo written by
 * `scripts/gen-agent-os-mark-svg.mts`, and the admin agent's profile card, which
 * is assembled as an HTML string on the server.
 *
 * Deliberately no glow and no grain, which `BlobSvg` adds above 20 px and
 * 40 px. Both are SVG filters, and a filter is the one thing browsers render
 * inconsistently in a favicon — the mark has to survive a 16 px browser tab.
 *
 * `idPrefix` namespaces the gradient and clip ids: this markup gets inlined
 * into pages that contain other SVGs, where a bare `id="fg"` would collide.
 *
 * `standalone` controls the `xmlns` declaration. A `.svg` file is invalid
 * without it, but SVG inlined in HTML already inherits the namespace — and the
 * admin profile card is checked for having NO `http(s)://` anywhere, since it
 * renders under a no-network CSP. The namespace URI is not a fetch, but the
 * guard cannot tell, and a guard that has to special-case is worth less.
 */
export function brandMarkSvg(options?: { idPrefix?: string; standalone?: boolean }): string {
  const idPrefix = options?.idPrefix ?? "agent-os";
  const standalone = options?.standalone ?? true;
  const mark = brandMark();
  const { shape, palette, eyes, tilt } = mark;
  const { eyeY, badgeY } = faceLayout(eyes, "badge");
  const size = brandBadgeSize(shape, badgeY);
  const view = markViewBox(shape);
  const sheen = palette.sheen ?? SHEEN_PEAK;

  const eyesSvg = [-1, 1]
    .map(
      (side) =>
        `<rect x="${(50 + (side * eyes.gap) / 2 - eyes.width / 2).toFixed(2)}" ` +
        `y="${(eyeY - eyes.height / 2).toFixed(2)}" width="${eyes.width}" height="${eyes.height}" ` +
        `rx="${eyes.width / 2}" fill="#ffffff"/>`,
    )
    .join("");

  // The 2×2 quad, as SVG: the top row's gradient fills the mark, the bottom
  // row's paints over it through a luminance mask ramping white across the
  // horizontal seam — an exact bilinear blend from plain gradients (see the
  // `QUAD_SEAM_HALF` note; no filters, which favicons render inconsistently).
  const quad = palette.quad ?? BRAND_QUAD;
  const seamStart = (50 - QUAD_SEAM_HALF) / 100;
  const seamEnd = (50 + QUAD_SEAM_HALF) / 100;
  const quadDefs =
    `<linearGradient id="${idPrefix}-qt" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">` +
    `<stop offset="${seamStart}" stop-color="${quad.tl}"/>` +
    `<stop offset="${seamEnd}" stop-color="${quad.tr}"/>` +
    `</linearGradient>` +
    `<linearGradient id="${idPrefix}-qb" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">` +
    `<stop offset="${seamStart}" stop-color="${quad.bl}"/>` +
    `<stop offset="${seamEnd}" stop-color="${quad.br}"/>` +
    `</linearGradient>` +
    `<linearGradient id="${idPrefix}-qf" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">` +
    `<stop offset="${seamStart}" stop-color="#000000"/>` +
    `<stop offset="${seamEnd}" stop-color="#ffffff"/>` +
    `</linearGradient>` +
    `<mask id="${idPrefix}-qm">` +
    `<rect x="0" y="0" width="100" height="100" fill="url(#${idPrefix}-qf)"/>` +
    `</mask>`;
  const quadFields =
    `<rect x="0" y="0" width="100" height="100" fill="url(#${idPrefix}-qt)"/>` +
    `<rect x="0" y="0" width="100" height="100" fill="url(#${idPrefix}-qb)" mask="url(#${idPrefix}-qm)"/>`;

  return (
    `<svg${standalone ? ` xmlns="http://www.w3.org/2000/svg"` : ""} ` +
    `viewBox="${view}" role="img" aria-label="Agent OS">` +
    `<defs>` +
    quadDefs +
    `<radialGradient id="${idPrefix}-s" cx="0.34" cy="0.26" r="0.72">` +
    `<stop offset="0" stop-color="#ffffff" stop-opacity="${sheen}"/>` +
    `<stop offset="0.55" stop-color="#ffffff" stop-opacity="${(sheen * 0.16).toFixed(3)}"/>` +
    `<stop offset="1" stop-color="#ffffff" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<clipPath id="${idPrefix}-c"><path d="${shape.path}"/></clipPath>` +
    `</defs>` +
    `<g transform="rotate(${tilt.toFixed(1)} 50 50)">` +
    `<g clip-path="url(#${idPrefix}-c)">` +
    quadFields +
    `<rect x="0" y="0" width="100" height="100" fill="url(#${idPrefix}-s)"/></g>` +
    eyesSvg +
    `<text x="50" y="${(badgeY + size * 0.35).toFixed(2)}" text-anchor="middle" fill="#ffffff" ` +
    `font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" ` +
    `font-size="${size.toFixed(2)}" font-weight="700" letter-spacing="-0.02em">${BRAND_BADGE}</text>` +
    `</g></svg>`
  );
}

/**
 * viewBox cropped to a mark's own extent, plus `margin` user units.
 *
 * The 100-unit box reserves ~30% empty margin so the glow has room, which
 * means a mark only ever fills 65–78% of the slot it is given and reads
 * smaller than the art it replaced. Cropping recovers that. Rotation is about
 * the centre, so the max radius bounds the shape at any tilt.
 *
 * `margin` is what decides whether the glow survives: it is a 4.5-sigma blur,
 * so it is essentially gone by ~11 units past the outline. Pass less than that
 * and the caller should turn the glow off rather than let it clip to a hard
 * edge — `BlobSvg` does exactly that.
 */
export function markViewBox(shape: BlobShape, margin = 2): string {
  const half = shapeMaxRadius(shape) + margin;
  return `${(50 - half).toFixed(2)} ${(50 - half).toFixed(2)} ${(half * 2).toFixed(2)} ${(half * 2).toFixed(2)}`;
}

/**
 * A specialist template's blob mark as an SVG string — the same identity the
 * hub renders (seeded silhouette, pinned hue gradient, eyes, white emblem or
 * letter), for server-assembled HTML like the template-shipped profile cards.
 * Mirrors `BlobSvg` in emblem mode, minus glow and grain for the same reason
 * `brandMarkSvg` drops them. No `xmlns` and namespaced ids, because this
 * markup inlines into cards checked for having no `http(s)://` at all.
 */
export function specialistMarkSvg(slug: string, options?: { idPrefix?: string }): string {
  const idPrefix = options?.idPrefix ?? `sp-${slug}`;
  const mark = blobMark(slug, slug);
  if (!mark.specialist) throw new Error(`no specialist hue for slug "${slug}"`);
  const { shape, palette, eyes, tilt } = mark;
  const { eyeY, emblemY } = faceLayout(eyes, "emblem");
  const view = markViewBox(shape);
  const sheen = palette.sheen ?? SHEEN_PEAK;
  const angle = (palette.angle * Math.PI) / 180;
  const gx = Math.cos(angle) * GRADIENT_SPAN;
  const gy = Math.sin(angle) * GRADIENT_SPAN;

  const eyesSvg = [-1, 1]
    .map((side) => {
      const h = eyes.height * (eyes.wink && side < 0 ? 0.45 : 1);
      return (
        `<rect x="${(50 + (side * eyes.gap) / 2 - eyes.width / 2).toFixed(2)}" ` +
        `y="${(eyeY - h / 2).toFixed(2)}" width="${eyes.width}" height="${h.toFixed(2)}" ` +
        `rx="${eyes.width / 2}" fill="#ffffff"/>`
      );
    })
    .join("");

  const letter = SPECIALIST_LETTER[slug];
  const emblemPath = SPECIALIST_EMBLEM[slug];
  const filled = SPECIALIST_EMBLEM_FILLED.has(slug);
  const emblemSvg = letter
    ? `<text x="50" y="${(emblemY + EMBLEM_SCALE * 6 * 0.72).toFixed(2)}" text-anchor="middle" ` +
      `fill="#ffffff" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif" ` +
      `font-size="${(EMBLEM_SCALE * 6 * 1.55).toFixed(2)}" font-weight="700" opacity="0.97">${letter}</text>`
    : emblemPath
      ? `<path d="${emblemPath}" transform="translate(50 ${emblemY.toFixed(2)}) scale(${EMBLEM_SCALE})" ` +
        `fill="${filled ? "#ffffff" : "none"}" stroke="${filled ? "none" : "#ffffff"}" ` +
        `stroke-width="${(1.9 / EMBLEM_SCALE).toFixed(4)}" stroke-linecap="round" ` +
        `stroke-linejoin="round" opacity="0.95"/>`
      : "";

  return (
    `<svg viewBox="${view}" aria-hidden="true">` +
    `<defs>` +
    `<linearGradient id="${idPrefix}-g" gradientUnits="userSpaceOnUse" ` +
    `x1="${(50 - gx).toFixed(2)}" y1="${(50 - gy).toFixed(2)}" x2="${(50 + gx).toFixed(2)}" y2="${(50 + gy).toFixed(2)}">` +
    `<stop offset="0" stop-color="${palette.light}"/>` +
    `<stop offset="0.52" stop-color="${palette.mid}"/>` +
    `<stop offset="1" stop-color="${palette.deep}"/>` +
    `</linearGradient>` +
    `<radialGradient id="${idPrefix}-s" cx="0.34" cy="0.26" r="0.72">` +
    `<stop offset="0" stop-color="#ffffff" stop-opacity="${sheen}"/>` +
    `<stop offset="0.55" stop-color="#ffffff" stop-opacity="${(sheen * 0.16).toFixed(3)}"/>` +
    `<stop offset="1" stop-color="#ffffff" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<clipPath id="${idPrefix}-c"><path d="${shape.path}"/></clipPath>` +
    `</defs>` +
    `<g transform="rotate(${tilt.toFixed(1)} 50 50)">` +
    `<path d="${shape.path}" fill="url(#${idPrefix}-g)"/>` +
    `<g clip-path="url(#${idPrefix}-c)">` +
    `<rect x="0" y="0" width="100" height="100" fill="url(#${idPrefix}-s)"/></g>` +
    `<g transform="rotate(${eyes.tilt.toFixed(1)} 50 ${eyeY.toFixed(2)})">${eyesSvg}</g>` +
    emblemSvg +
    `</g></svg>`
  );
}

/**
 * The agent-anatomy icon (the shell's `AgentIcon`) as an SVG string, for
 * surfaces assembled as server-side HTML — seeded profile cards foremost.
 * Same geometry as `emblems.tsx`: the body outline + filled eyes on the
 * pinned `AGENT_ICON_SEED`, drawn in `currentColor` so the host colors it
 * with CSS. No `xmlns` and no ids, for the same no-network-guard reason as
 * `brandMarkSvg({ standalone: false })`.
 */
export function agentIconSvg(): string {
  const shape = blobShape(AGENT_ICON_SEED);
  const eyes = [-1, 1]
    .map(
      (side) =>
        `<rect x="${(50 + (side * AGENT_ICON_EYES.gap) / 2 - AGENT_ICON_EYES.width / 2).toFixed(2)}" ` +
        `y="${(AGENT_ICON_EYES.cy - AGENT_ICON_EYES.height / 2).toFixed(2)}" ` +
        `width="${AGENT_ICON_EYES.width}" height="${AGENT_ICON_EYES.height}" ` +
        `rx="${AGENT_ICON_EYES.width / 2}" fill="currentColor"/>`,
    )
    .join("");
  return (
    `<svg viewBox="-8 -8 16 16" fill="none" aria-hidden="true">` +
    `<g transform="scale(${AGENT_ICON_SCALE.toFixed(4)}) translate(-50 -50)">` +
    `<path d="${shape.path}" fill="none" stroke="currentColor" ` +
    `stroke-width="${AGENT_ICON_STROKE}" stroke-linejoin="round"/>` +
    eyes +
    `</g></svg>`
  );
}

/** Past this much margin the glow is intact; below it, `BlobSvg` drops it. */
export const GLOW_MARGIN = 11;

// --- the shared emblem vocabulary --------------------------------------------
//
// One set of paths, two dresses. Every emblem below is authored on the same ±6
// box `SPECIALIST_EMBLEM` uses, and renders BOTH bare in `currentColor` (the
// nav icons in `components/icons/emblems.tsx` — monochrome marks a destination)
// and white-on-gradient inside a seeded blob (`ConceptMark` — colour marks an
// entity). The rule that keeps the set honest: draw only the nouns that are
// ours — agent, model, memory, tool, skill, MCP, specialist, HQ, project,
// threads and sharing, the main navigation, settings, and the catalog categories.
// Search and other utility controls keep their familiar lucide shapes.

/** The set's stroke weight. A few glyphs override it — see `EmblemPath`. */
export const EMBLEM_STROKE = 1.6;

/** One authored path within an emblem. Emblems are 1–10 of these. */
export type EmblemPath = {
  d: string;
  /** Filled rather than stroked. */
  filled?: boolean;
  /**
   * `evenodd`, so an inner subpath punches a counter rather than overprinting
   * it — the Q's bowl in the HQ letterforms is a real hole.
   */
  evenOdd?: boolean;
  /** Stroke weight, when this path departs from `EMBLEM_STROKE`. */
  stroke?: number;
};

/**
 * A closed ring on the body harmonic — the same `1 + amp·cos(lobes·θ)` law
 * `blobShape` builds a silhouette from, at a fixed radius and no jitter.
 *
 * Generated rather than pasted so the memory emblem is made of the same
 * material as the marks around it, and so the source carries the parameters
 * instead of ~200 sampled vertices. 24 samples puts a sample on every peak and
 * valley of a 4-lobe ring, which is what keeps the Catmull-Rom faithful.
 */
function harmonicRing(radius: number, amplitude: number, lobes = 4, samples = 24): string {
  const points: [number, number][] = [];
  for (let i = 0; i < samples; i += 1) {
    const t = (i / samples) * Math.PI * 2;
    const r = radius * (1 + amplitude * Math.cos(lobes * t));
    points.push([r * Math.cos(t), r * Math.sin(t)]);
  }
  return catmullRomClosed(points, 1);
}

/**
 * The emblems that are a single path at a single weight, so the bare icon and
 * the blob emblem can literally share one string rather than two that drift.
 *
 * `communication` IS `SPECIALIST_EMBLEM.lark`, referenced rather than copied:
 * the category and the tool are the same speech bubble because the nav set and
 * the specialist set are one grid, and a copy would eventually stop being true.
 */
const SHARED_EMBLEM = {
  // A mortarboard — the same idea the retired pixel mark carried: the board as
  // a flat diamond, the cap beneath it, and the tassel falling off the corner.
  specialists:
    "M0 -4.6 L6.6 -1.7 L0 1.2 L-6.6 -1.7 Z M-3.8 -0.35 v2.9 a3.8 2.1 0 0 0 7.6 0 v-2.9 M6.6 -1.7 v4.4",
  // An open book: a skill is a capability the agent reads, so the object is the
  // file rather than a gear.
  skills:
    "M-5 -4.4 h4.2 a1.2 1.2 0 0 1 1.2 1.2 v8 a1.2 1.2 0 0 0 -1.2 -1.2 h-4.2 z M5 -4.4 h-4.2 a1.2 1.2 0 0 0 -1.2 1.2 v8 a1.2 1.2 0 0 1 1.2 -1.2 h4.2 z",
  // A plug. Tools are what the agent wields; MCP is the socket an outside one
  // arrives through — so the pair reads as wield-versus-connect.
  mcp: "M-2.4 -5.4 v3 M2.4 -5.4 v3 M-4.6 -2.4 h9.2 v2.2 a4.6 4.6 0 0 1 -9.2 0 z M0 2.6 v3",
  // A bolt, filled — the one category that should read as energy.
  productivity: "M1.6 -5.4 L-4 0.6 h3.4 L-1.6 5.4 L4 -0.6 h-3.4 z",
  communication: SPECIALIST_EMBLEM.lark,
  // A torn receipt. Holds at 16 px, where the 🧾 it replaces is already mush.
  backoffice: "M-4 -5.4 h8 v10.8 l-2 -1.4 l-2 1.4 l-2 -1.4 l-2 1.4 z M-1.8 -2.6 h3.6 M-1.8 0.2 h3.6",
  // A shop awning — store operations is the tenant-facing job, so the
  // storefront stays.
  operations:
    "M-5.4 -3.4 h10.8 v1.2 a2.7 2.7 0 0 1 -5.4 0 a2.7 2.7 0 0 1 -5.4 0 z M-4.4 -1 v6.4 h8.8 v-6.4",
  // Chevrons: the pair reads as the coding category.
  coding: "M-2 -4.4 L-5.6 0 L-2 4.4 M2 -4.4 L5.6 0 L2 4.4",
  // IS `SPECIALIST_EMBLEM.salesforce`, referenced like `communication`/lark:
  // the category has exactly one specialist today, and CRM work is customer
  // RECORDS — the same database cylinder, kept one string so they can't drift.
  crm: SPECIALIST_EMBLEM.salesforce,
  // IS `SPECIALIST_EMBLEM["image-gen"]`, the same way `crm` borrows salesforce's:
  // creative work is PICTURES — stills from image-gen, moving ones from
  // video-gen — and the framed landscape says that for both; kept one string
  // so they can't drift.
  creative: SPECIALIST_EMBLEM["image-gen"],
  // IS `SPECIALIST_EMBLEM["google-ads"]`, like `crm` and `creative`: the
  // category has exactly one specialist today, and marketing work is ADS —
  // the megaphone, kept one string so they can't drift.
  marketing: SPECIALIST_EMBLEM["google-ads"],
} as const;

/** A monitor on its stand — the agent computer's frame, one string so its marks can't drift. */
const MONITOR =
  "M-4.2 -5 h8.4 a1.3 1.3 0 0 1 1.3 1.3 v6 a1.3 1.3 0 0 1 -1.3 1.3 h-8.4 a1.3 1.3 0 0 1 -1.3 -1.3 v-6 a1.3 1.3 0 0 1 1.3 -1.3 z M0 3.6 v2 M-2.5 5.6 h5";

/**
 * The bare wayfinding set, keyed the way the nav thinks about it.
 *
 * `agent` is absent on purpose: it is not authored art but the generator's own
 * output — see `AGENT_ICON_SEED`.
 */
export const NAV_EMBLEM: Record<string, EmblemPath[]> = {
  // The remaining main-rail destinations keep their learned silhouettes.
  inbox: [
    { d: "M-5.6 0.2 -3.6 -4.6 h7.2 l2 4.8 v3.2 a1.2 1.2 0 0 1 -1.2 1.2 h-8.8 a1.2 1.2 0 0 1 -1.2 -1.2 z" },
    { d: "M-5.6 0.2 h3.2 l1.2 2 h2.4 l1.2 -2 h3.2" },
  ],
  drive: [
    { d: "M-3.4 -5 h6.8 l2.2 5.1 v3.7 a1.2 1.2 0 0 1 -1.2 1.2 h-8.8 a1.2 1.2 0 0 1 -1.2 -1.2 v-3.7 z M-5.6 0.1 h11.2" },
    { d: "M-3.9 2.6 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0", filled: true },
    { d: "M0.5 2.6 h2.6", stroke: 1.4 },
  ],
  audit: [
    { d: "M-4 -5.4 H3.2 V2.8 M-2.6 -4 V4 a1.4 1.4 0 0 0 1.4 1.4 h5.4 a1.4 1.4 0 0 0 1.4 -1.4 V2.8 H0.2 V4 a1.4 1.4 0 0 1 -1.4 1.4" },
    { d: "M-4 -5.4 a1.4 1.4 0 0 0 -1.4 1.4 v1.6 h2.8 V-4 a1.4 1.4 0 0 0 -1.4 -1.4" },
    { d: "M-0.6 -2.4 h1.8 M-0.6 0 h1.8", stroke: 1.3 },
  ],
  // The wordmark drawn as letterforms rather than set in a font, so it carries
  // the brand badge's weight at 16 px without depending on which sans the host
  // happens to resolve. The Q's counter is a punched bowl, not a stroked ring.
  hq: [
    { d: "M-6 -4.2 h1.9 v3.2 h2.4 v-3.2 h1.9 v8.4 h-1.9 v-3.3 h-2.4 v3.3 h-1.9 z", filled: true },
    {
      d: "M3 -4.6 a3.1 4.3 0 1 1 0 8.6 a3.1 4.3 0 1 1 0 -8.6 z M3 -2.7 a1.3 2.4 0 1 0 0 4.8 a1.3 2.4 0 1 0 0 -4.8 z",
      filled: true,
      evenOdd: true,
    },
    { d: "M3.6 1.9 L6.3 4.7 L4.8 5.8 L2.4 2.8 z", filled: true },
  ],
  // A toolbox, not a spanner. Four spanner variants were drawn and every one
  // collapsed into an ambiguous hook at 16 px; the box holds its silhouette,
  // and it reads as a COLLECTION, which is what the row links to.
  tool: [
    { d: "M-5.4 -1.6 h10.8 v6.4 h-10.8 z" },
    { d: "M-2.4 -1.6 v-1.5 a1.2 1.2 0 0 1 1.2 -1.2 h2.4 a1.2 1.2 0 0 1 1.2 1.2 v1.5" },
    { d: "M-1.5 0.6 h3 v2.2 h-3 z", filled: true },
  ],
  // A chip wearing the mark's eyes: the model is the thing behind the face, so
  // the two motifs belong on one glyph. Degrades by LOSING A LAYER rather than
  // blurring one — below ~18 px the eyes drop out and it still reads as a chip.
  llm: [
    { d: "M-3.6 -3.6 h7.2 v7.2 h-7.2 z", stroke: 1.7 },
    {
      d: "M-1.98 -0.26a0.52 0.52 0 0 1 1.03 0v1.03a0.52 0.52 0 0 1 -1.03 0ZM0.94 -0.26a0.52 0.52 0 0 1 1.03 0v1.03a0.52 0.52 0 0 1 -1.03 0Z",
      filled: true,
    },
    ...[-1.7, 1.7].flatMap((offset) => [
      { d: `M${offset} -3.6 v-2`, stroke: 1.7 },
      { d: `M${offset} 3.6 v2`, stroke: 1.7 },
      { d: `M-3.6 ${offset} h-2`, stroke: 1.7 },
      { d: `M3.6 ${offset} h2`, stroke: 1.7 },
    ]),
  ],
  // Working memory held inside the longer context. Deliberately NOT a cylinder:
  // Drive already owns that silhouette and the two would be confusable in one
  // rail. The weakest of the set — the only glyph whose metaphor you have to be
  // told — but a wrong-but-familiar icon would be worse than an abstract one.
  memory: [
    { d: harmonicRing(5.2, 0.081), stroke: 1.7 },
    { d: harmonicRing(2.3, 0.096), filled: true },
  ],
  // Agent destinations share the navigation grid and weight. Keep these
  // sparse enough for 16 px; settings already supplies the profile and key,
  // MCP supplies the plug, and Audit supplies the run-history scroll.
  agentOverview: [
    { d: "M-4.8 4.2 a6 6 0 1 1 9.6 0" },
    { d: "M0 0.6 2.7 -2.1" },
    { d: "M-1 0.6 a1 1 0 1 0 2 0 a1 1 0 1 0 -2 0", filled: true },
  ],
  // One parent delegates to two children: a hierarchy, distinct from the
  // history clock and from sharing's diagonal three-way connection.
  subagents: [
    { d: "M0 -2.4 V0 M-3.8 2.2 V0 h7.6 v2.2" },
    { d: "M-1.6 -5.6 h3.2 v3.2 h-3.2 z M-5.4 2.2 h3.2 v3.2 h-3.2 z M2.2 2.2 h3.2 v3.2 h-3.2 z" },
  ],
  // Two conversation bubbles for external chat channels. Group chat owns
  // the G; a thread owns the single bubble with its connected reply.
  channels: [
    { d: "M-4.4 -5.4 h5.8 a1.2 1.2 0 0 1 1.2 1.2 V0 a1.2 1.2 0 0 1 -1.2 1.2 h-3.5 l-3.5 2.4 v-7.8 a1.2 1.2 0 0 1 1.2 -1.2 z" },
    { d: "M4.6 -1.6 a1 1 0 0 1 1 1 v6.2 l-2.7 -2 H0.5 a1.2 1.2 0 0 1 -1.2 -1.2" },
  ],
  // The evaluation flask keeps just its neck and liquid line at small sizes.
  tests: [
    { d: "M-2.8 -5.6 h5.6 M-1.6 -5.6 v4 l-3.5 5.4 a1.1 1.1 0 0 0 0.9 1.7 h8.4 a1.1 1.1 0 0 0 0.9 -1.7 l-3.5 -5.4 v-4" },
    { d: "M-3.5 1.4 h7" },
  ],
  // Versions look back through saved changes; branching belongs to Subagents.
  versions: [
    { d: "M-5.5 -1.2 A5.6 5.6 0 1 1 -4.4 3.4 M-5.6 -4.8 v3.6 H-2" },
    { d: "M0 -2.8 V0.5 l2.4 1.4" },
  ],
  // Two identical tiles: a straight copy, distinct from Remix's glint.
  clone: [
    { d: "M1.8 -3.6 V-4.2 a1.2 1.2 0 0 0 -1.2 -1.2 h-4.8 a1.2 1.2 0 0 0 -1.2 1.2 v4.8 a1.2 1.2 0 0 0 1.2 1.2 h0.6" },
    { d: "M-0.6 -1.8 h4.8 a1.2 1.2 0 0 1 1.2 1.2 v4.8 a1.2 1.2 0 0 1 -1.2 1.2 h-4.8 a1.2 1.2 0 0 1 -1.2 -1.2 v-4.8 a1.2 1.2 0 0 1 1.2 -1.2 z" },
  ],
  // A folder holding two boards mid-flight — the project is where you and your
  // agents keep shared work, and the pills are that work in progress. The
  // folder silhouette is deliberately KEPT from the lucide mark this replaces
  // (projects were the one destination users had already learned by shape);
  // what changes is the grid and the weight, so it stops being a stranger in
  // the rail. Two pills, not lucide's three: the third fuses at 16 px.
  project: [
    { d: "M-5.5 -4.4 h3.5 l1.6 1.8 h5.9 v7 h-11 z" },
    { d: "M-2.1 -0.3 v2.4 M2.1 -0.3 v1" },
  ],
  // --- the project surface family -------------------------------------------
  // The six destinations inside a project. Drawn as a FAMILY: each is the
  // learned silhouette for its noun (a page LOOKS like a page) on the set's
  // grid and weight, with its collisions against the existing set resolved —
  // which is why overview is not an open book (skills owns that) and
  // discussion is not a filled bubble (lark owns that).
  //
  // Overview: an open book, splayed pages on a centre spine — the project's
  // intro read cover to cover (operator call: the book, not a house). It can
  // live beside the skills book because the two are different book FORMS:
  // skills is the tall closed spread with curled inner corners, this is the
  // flat-bottomed open spread with the spine showing.
  overview: [
    {
      d: "M-4.9 3.3 a0.6 0.6 0 0 1 -0.6 -0.6 v-7 a0.6 0.6 0 0 1 0.6 -0.6 h2.7 a2.2 2.2 0 0 1 2.2 2.2 a2.2 2.2 0 0 1 2.2 -2.2 h2.7 a0.6 0.6 0 0 1 0.6 0.6 v7 a0.6 0.6 0 0 1 -0.6 0.6 h-3.2 a1.7 1.7 0 0 0 -1.7 1.7 a1.7 1.7 0 0 0 -1.7 -1.7 z",
    },
    { d: "M0 -2.7 v7.7" },
  ],
  // Tasks: a todo list — one item checked, the next still open (operator
  // call: the checklist, not a kanban board). The check overruns its box the
  // way a pen's would; at 16 px box and check fuse into a solid tick-square
  // against the empty box below, which is the whole message.
  tasks: [
    { d: "M-5.4 -4.8 h3.8 v3.8 h-3.8 z M-5.4 1 h3.8 v3.8 h-3.8 z" },
    { d: "M-4.9 -3 l1.2 1.2 l2.2 -2.5" },
    { d: "M0.6 -2.9 h4.8 M0.6 2.9 h4.8" },
  ],
  // Pages: a dog-eared sheet. The fold is what keeps it apart from the
  // backoffice receipt at 16 px — corner versus torn zigzag.
  pages: [
    { d: "M-3.9 -5.4 h5 l2.8 2.8 v8 h-7.8 z" },
    { d: "M1.1 -5.4 v2.8 h2.8" },
    { d: "M-1.7 -0.2 h3.4 M-1.7 2.2 h3.4" },
  ],
  // Tables: header band plus a label column — the divider stops at the header
  // the way a real table's does.
  tables: [
    { d: "M-5.2 -4.4 h10.4 v8.8 h-10.4 z" },
    { d: "M-5.2 -1.5 h10.4" },
    { d: "M-1.6 -1.5 v5.9" },
  ],
  // Assets: a parcel — the bundle of binary files a project carries. A cube,
  // not a box-with-handle: the toolbox owns that silhouette.
  assets: [
    { d: "M0 -5.2 l4.6 2.3 v5.7 l-4.6 2.4 l-4.6 -2.4 v-5.7 z" },
    { d: "M-4.6 -2.9 L0 -0.6 L4.6 -2.9 M0 -0.6 v5.8" },
  ],
  // Discussion: a stroked, round-cornered bubble with an ellipsis — the
  // conversation still going. Everything lark's bubble is not (filled, sharp,
  // silent), so the two can never be read as one mark. Degrades by losing a
  // layer: below ~18 px the dots go first and a bubble remains.
  discussion: [
    {
      d: "M5.5 0.9 a1.4 1.4 0 0 1 -1.4 1.4 h-6.2 l-3.4 3 v-9.2 a1.4 1.4 0 0 1 1.4 -1.4 h8.2 a1.4 1.4 0 0 1 1.4 1.4 z",
    },
    {
      d: "M-2.82 -1.5 a0.62 0.62 0 1 0 1.24 0 a0.62 0.62 0 1 0 -1.24 0 M-0.62 -1.5 a0.62 0.62 0 1 0 1.24 0 a0.62 0.62 0 1 0 -1.24 0 M1.58 -1.5 a0.62 0.62 0 1 0 1.24 0 a0.62 0.62 0 1 0 -1.24 0",
      filled: true,
    },
  ],
  // Group chat: a rounded G whose bowl forms a conversation bubble. The open
  // right side and inward bar keep the letter readable at 16 px; the small
  // lower-left tail makes the conversation part of the same continuous stroke.
  groupChat: [
    { d: "M4.1 -3.7 C3.1 -4.9 1.6 -5.5 0 -5.5 C-3.1 -5.5 -5.5 -3.1 -5.5 0 C-5.5 1 -5.2 2 -4.7 2.8 L-5.6 5.6 -2.7 4.7 C-1.9 5.2 -1 5.5 0 5.5 C3.1 5.5 5.5 3.1 5.5 0 H0.7" },
  ],
  // A conversation with a reply connected to its first line. The small branch
  // distinguishes a thread from Discussion's ellipsis without adding another
  // bubble outline at sidebar sizes.
  thread: [
    { d: "M-3.7 -5 h7.4 a1.9 1.9 0 0 1 1.9 1.9 v4.5 a1.9 1.9 0 0 1 -1.9 1.9 h-5.3 l-4 2.6 v-9 a1.9 1.9 0 0 1 1.9 -1.9 z" },
    { d: "M-2.5 -2 h5 M-2.5 -2 v3 h3.6" },
  ],
  // Pin: a tilted pushpin with a solid cap and flared shoulders. The simple
  // silhouette keeps its identity in the thread list's small status badge.
  pin: [
    { d: "M-1.5 1.5 -5.5 5.5" },
    { d: "M1.2 -5.8 a1 1 0 0 1 1.4 0 l3.2 3.2 a1 1 0 0 1 -1.4 1.4 L3.8 -1.8 1.6 0.4 v2.1 a0.7 0.7 0 0 1 -1.2 0.5 l-3.4 -3.4 a0.7 0.7 0 0 1 0.5 -1.2 h2.1 l2.2 -2.2 -0.6 -0.6 a1 1 0 0 1 0 -1.4 Z", filled: true },
  ],
  // Waiting: a pinched glass outline with rounded corners and a soft mound of
  // sand at the base. Rounded so it reads as a calm state on a chat's row, not
  // a warning.
  waiting: [
    { d: "M-2.7 -5.5 H2.7 Q4.8 -5.5 4.8 -3.4 C4.8 -1.9 2.3 -0.9 0.9 0 C2.3 0.9 4.8 1.9 4.8 3.4 Q4.8 5.5 2.7 5.5 H-2.7 Q-4.8 5.5 -4.8 3.4 C-4.8 1.9 -2.3 0.9 -0.9 0 C-2.3 -0.9 -4.8 -1.9 -4.8 -3.4 Q-4.8 -5.5 -2.7 -5.5 Z" },
    { d: "M-3 5 C-3 4 -1.1 2.7 0 2.7 C1.1 2.7 3 4 3 5 Z", filled: true },
  ],
  // Sharing: the familiar three-way connection, with solid rounded tiles in
  // place of hollow nodes. The solid centres also survive small status badges.
  share: [
    { d: "M-3.5 0 L3.5 -4 M-3.5 0 L3.5 4" },
    { d: "M-4.5 -1.7 h1.4 a1 1 0 0 1 1 1 v1.4 a1 1 0 0 1 -1 1 h-1.4 a1 1 0 0 1 -1 -1 v-1.4 a1 1 0 0 1 1 -1 z M2.8 -5.7 h1.4 a1 1 0 0 1 1 1 v1.4 a1 1 0 0 1 -1 1 h-1.4 a1 1 0 0 1 -1 -1 v-1.4 a1 1 0 0 1 1 -1 z M2.8 2.3 h1.4 a1 1 0 0 1 1 1 v1.4 a1 1 0 0 1 -1 1 h-1.4 a1 1 0 0 1 -1 -1 v-1.4 a1 1 0 0 1 1 -1 z", filled: true },
  ],
  // Shared items: two linked tiles. The open corners keep the overlap clear
  // in monochrome; the diagonal connects them rather than implying a copy.
  shared: [
    { d: "M0.8 -2.6 v-1.3 a1.7 1.7 0 0 0 -1.7 -1.7 h-3 a1.7 1.7 0 0 0 -1.7 1.7 v3 a1.7 1.7 0 0 0 1.7 1.7 h1.3" },
    { d: "M-0.8 2.6 v1.3 a1.7 1.7 0 0 0 1.7 1.7 h3 a1.7 1.7 0 0 0 1.7 -1.7 v-3 a1.7 1.7 0 0 0 -1.7 -1.7 h-1.3" },
    { d: "M-2 -2 L2 2" },
  ],
  // --- settings -------------------------------------------------------------
  // Familiar silhouettes on the same grid as the project family. Keep the
  // interiors sparse: these live at 16 px in the sidebar and command palette.
  // General preferences: two sliders, with open tracks around the knobs.
  general: [
    { d: "M-5.5 -3 h2 M0.5 -3 h5 M-5.5 3 h5 M3.5 3 h2" },
    { d: "M-1.5 -5 a2 2 0 1 0 0 4 a2 2 0 1 0 0 -4 M1.5 1 a2 2 0 1 0 0 4 a2 2 0 1 0 0 -4" },
  ],
  // Two people, one in front: membership rather than an individual profile.
  members: [
    { d: "M-1.8 -5.4 a2.2 2.2 0 1 0 0 4.4 a2.2 2.2 0 1 0 0 -4.4" },
    { d: "M-5.6 5 v-1.3 a3.8 3.8 0 0 1 7.6 0 v1.3 M3.2 -5 a2.2 2.2 0 0 1 0 4.2 M3.7 0.5 a3.2 3.2 0 0 1 2.1 3 v1.5" },
  ],
  // An embedded surface inside code brackets; no third diagonal to crowd it.
  embed: [
    { d: "M-3.8 -3.5 -6.2 0 -3.8 3.5 M3.8 -3.5 6.2 0 3.8 3.5" },
    { d: "M-1 -2.2 h2 v4.4 h-2 z", filled: true },
  ],
  // The agent computer itself, the Settings rail's mark: everything Settings
  // holds belongs to one. The monitor wears the agent icon's face — two
  // filled pills, level and wide like `AGENT_ICON_EYES` — because the brand
  // badge `AgentComputerMark` carries is mush at 16 px.
  agentComputer: [
    { d: MONITOR },
    {
      d: "M-2.5 -1.5 a0.7 0.7 0 0 1 1.4 0 v1.6 a0.7 0.7 0 0 1 -1.4 0 z M1.1 -1.5 a0.7 0.7 0 0 1 1.4 0 v1.6 a0.7 0.7 0 0 1 -1.4 0 z",
      filled: true,
    },
  ],
  // The computer and its heartbeat. A monitor keeps it apart from CLI's frame.
  computerStatus: [
    { d: MONITOR },
    { d: "M-3 -0.5 h1.2 l1 -1.8 1.6 3 1 -1.2 H3", stroke: 1.3 },
  ],
  // Switcher actions: a computer with a plus and a person with a plus.
  createComputer: [
    { d: "M-0.5 -4.8 h-3.7 a1.3 1.3 0 0 0 -1.3 1.3 v5.8 a1.3 1.3 0 0 0 1.3 1.3 h8.4 a1.3 1.3 0 0 0 1.3 -1.3 v-2.8 M0 3.6 v2 M-2.5 5.6 h5" },
    { d: "M3.5 -6 v4 M1.5 -4 h4" },
  ],
  inviteMember: [
    { d: "M-2.1 -5.4 a2.3 2.3 0 1 0 0 4.6 a2.3 2.3 0 1 0 0 -4.6 M-5.8 5 v-1.3 a3.7 3.7 0 0 1 7.4 0 v1.3" },
    { d: "M4 -4.5 v4 M2 -2.5 h4" },
  ],
  cli: [
    { d: "M-4.4 -5 h8.8 a1.2 1.2 0 0 1 1.2 1.2 v7.6 a1.2 1.2 0 0 1 -1.2 1.2 h-8.8 a1.2 1.2 0 0 1 -1.2 -1.2 v-7.6 a1.2 1.2 0 0 1 1.2 -1.2 z" },
    { d: "M-3 -2 l2 2 -2 2 M1 2 h2" },
  ],
  // Archive box with a time mark: retention, not a delete action.
  retention: [
    { d: "M-5.5 -5 h11 v3 h-11 z M-4.5 -2 v6.8 h9 v-6.8" },
    { d: "M0 0.2 v2.2 h1.8", stroke: 1.4 },
  ],
  keychain: [
    { d: "M0 -2.5 a3 3 0 1 0 -6 0 a3 3 0 1 0 6 0 M-0.8 -0.4 5.5 5.5 M2.1 2.3 3.8 0.6 M4 4.1 5.7 2.4" },
  ],
  // A globe with an outward arrow, distinct from Share's connected nodes.
  egress: [
    { d: "M0 -5.5 a5.5 5.5 0 1 0 5.5 5.5 M0 -5.5 c-3 3 -3 8 0 11 M-5.5 0 H1 M0 5.5 c1.5 -1.5 2.2 -3.1 2.2 -4.5" },
    { d: "M1.5 -1.5 5.5 -5.5 M2.4 -5.5 h3.1 v3.1" },
  ],
  // One person in a profile frame, distinct from the two-person Members mark.
  account: [
    { d: "M0 -5.8 a5.8 5.8 0 1 0 0 11.6 a5.8 5.8 0 1 0 0 -11.6" },
    { d: "M0 -3.4 a1.8 1.8 0 1 0 0 3.6 a1.8 1.8 0 1 0 0 -3.6", filled: true },
    { d: "M-3.8 4.2 a3.9 3.2 0 0 1 7.6 0" },
  ],
  // Profile-menu companions, on the same grid as Account. Notifications also
  // uses this bell in the inbox navigation so the destination has one mark.
  notifications: [
    { d: "M-4.8 2.7 c1.3 -1.3 1.4 -2.5 1.4 -4 a3.4 3.4 0 0 1 6.8 0 c0 1.5 0.1 2.7 1.4 4 z M0 -5.8 v1.1" },
    { d: "M-1.4 5 a1.6 1.6 0 0 0 2.8 0" },
  ],
  tour: [
    { d: "M0 -5.8 a5.8 5.8 0 1 0 0 11.6 a5.8 5.8 0 1 0 0 -11.6" },
    { d: "M2.6 -2.6 -1.2 -1.2 -2.6 2.6 1.2 1.2 Z", stroke: 1.3 },
    { d: "M2.6 -2.6 -1.2 -1.2 1.2 1.2 Z", filled: true },
  ],
  logout: [
    { d: "M-1.5 -5.2 h-2.8 a1.2 1.2 0 0 0 -1.2 1.2 v8 a1.2 1.2 0 0 0 1.2 1.2 h2.8" },
    { d: "M-1.5 0 h7 M2.5 -3 5.5 0 2.5 3" },
  ],
  skills: [{ d: SHARED_EMBLEM.skills }],
  mcp: [{ d: SHARED_EMBLEM.mcp }],
  specialists: [{ d: SHARED_EMBLEM.specialists }],
  coding: [{ d: SHARED_EMBLEM.coding }],
};

/**
 * The silhouette the agent icon is drawn from.
 *
 * Pinned, not hashed, for the same reason as `BRAND_SEED`: changing it changes
 * the icon everywhere it appears, so treat it as an asset rather than a
 * parameter. Picked as the rounded end of the generator's range carrying its
 * median lobe character — 5 lobes, amplitude 0.112, peak/valley 1.23 — which is
 * what lets the outline and both eyes survive a 16 px rail. `blob.test.ts` pins
 * that band, so a generator change that mutates the icon fails loudly.
 *
 * The icon is the agent ANATOMY (shape + eyes), not an invented silhouette: an
 * authored star and an H-notched body were both tried and rejected for
 * departing from what agents actually look like. The third anatomy layer — the
 * initial — is per-agent, so the icon that stands for ALL agents wears none.
 */
export const AGENT_ICON_SEED = "concept-agents-2819";

/** The half-width of the box every emblem is authored on. */
export const EMBLEM_REACH = 6;

/**
 * The grid reach the agent silhouette is fitted to — deliberately PAST
 * `EMBLEM_REACH`. A round mark fitted to the same box as the set's rectangular
 * glyphs reads undersized (a circle inscribed in a square covers 79% of it),
 * so it takes the classic optical-grid correction: circles overshoot the
 * square. 6.8 puts the stroked edge at ~7.76, still inside the -8..8 viewBox.
 */
export const AGENT_ICON_REACH = 6.8;

/**
 * What fits the pinned silhouette — authored in the 100-unit box like every
 * other mark — onto the emblem grid at its overshot reach. Derived rather than
 * typed in, so it cannot drift from the seed it belongs to.
 */
export const AGENT_ICON_SCALE = AGENT_ICON_REACH / shapeMaxRadius(blobShape(AGENT_ICON_SEED));

/** The body outline's weight, in the 100-unit box. ~1.7 units once scaled. */
export const AGENT_ICON_STROKE = 8.39;

/**
 * The agent icon's eyes, in the 100-unit box.
 *
 * Authored, not seeded — the same call `BRAND_EYES` makes. A hashed agent may
 * squint, wink or sit crooked, and that variety is the point of a roster; the
 * icon that stands for ALL agents has one face and has to survive 16 px, so its
 * eyes are wide, level and symmetric. FILLED rather than punched: a stroked
 * body with knocked-out eyes is mud at 16 px, while filled eyes read against
 * the open interior. `blob.test.ts` pins that they stay inside the outline.
 */
export const AGENT_ICON_EYES = {
  width: 6.2,
  height: 13.5,
  /** Distance between the two eye centres. */
  gap: 19,
  /**
   * Vertical centre — ABOVE the midline, the way an avatar wearing an initial
   * carries its eyes (`faceLayout` puts them at 39 with the initial at 61).
   * The icon wears no initial, but the face should be the same face; the room
   * below stays open the way it does on every agent. Not all the way to 39:
   * this body is stroked and also the working variant's tumbling drum, and
   * both the eye-inside-outline margin and `AGENT_ICON_EYE_TRAVEL` collapse as
   * the eyes climb — 44.5 keeps the tilt readable with ~2.8 units of tumble.
   */
  cy: 44.5,
};

/**
 * How far the eyes may stray from home before they meet the body, in the
 * 100-unit box.
 *
 * The working variant tumbles them around inside the spinning outline like
 * balls in a drum. Authored rather than derived, because the morph below is
 * co-designed around it: every morph frame DUCKS the eyes exactly far enough
 * toward the centre that its narrowest wall still clears home reach plus this
 * radius (the body spins, so any lobe can be the one facing the eyes at any
 * moment). `blob.test.ts` re-measures the guarantee frame by frame.
 */
export const AGENT_ICON_EYE_TRAVEL = 4;

/**
 * The silhouettes the working icon shape-shifts through, in cycle order.
 *
 * All four are the generator's own output — pinned seeds, like
 * `AGENT_ICON_SEED`, hunted numerically for one representative of each body
 * type the roster actually produces, with valleys shallow enough to keep the
 * tumbling eyes off the wall and peaks that still fit the emblem viewBox. The
 * cycle starts and ends at the icon, so the working mark is always the resting
 * mark caught mid-shift, never a fifth invented shape.
 */
export const AGENT_WORKING_MORPH_SEEDS = [
  AGENT_ICON_SEED, // 5 lobes, amp 0.112 — home, the icon itself
  "agent-work-5571", // 6 lobes, amp 0.187 — the chunky flower
  "agent-work-5662", // 10 lobes, amp 0.128 — the spiky star
  "agent-work-3385", // 8 lobes, amp 0.100 — the scalloped coin
];

/**
 * One sample grid for every morph frame. SMIL can only interpolate `d` between
 * paths with an identical command skeleton, and the native sampler emits
 * `lobes × 2` points — a different count per frame — so each frame is
 * RESAMPLED onto this common grid instead. 40 divides by every pinned lobe
 * count except 6 (which at ~6.7 samples per lobe is dense enough not to
 * alias), and each frame is ROTATED so its tallest peak sits at grid angle 0 —
 * a lobe tip lands on a sample rather than between two, and the rotation is
 * free because the working icon spins anyway.
 *
 * Every frame sampling the SAME world angles is load-bearing, not tidiness:
 * SMIL lerps point i of one path to point i of the next, and if the grids were
 * anchored at different angles that lerp would drag points along chords
 * through the interior — mid-morph the body caves in past the eyes. On a
 * shared grid the lerp is purely radial, so the interpolated wall never drops
 * below the shallower frame's wall at that angle.
 */
const MORPH_SAMPLES = 40;
/** Mid-range Catmull-Rom tension — one value for all frames, same skeleton. */
const MORPH_TENSION = 1.2;
/** Wall clearance beyond reach + travel, absorbing resampling error. */
const MORPH_MARGIN = 0.4;

/**
 * The working icon's morph frames: each seed's outline resampled onto the
 * common grid, plus how far that frame's eyes duck toward the centre.
 *
 * The duck is the trick that lets the cycle reach genuinely spiky silhouettes:
 * a star's valleys cut far deeper than the icon's, and eyes riding high (as
 * the anatomy wants) would poke through them as the body spins. Sliding the
 * eyes down while the body flares — the face scrunching with the effort — buys
 * the clearance back, and reads as physics rather than a safety margin.
 * `points` carries the raw resampled outline so tests can measure clearance on
 * the real geometry instead of re-deriving it.
 */
export const AGENT_WORKING_MORPH: {
  paths: string[];
  points: [number, number][][];
  eyeDuck: number[];
} = (() => {
  const { width, height, gap, cy } = AGENT_ICON_EYES;
  const reachAt = (duck: number) => {
    let reach = 0;
    for (const side of [-1, 1]) {
      for (const ex of [-width / 2, width / 2]) {
        for (const ey of [-height / 2, height / 2]) {
          reach = Math.max(reach, Math.hypot((side * gap) / 2 + ex, cy + duck - 50 + ey));
        }
      }
    }
    return reach;
  };

  const paths: string[] = [];
  const allPoints: [number, number][][] = [];
  const eyeDuck: number[] = [];
  for (const seed of AGENT_WORKING_MORPH_SEEDS) {
    const shape = blobShape(seed);
    let minR = Infinity;
    let maxR = 0;
    let thetaPeak = 0;
    for (let i = 0; i < 720; i += 1) {
      const theta = (i / 720) * Math.PI * 2;
      const r = shape.rAt(theta);
      if (r > maxR) {
        maxR = r;
        thetaPeak = theta;
      }
      minR = Math.min(minR, r);
    }

    const points: [number, number][] = [];
    for (let i = 0; i < MORPH_SAMPLES; i += 1) {
      const theta = (i / MORPH_SAMPLES) * Math.PI * 2;
      const r = shape.rAt(theta + thetaPeak);
      points.push([50 + r * Math.cos(theta), 50 + r * Math.sin(theta)]);
    }
    paths.push(catmullRomClosed(points, MORPH_TENSION));
    allPoints.push(points);

    const wall = minR - AGENT_ICON_STROKE / 2;
    let duck = 0;
    while (duck < 50 - cy && reachAt(duck) + AGENT_ICON_EYE_TRAVEL + MORPH_MARGIN > wall) {
      duck += 0.05;
    }
    eyeDuck.push(Number(duck.toFixed(2)));
  }
  return { paths, points: allPoints, eyeDuck };
})();

// --- concept marks -----------------------------------------------------------

/**
 * Marks that stand for a CONCEPT rather than an agent — the Specialists section
 * header and the catalog categories under it. Kept out of the specialist
 * registry on purpose: `blob.test.ts` asserts that registry has exactly one
 * entry per shipped template, and a section icon is not a template anyone can
 * add to their team.
 *
 * Hues are pinned and spaced like `SPECIALIST_HUE`'s — the categories sit in
 * one column, so two that land close read as the same row twice.
 */
export const CONCEPT_MARKS: Record<
  string,
  { seed: string; hue: number; emblem: string; filled?: boolean }
> = {
  specialists: { seed: "concept-specialists", hue: 258, emblem: SHARED_EMBLEM.specialists },
  productivity: {
    seed: "concept-productivity",
    hue: 42,
    emblem: SHARED_EMBLEM.productivity,
    filled: true,
  },
  communication: {
    seed: "concept-communication",
    hue: 288,
    emblem: SHARED_EMBLEM.communication,
    // Inherited from `lark`, which is in SPECIALIST_EMBLEM_FILLED — a stroked
    // speech bubble at this size is a box with a spur.
    filled: true,
  },
  backoffice: { seed: "concept-backoffice", hue: 224, emblem: SHARED_EMBLEM.backoffice },
  operations: { seed: "concept-operations", hue: 12, emblem: SHARED_EMBLEM.operations },
  coding: { seed: "concept-coding", hue: 132, emblem: SHARED_EMBLEM.coding },
  // Teal like the salesforce specialist it fronts, but pinned on the concept
  // column's own spacing (12/42/132/224/258/288 → 180 is the open slot).
  crm: { seed: "concept-crm", hue: 180, emblem: SHARED_EMBLEM.crm },
  // Magenta — the studio colour, and the one slot left on the concept column
  // between communication's violet and operations' red-orange (330 sits 42°
  // from each), where the specialist's own viridian would collide with coding.
  creative: { seed: "concept-creative", hue: 330, emblem: SHARED_EMBLEM.creative },
  // Chartreuse — the open slot on the concept column between productivity's
  // gold and coding's green (48° and 42° away). The specialist's own Google
  // green would land on top of coding's 132°, so the category takes the
  // yellow-green slot instead.
  marketing: { seed: "concept-marketing", hue: 90, emblem: SHARED_EMBLEM.marketing },
};

/**
 * The concept key for a catalog category string, as the sidebar and the hub
 * spell them ("Back office", "Productivity"…).
 *
 * Returns null rather than a generic mark for a category nobody has drawn yet:
 * `ConceptMark` renders nothing for an unknown key, and a hole is a better
 * failure than a plausible-looking wrong icon. `blob.test.ts` sweeps every
 * shipped category through here so the hole can only ever be a NEW category,
 * never a silent regression.
 */
export function conceptKeyForCategory(category: string): string | null {
  const key = category.toLowerCase().replace(/[\s_-]+/g, "");
  // `hasOwn`, not `in`: a category called "Constructor" would otherwise resolve
  // to Object.prototype's and hand `conceptMark` a function to destructure.
  return Object.hasOwn(CONCEPT_MARKS, key) ? key : null;
}

export function conceptMark(key: string): BlobMark | null {
  const spec = Object.hasOwn(CONCEPT_MARKS, key) ? CONCEPT_MARKS[key] : undefined;
  if (!spec) return null;
  return {
    seed: spec.seed,
    shape: blobShape(spec.seed),
    palette: blobPalette(spec.seed, spec.hue),
    eyes: blobEyes(spec.seed),
    tilt: blobTilt(spec.seed),
    specialist: null,
  };
}

/**
 * A stable DOM-id stem for one mark's gradients, clip path and filters. The
 * specialist flag is folded in because one slug renders a different palette
 * with and without its pinned colour.
 *
 * It is only a stem: the component adds an id of its own per drawn mark
 * (`markInstanceId` in agent-avatar.tsx). Two marks that hash to the same stem
 * are identical, and sharing their definitions still is not harmless: the
 * browser resolves `url(#id)` to the first element with that id, and paints
 * nothing when that one sits in a `display: none` subtree.
 */
export function markDomId(mark: BlobMark): string {
  return fnv1a(`${mark.seed}#${mark.specialist ?? ""}`).toString(36);
}

/**
 * How much the emblem is scaled from its authored ±6 box. A specialist's hub
 * card renders around 32–40 px, so at 1× the emblem would be ~4 px of mush —
 * when there is no label the emblem IS the content, so it gets the room.
 */
export const EMBLEM_SCALE = 1.6;

export type FaceMode = "plain" | "label" | "emblem" | "badge";

/**
 * Where the eyes and the badge sit when they share the mark.
 *
 * Chosen by sweeping eye height, eye gap and both heights against the actual
 * silhouette, scoring badge size against how evenly the leftover space falls.
 * The first pass crammed the eyes against the crown — 3.2 units of headroom
 * versus 10.7 below the wordmark — because it only checked that nothing
 * collided, not that the result looked balanced. Shorter eyes buy the headroom
 * without costing badge size: 7.7 above, 6.5 between, 11.5 below.
 */
export const BADGE_EYE_Y = 35;
export const BADGE_TEXT_Y = 56;

/**
 * Vertical centres for the eyes and whatever shares the face with them.
 * Which element sits on top is seeded (`eyes.above`), and the three modes need
 * different spacing: an emblem is far taller than a label line, so the eyes
 * move further out of its way. `blob.test.ts` pins that they never collide and
 * that the emblem stays inside the silhouette.
 */
export function faceLayout(eyes: BlobEyes, mode: FaceMode | boolean = "plain") {
  const resolved: FaceMode = mode === true ? "label" : mode === false ? "plain" : mode;
  // The badge mode is the brand mark's, and it is pinned rather than seeded:
  // the eyes always sit above the wordmark, the way they would on a face.
  if (resolved === "badge") {
    return { eyeY: BADGE_EYE_Y, labelY: BADGE_TEXT_Y, emblemY: BADGE_TEXT_Y, badgeY: BADGE_TEXT_Y };
  }
  const eyeY =
    resolved === "label"
      ? eyes.above
        ? 39
        : 65
      : resolved === "emblem"
        ? eyes.above
          ? 40
          : 60
        : eyes.above
          ? 46
          : 54;
  return {
    eyeY,
    labelY: eyes.above ? 61 : 39,
    emblemY: eyes.above ? 58 : 42,
    badgeY: BADGE_TEXT_Y,
  };
}
