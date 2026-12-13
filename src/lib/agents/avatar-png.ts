// Server-side rasterizer for the agent avatar — the same mark the web app
// renders (`AgentAvatar`), as a PNG for surfaces that need a raster image
// (today: the Slack app icon uploaded by the runtime's register flow).
// Selection mirrors agent-avatar.tsx exactly: the workspace admin gets the
// Agent OS brand mark, every other agent gets its slug-derived generated mark.
// Keep the two in sync — this module is the avatar's only non-SVG rendering.

import { deflateSync } from "node:zlib";

import {
  agentPinnedHue,
  blobMark,
  brandBadgeSize,
  brandMark,
  faceLayout,
  BRAND_BADGE,
  GRADIENT_SPAN,
  QUAD_SEAM_HALF,
  SHEEN_PEAK,
  specialistKeyForAgentSlug,
  type BlobMark,
} from "@/components/agent-art/blob";
import type { PixelPalette } from "@/components/pixel-art/sprite";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";

/** Slack app icons must be square and at least 512px. */
export const AVATAR_PNG_SIZE = 512;

/** `#rgb` / `#rrggbb` / `hsl(h s% l%)` — the two forms the palettes use. */
function parseColor(color: string): [number, number, number] {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  }
  const hsl = color.match(/^hsl\(\s*([\d.]+)[,\s]+([\d.]+)%[,\s]+([\d.]+)%\s*\)$/i);
  if (hsl) {
    const h = Number(hsl[1]) / 360;
    const s = Number(hsl[2]) / 100;
    const l = Number(hsl[3]) / 100;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (t0: number) => {
      const t = ((t0 % 1) + 1) % 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [
      Math.round(channel(h + 1 / 3) * 255),
      Math.round(channel(h) * 255),
      Math.round(channel(h - 1 / 3) * 255),
    ];
  }
  throw new Error(`unsupported palette color: ${color}`);
}

// --- Minimal PNG writer ------------------------------------------------------
//
// Truecolor-with-alpha, no interlace, filter 0 on every scanline. Hand-rolled
// (signature + IHDR + IDAT + IEND over node:zlib) so the control plane needs
// no image dependency for what is a nearest-neighbor upscale of a 16×21 grid.

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([header, body, crc]);
}

/** Encode an RGBA pixel buffer (`4 * size * size` bytes) as a PNG. */
export function encodePng(rgba: Buffer, width: number, height: number): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    // Leading 0 = "None" filter for the scanline.
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: truecolor + alpha
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Rasterize a grid+palette to a square PNG: nearest-neighbor cells at the
 * largest integer scale that fits, centered on a solid background (Slack
 * composites icons onto light surfaces, so transparent corners would render
 * as ragged white — a deliberate background reads as designed).
 */
export function rasterizeSprite(
  grid: string[],
  palette: PixelPalette,
  options?: { size?: number; background?: string },
): Buffer {
  const size = options?.size ?? AVATAR_PNG_SIZE;
  const [br, bg, bb] = parseColor(options?.background ?? "#ffffff");
  const gridHeight = grid.length;
  const gridWidth = grid.reduce((max, row) => Math.max(max, row.length), 0);
  const cell = Math.floor(size / Math.max(gridWidth, gridHeight, 1));
  if (cell < 1) throw new Error(`sprite ${gridWidth}×${gridHeight} exceeds ${size}px canvas`);
  const offsetX = Math.floor((size - gridWidth * cell) / 2);
  const offsetY = Math.floor((size - gridHeight * cell) / 2);

  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    rgba[i * 4] = br;
    rgba[i * 4 + 1] = bg;
    rgba[i * 4 + 2] = bb;
    rgba[i * 4 + 3] = 255;
  }
  for (let y = 0; y < gridHeight; y += 1) {
    const row = grid[y] ?? "";
    for (let x = 0; x < row.length; x += 1) {
      const color = palette[row[x] ?? ""];
      if (!color) continue; // transparent cell (`.`), same as PixelSprite
      const [r, g, b] = parseColor(color);
      for (let dy = 0; dy < cell; dy += 1) {
        const base = ((offsetY + y * cell + dy) * size + offsetX + x * cell) * 4;
        for (let dx = 0; dx < cell; dx += 1) {
          rgba[base + dx * 4] = r;
          rgba[base + dx * 4 + 1] = g;
          rgba[base + dx * 4 + 2] = b;
          rgba[base + dx * 4 + 3] = 255;
        }
      }
    }
  }
  return encodePng(rgba, size, size);
}

