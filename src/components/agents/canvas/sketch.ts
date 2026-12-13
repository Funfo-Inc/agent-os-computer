// Hand-drawn ("sketchy") canvas primitives, shared by the agent capability
// canvas and the workspace org-chart canvas. Pure + isomorphic (no React, no
// server/client-only deps) so the same geometry runs in layout code and in
// either canvas component, and can be unit-tested directly.

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** Hand-drawn lettering for node titles; CJK glyphs fall back to the system font. */
export const HAND_FONT: { fontFamily: string } = {
  fontFamily:
    '"Virgil", "Segoe Print", "Bradley Hand", "Comic Neue", "Comic Sans MS", cursive',
};

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// Deterministic PRNG so the sketchy strokes are stable across renders (jitter
// from Math.random would shimmer on every state change).
export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

function roughSegment(
  rand: () => number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  jitter: number,
): string {
  const j = () => (rand() - 0.5) * jitter * 2;
  const mx = (x1 + x2) / 2 + j();
  const my = (y1 + y2) / 2 + j();
  return `M${(x1 + j()).toFixed(1)} ${(y1 + j()).toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${(x2 + j()).toFixed(1)} ${(y2 + j()).toFixed(1)}`;
}

/** Two slightly-offset passes around the box, like Excalidraw's double stroke. */
export function roughRectPath(w: number, h: number, seed: number): string {
  const rand = mulberry32(seed);
  const parts: string[] = [];
  for (let pass = 0; pass < 2; pass++) {
    parts.push(
      roughSegment(rand, 0, 0, w, 0, 1.6),
      roughSegment(rand, w, 0, w, h, 1.6),
      roughSegment(rand, w, h, 0, h, 1.6),
      roughSegment(rand, 0, h, 0, 0, 1.6),
    );
  }
  return parts.join(" ");
}

export function rectCenter(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** Point where the segment from the rect's center toward `toward` crosses its border. */
export function anchorOnRect(r: Rect, toward: Point): Point {
  const c = rectCenter(r);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const tx = dx === 0 ? Infinity : r.w / 2 / Math.abs(dx);
  const ty = dy === 0 ? Infinity : r.h / 2 / Math.abs(dy);
  const t = Math.min(tx, ty);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

export function pullBack(p: Point, toward: Point, gap: number): Point {
  const dx = toward.x - p.x;
  const dy = toward.y - p.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: p.x + (dx / len) * gap, y: p.y + (dy / len) * gap };
}

/**
 * Sketchy cubic curve with a hand-drawn arrowhead at `b`. `passes` controls the
 * stroke style: 2 (default) is the Excalidraw-style double stroke; 1 is a single
 * clean line (one stroke, one arrowhead).
 */
export function roughEdgePath(a: Point, b: Point, seed: number, passes = 2): string {
  const rand = mulberry32(seed);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const parts: string[] = [];
  let tangent: Point = { x: dx, y: dy };
  for (let pass = 0; pass < passes; pass++) {
    const bow = (rand() - 0.5) * Math.min(26, len * 0.16);
    const j = () => (rand() - 0.5) * 3;
    const c1 = { x: a.x + dx / 3 + nx * bow + j(), y: a.y + dy / 3 + ny * bow + j() };
    const c2 = { x: a.x + (2 * dx) / 3 + nx * bow + j(), y: a.y + (2 * dy) / 3 + ny * bow + j() };
    parts.push(
      `M${(a.x + j()).toFixed(1)} ${(a.y + j()).toFixed(1)} C${c1.x.toFixed(1)} ${c1.y.toFixed(1)} ${c2.x.toFixed(1)} ${c2.y.toFixed(1)} ${(b.x + j()).toFixed(1)} ${(b.y + j()).toFixed(1)}`,
    );
    if (pass === 0) tangent = { x: b.x - c2.x, y: b.y - c2.y };
  }
  const ang = Math.atan2(tangent.y, tangent.x);
  for (const da of [Math.PI * 0.82, -Math.PI * 0.82]) {
    const ex = b.x + Math.cos(ang + da) * 11 + (rand() - 0.5) * 2;
    const ey = b.y + Math.sin(ang + da) * 11 + (rand() - 0.5) * 2;
    parts.push(`M${b.x.toFixed(1)} ${b.y.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)}`);
  }
  return parts.join(" ");
}

/** Edge between two rects: anchored on each border, pulled back to leave a small gap. */
export function roughRectEdgePath(from: Rect, to: Rect, seed: number, passes = 2): string {
  const a0 = anchorOnRect(from, rectCenter(to));
  const b0 = anchorOnRect(to, rectCenter(from));
  const a = pullBack(a0, b0, 6);
  const b = pullBack(b0, a0, 8);
  return roughEdgePath(a, b, seed, passes);
}