// --- Blob rasterizer ---------------------------------------------------------
//
// The generated agent mark is beziers, gradients and a blur — none of which a
// grid upscale can express. Rather than pull a real rasteriser (resvg / satori
// / sharp) into the control plane for one 512px icon, this fills the mark
// ANALYTICALLY: `blobShape().rAt(theta)` is the outline radius, so a pixel is
// inside when its polar radius is under it. No path flattening, no scanline
// fill, no dependency — and it is exactly the same outline the SVG draws,
// which `blob.test.ts` pins ("rAt tracks the drawn outline").
//
// Deliberately omitted: the label (an app icon has the app's name beside it)
// and the specialist emblem — this module writes pixels with no path
// rasterizer, and the emblem is a stroked SVG path. A specialist's pinned
// COLOUR does carry over (`specialistKeyForAgentSlug` below), which is the
// layer that makes the icon read as the same agent; the emblem is the one way
// this mark is thinner than the SVG one.

/** 3×3 supersampling. One-shot at registration time, so exactness beats speed. */
const BLOB_SUPERSAMPLE = 3;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Distance from a point to a vertical capsule (the eye shape: rx = width/2). */
function capsuleDistance(px: number, py: number, x: number, y: number, w: number, h: number): number {
  const r = w / 2;
  const cx = x + r;
  const top = y + r;
  const bottom = y + h - r;
  const clampedY = Math.min(Math.max(py, Math.min(top, bottom)), Math.max(top, bottom));
  return Math.hypot(px - cx, py - clampedY) - r;
}

// --- badge glyphs ------------------------------------------------------------
//
// The brand mark's "OS" has to survive into the PNG, and this module writes
// pixels itself — there is no text engine and no font to shape with. So the two
// letters are authored as analytic shapes on a 1-em box centred on the origin:
// O as an elliptical annulus, S as two stacked elliptical arcs joined at the
// waist. They only have to match the SVG's proportions closely enough that the
// Slack icon reads as the same mark, not to be metrically identical to the
// system UI face.

/** Advance per glyph, in ems — the SVG's 0.74 em cap less its -0.02 tracking. */
const GLYPH_ADVANCE = 0.72;

function inO(x: number, y: number, em: number): boolean {
  const rx = 0.345 * em;
  const ry = 0.36 * em;
  const t = 0.125 * em;
  if ((x * x) / (rx * rx) + (y * y) / (ry * ry) > 1) return false;
  const ix = rx - t;
  const iy = ry - t;
  return (x * x) / (ix * ix) + (y * y) / (iy * iy) >= 1; // the ring
}

/**
 * The S: two elliptical bowls stacked so their centrelines meet at the waist,
 * each drawn as a stroked arc with the opening facing the letter's own way —
 * the top bowl opens lower-right, the bottom bowl upper-left. Membership is
 * "close enough to the bowl's centreline ellipse, at an angle the arc covers";
 * the first-order distance estimate `(e - 1) / |∇e|` keeps the stroke weight
 * even around the whole bowl.
 */
function inS(x: number, y: number, em: number): boolean {
  const t = 0.125 * em;
  const rx = 0.26 * em;
  // Bowl half-height: two bowls plus the stroke's cap reach the 0.72 em cap.
  const ry = 0.14875 * em;
  for (const side of [-1, 1]) {
    const dx = x;
    const dy = y - side * ry; // bowl centres sit at ±ry, tangent at the waist
    const u = dx / rx;
    const v = dy / ry;
    const e = Math.hypot(u, v);
    if (e === 0) continue;
    const grad = Math.hypot(dx / (rx * rx), dy / (ry * ry)) / e;
    if (Math.abs((e - 1) / grad) > t / 2) continue;
    const phi = Math.atan2(v, u); // parametric angle, y-down
    if (side < 0) {
      // Top bowl: covered from the waist (90°) round the left and top to the
      // upper-right terminal (-30°); the gap in between is the opening.
      if (!(phi > -Math.PI / 6 && phi < Math.PI / 2)) return true;
    } else {
      // Bottom bowl, by point symmetry: gap from the lower-left terminal
      // (150°) round to the waist (-90°).
      if (!(phi > (5 * Math.PI) / 6 || phi < -Math.PI / 2)) return true;
    }
  }
  return false;
}

/**
 * Whether (x, y) — in the mark's frame, relative to the badge's optical centre
 * — falls inside the badge text. Only "OS" is supported, which is the only
 * badge that exists; anything else renders as no badge rather than as mystery
 * glyphs.
 */
function inBadge(badge: string, x: number, y: number, em: number): boolean {
  if (badge !== "OS") return false;
  const half = (GLYPH_ADVANCE * em) / 2;
  return inO(x + half, y, em) || inS(x - half, y, em);
}

/**
 * The generated mark as a square PNG. Mirrors `BlobSvg` layer for layer:
 * outer glow, gradient body, top-left sheen, then the eyes.
 */
export function rasterizeBlob(
  seed: string,
  options?: { size?: number; background?: string; specialist?: string | null; pinnedHue?: number },
): Buffer {
  return rasterizeMark(blobMark(seed, options?.specialist, options?.pinnedHue), options);
}

/**
 * As `rasterizeBlob`, but for a mark that is composed rather than hashed — the
 * brand mark, whose palette carries a multi-hue ramp and which wears a badge
 * in place of a face.
 *
 * `background: "transparent"` keeps the mark's own coverage as alpha, for
 * surfaces that may be light or dark (email in a dark-mode client), where any
 * solid square shows.
 */
export function rasterizeMark(
  mark: BlobMark,
  options?: { size?: number; background?: string; badge?: string | null },
): Buffer {
  const size = options?.size ?? AVATAR_PNG_SIZE;
  const transparent = options?.background === "transparent";
  // Composited onto black, every sample below is colour × coverage — already
  // premultiplied — so the transparent path only divides the coverage back out.
  const bg = parseColor(transparent ? "#000000" : (options?.background ?? "#ffffff"));
  const badge = options?.badge ?? null;

  const { shape, palette, eyes, tilt } = mark;
  const { eyeY, badgeY } = faceLayout(eyes, badge ? "badge" : "plain");
  const badgeEm = badge ? brandBadgeSize(shape, badgeY) : 0;

  const glow = parseColor(palette.glow);
  const sheen = palette.sheen ?? SHEEN_PEAK;

  // The body ramp, as parsed stops. A hashed mark has three; the brand mark
  // paints a 2×2 quad instead (below) — same source of truth as the SVG.
  const ramp = [
    { offset: 0, color: palette.light },
    { offset: 0.52, color: palette.mid },
    { offset: 1, color: palette.deep },
  ].map((s) => ({ offset: s.offset, rgb: parseColor(s.color) }));

  // The quad, mirroring the SVG's construction exactly: the top row's
  // gradient overlaid by the bottom row's through the seam-ramp mask, which
  // reduces analytically to a bilinear blend clamped outside the seam —
  // `QUAD_SEAM_HALF` is the shared dial with `brandMarkSvg` and `BlobSvg`.
  const quadCorners = palette.quad
    ? {
        tl: parseColor(palette.quad.tl),
        tr: parseColor(palette.quad.tr),
        bl: parseColor(palette.quad.bl),
        br: parseColor(palette.quad.br),
      }
    : null;

  const seamRamp = (v: number) =>
    Math.min(1, Math.max(0, (v + QUAD_SEAM_HALF) / (QUAD_SEAM_HALF * 2)));

  const sampleQuad = (lx: number, ly: number): [number, number, number] => {
    const fx = seamRamp(lx);
    const fy = seamRamp(ly);
    const { tl, tr, bl, br } = quadCorners!;
    return [0, 1, 2].map((i) =>
      lerp(lerp(tl[i]!, tr[i]!, fx), lerp(bl[i]!, br[i]!, fx), fy),
    ) as [number, number, number];
  };

  const sampleRamp = (t: number): [number, number, number] => {
    if (t <= ramp[0]!.offset) return ramp[0]!.rgb;
    for (let i = 1; i < ramp.length; i += 1) {
      const a = ramp[i - 1]!;
      const b = ramp[i]!;
      if (t <= b.offset) {
        const span = b.offset - a.offset;
        return lerpRgb(a.rgb, b.rgb, span === 0 ? 0 : (t - a.offset) / span);
      }
    }
    return ramp[ramp.length - 1]!.rgb;
  };

  // Gradient axis, in the mark's own (pre-tilt) frame — the SVG gradient is
  // userSpaceOnUse inside the rotated group, so it rotates with the shape.
  const angle = (palette.angle * Math.PI) / 180;
  const gx = Math.cos(angle) * GRADIENT_SPAN;
  const gy = Math.sin(angle) * GRADIENT_SPAN;
  const axisLenSq = 4 * GRADIENT_SPAN * GRADIENT_SPAN;

  const markCos = Math.cos((-tilt * Math.PI) / 180);
  const markSin = Math.sin((-tilt * Math.PI) / 180);
  const eyeCos = Math.cos((-eyes.tilt * Math.PI) / 180);
  const eyeSin = Math.sin((-eyes.tilt * Math.PI) / 180);

  const rgba = Buffer.alloc(size * size * 4);
  const step = 100 / size;
  const sub = BLOB_SUPERSAMPLE;
  const subWeight = 1 / (sub * sub);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let rAcc = bg[0];
      let gAcc = bg[1];
      let bAcc = bg[2];
      let aAcc = 0;

      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          // Canvas pixel → user space → un-rotate into the mark's frame.
          const ux = (px + (sx + 0.5) / sub) * step - 50;
          const uy = (py + (sy + 0.5) / sub) * step - 50;
          const lx = ux * markCos - uy * markSin;
          const ly = ux * markSin + uy * markCos;

          const radius = Math.hypot(lx, ly);
          const outline = shape.rAt(Math.atan2(ly, lx));

          let r = bg[0];
          let g = bg[1];
          let b = bg[2];
          let coverage = 0;

          if (radius <= outline) {
            coverage = 1;
            let body: [number, number, number];
            if (quadCorners) {
              body = sampleQuad(lx, ly);
            } else {
              // Body gradient: project onto the axis, then sample the ramp.
              const t = Math.min(
                1,
                Math.max(0, ((lx + gx) * 2 * gx + (ly + gy) * 2 * gy) / axisLenSq),
              );
              body = sampleRamp(t);
            }
            r = body[0];
            g = body[1];
            b = body[2];

            // Sheen: white radial from (34, 26), 0.5 → 0.08 → 0 over r = 72.
            const sheenD = Math.hypot(lx + 50 - 34, ly + 50 - 26) / 72;
            const sheenA =
              sheenD >= 1
                ? 0
                : sheenD <= 0.55
                  ? lerp(sheen, sheen * 0.16, sheenD / 0.55)
                  : lerp(sheen * 0.16, 0, (sheenD - 0.55) / 0.45);
            if (sheenA > 0) {
              r = lerp(r, 255, sheenA);
              g = lerp(g, 255, sheenA);
              b = lerp(b, 255, sheenA);
            }
          } else {
            // Outer glow: the SVG blurs a copy of the shape at sigma 4.5 and
            // composites it at 0.5. Radial falloff from the outline is a close
            // enough stand-in on a solid background.
            const d = radius - outline;
            const a = 0.5 * Math.exp(-(d * d) / (2 * 4.5 * 4.5));
            if (a > 0.002) {
              coverage = a;
              r = lerp(bg[0], glow[0], a);
              g = lerp(bg[1], glow[1], a);
              b = lerp(bg[2], glow[2], a);
            }
          }

          // Eyes sit above the body, in their own rotated frame.
          const ex = lx;
          const ey = ly + 50 - eyeY;
          const rx = ex * eyeCos - ey * eyeSin;
          const ry = ex * eyeSin + ey * eyeCos;
          for (const side of [-1, 1]) {
            const h = eyes.height * (eyes.wink && side < 0 ? 0.45 : 1);
            const dist = capsuleDistance(
              rx,
              ry,
              (side * eyes.gap) / 2 - eyes.width / 2,
              -h / 2,
              eyes.width,
              h,
            );
            if (dist <= 0) {
              r = 255;
              g = 255;
              b = 255;
              coverage = 1;
            }
          }

          // The badge shares the mark with the eyes, as it does in the SVG.
          if (badge && inBadge(badge, lx, ly + 50 - badgeY, badgeEm)) {
            r = 255;
            g = 255;
            b = 255;
            coverage = 1;
          }

          rAcc += (r - bg[0]) * subWeight;
          gAcc += (g - bg[1]) * subWeight;
          bAcc += (b - bg[2]) * subWeight;
          aAcc += coverage * subWeight;
        }
      }

      const i = (py * size + px) * 4;
      if (transparent) {
        const alpha = Math.min(1, aAcc);
        const straight = (v: number) =>
          alpha > 0 ? Math.round(Math.min(255, Math.max(0, v / alpha))) : 0;
        rgba[i] = straight(rAcc);
        rgba[i + 1] = straight(gAcc);
        rgba[i + 2] = straight(bAcc);
        rgba[i + 3] = Math.round(alpha * 255);
      } else {
        rgba[i] = Math.round(Math.min(255, Math.max(0, rAcc)));
        rgba[i + 1] = Math.round(Math.min(255, Math.max(0, gAcc)));
        rgba[i + 2] = Math.round(Math.min(255, Math.max(0, bAcc)));
        rgba[i + 3] = 255;
      }
    }
  }

  return encodePng(rgba, size, size);
}

/**
 * The agent's avatar as a square PNG (512×512 unless `size` is given — the
 * Teams app package needs an exact 192×192). The admin renders the Agent OS brand
 * mark; an agent installed from a specialist template renders its slug-derived
 * silhouette in that template's pinned colour; every other agent renders the
 * plain slug-derived mark. Mirrors `AgentAvatar` — keep the two in sync, this
 * module is the avatar's only non-SVG rendering (minus the emblem, see the
 * header).
 */
export function agentAvatarPng(input: {
  slug: string;
  name?: string | null;
  /** The agent's stamped `agents.template_id`, when the caller has the row. */
  templateId?: string | null;
  size?: number;
}): Buffer {
  const slug = input.slug.replace(/^@/, "").trim();
  const options = input.size ? { size: input.size } : {};
  if (isAdminAgentSlug(slug.toLowerCase())) {
    return rasterizeMark(brandMark(), { badge: BRAND_BADGE, ...options });
  }
  return rasterizeBlob(slug || input.name || "agent", {
    ...options,
    specialist: specialistKeyForAgentSlug(slug, input.templateId),
    pinnedHue: agentPinnedHue(slug, input.name),
  });
}
