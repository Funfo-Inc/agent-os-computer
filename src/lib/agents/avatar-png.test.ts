import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

import { BRAND_BADGE, blobMark, brandMark } from "@/components/agent-art/blob";
import {
  AVATAR_PNG_SIZE,
  agentAvatarPng,
  encodePng,
  rasterizeBlob,
  rasterizeMark,
  rasterizeSprite,
} from "@/lib/agents/avatar-png";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Parse the chunks of a PNG buffer into { type, data } records. */
function chunksOf(png: Buffer): Array<{ type: string; data: Buffer }> {
  const chunks: Array<{ type: string; data: Buffer }> = [];
  let offset = PNG_SIGNATURE.length;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("latin1");
    chunks.push({ type, data: png.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  return chunks;
}

/** Decode a filter-0 truecolor+alpha PNG back to raw RGBA (test-side inverse). */
function decodeRgba(png: Buffer, width: number, height: number): Buffer {
  const idat = chunksOf(png).find((c) => c.type === "IDAT");
  assert.ok(idat, "PNG has an IDAT chunk");
  const raw = inflateSync(idat.data);
  const stride = width * 4;
  const rgba = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    assert.equal(raw[y * (stride + 1)], 0, "every scanline uses filter 0");
    raw.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return rgba;
}

test("encodePng produces a well-formed PNG (signature, IHDR geometry, round-trip)", () => {
  const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]);
  const png = encodePng(rgba, 2, 2);
  assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE);
  const chunks = chunksOf(png);
  assert.deepEqual(
    chunks.map((c) => c.type),
    ["IHDR", "IDAT", "IEND"],
  );
  const ihdr = chunks[0]!.data;
  assert.equal(ihdr.readUInt32BE(0), 2);
  assert.equal(ihdr.readUInt32BE(4), 2);
  assert.equal(ihdr[8], 8); // bit depth
  assert.equal(ihdr[9], 6); // truecolor + alpha
  assert.deepEqual(decodeRgba(png, 2, 2), rgba);
});

test("rasterizeSprite paints palette cells over the background at integer scale", () => {
  // 2×2 grid on an 8px canvas → 4px cells, no letterboxing.
  const png = rasterizeSprite(["xy", "yx"], { x: "#000000", y: "hsl(0 100% 50%)" }, { size: 8 });
  const rgba = decodeRgba(png, 8, 8);
  const px = (x: number, y: number) => [...rgba.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 3)];
  assert.deepEqual(px(0, 0), [0, 0, 0]); // `x` cell
  assert.deepEqual(px(3, 3), [0, 0, 0]); // still inside the same 4px cell
  assert.deepEqual(px(4, 0), [255, 0, 0]); // `y` cell — hsl red
  assert.deepEqual(px(0, 4), [255, 0, 0]);
});

test("transparent grid cells show the background", () => {
  const png = rasterizeSprite(["x."], { x: "#000000" }, { size: 8, background: "#123456" });
  const rgba = decodeRgba(png, 8, 8);
  const right = [...rgba.subarray((0 * 8 + 7) * 4, (0 * 8 + 7) * 4 + 3)];
  assert.deepEqual(right, [0x12, 0x34, 0x56]);
});

test("agentAvatarPng is 512×512, deterministic per slug, distinct across slugs", () => {
  const a1 = agentAvatarPng({ slug: "slack-guide", name: "Slack Guide" });
  const a2 = agentAvatarPng({ slug: "slack-guide", name: "Slack Guide" });
  const b = agentAvatarPng({ slug: "zengin", name: "全銀スペシャリスト" });
  const ihdr = chunksOf(a1)[0]!.data;
  assert.equal(ihdr.readUInt32BE(0), AVATAR_PNG_SIZE);
  assert.equal(ihdr.readUInt32BE(4), AVATAR_PNG_SIZE);
  assert.deepEqual(a1, a2);
  assert.notDeepEqual(a1, b);
});

test("rasterizeBlob fills exactly the outline the SVG path draws", () => {
  // This is the whole reason the control plane needs no bezier rasteriser: the
  // PNG fills by `rAt` while the browser strokes the bezier. If they drift, the
  // Slack app icon silently stops matching the in-app avatar.
  const size = 128;
  const seed = "zengin";
  // Black, not white: the eyes are painted pure white, so a white background
  // would make an eye pixel read as "unpainted". The body gradient never
  // reaches black (lightness stays 46–68%), so this is unambiguous.
  const png = rasterizeBlob(seed, { size, background: "#000000" });
  const rgba = decodeRgba(png, size, size);
  const { shape, tilt } = blobMark(seed);

  const cos = Math.cos((-tilt * Math.PI) / 180);
  const sin = Math.sin((-tilt * Math.PI) / 180);
  const step = 100 / size;

  let inside = 0;
  let outside = 0;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const ux = (px + 0.5) * step - 50;
      const uy = (py + 0.5) * step - 50;
      const lx = ux * cos - uy * sin;
      const ly = ux * sin + uy * cos;
      const radius = Math.hypot(lx, ly);
      const outline = shape.rAt(Math.atan2(ly, lx));
      const i = (py * size + px) * 4;
      const isBackground = rgba[i] === 0 && rgba[i + 1] === 0 && rgba[i + 2] === 0;

      // Skip the antialiased rim and the glow band, which are meant to blend.
      if (radius < outline - 2) {
        inside += 1;
        assert.ok(!isBackground, `pixel ${px},${py} is inside the mark but painted background`);
      } else if (radius > outline + 22) {
        outside += 1;
        assert.ok(isBackground, `pixel ${px},${py} is far outside the mark but painted`);
      }
    }
  }
  assert.ok(inside > 2000, `expected a substantial interior, sampled ${inside}`);
  assert.ok(outside > 2000, `expected a substantial exterior, sampled ${outside}`);
});

test("rasterizeBlob paints the eyes", () => {
  // The eyes are the only pure-white element; if the capsule maths is wrong
  // they vanish into the gradient and the mark loses its face.
  const size = 128;
  const png = rasterizeBlob("zengin", { size, background: "#f0f0f0" });
  const rgba = decodeRgba(png, size, size);
  let white = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] === 255 && rgba[i + 1] === 255 && rgba[i + 2] === 255) white += 1;
  }
  assert.ok(white > 20, `expected white eye pixels, found ${white}`);
});

test("rasterizeBlob is deterministic and differs across slugs", () => {
  assert.deepEqual(rasterizeBlob("lark", { size: 64 }), rasterizeBlob("lark", { size: 64 }));
  assert.notDeepEqual(rasterizeBlob("lark", { size: 64 }), rasterizeBlob("line", { size: 64 }));
});

test("the admin agent renders the Agent OS brand mark", () => {
  const png = agentAvatarPng({ slug: "administrator", name: "管理者" });
  const rgba = decodeRgba(png, AVATAR_PNG_SIZE, AVATAR_PNG_SIZE);

  // The badge is painted pure white, and nothing else in the mark is — the
  // sheen only ever lightens toward white without reaching it.
  let badge = 0;
  // The quad paints fire orange, emerald, golden yellow and azure, one per
  // quadrant, so the raster must contain a real patch of each. A single-hue
  // fill — or a renderer that dropped a quadrant — fails this. Orange and
  // yellow split on green: the sheen lightens the orange corner, but never
  // enough to cross the yellow floor.
  let orange = 0;
  let emerald = 0;
  let yellow = 0;
  let azure = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    if (r === 255 && g === 255 && b === 255) badge += 1;
    if (r > 200 && g > 110 && g < 170 && b < 135) orange += 1;
    if (r < 90 && g > 95 && g < 175 && b > 55 && b < 135) emerald += 1;
    if (r > 200 && g >= 175 && g < 230 && b < 130) yellow += 1;
    if (r < 125 && g > 105 && g < 190 && b > 190) azure += 1;
  }
  assert.ok(badge > 500, `expected a white "OS" badge, found ${badge} px`);
  assert.ok(orange > 200, `quad is missing its orange corner (${orange} px)`);
  assert.ok(emerald > 200, `quad is missing its emerald corner (${emerald} px)`);
  assert.ok(yellow > 200, `quad is missing its yellow corner (${yellow} px)`);
  assert.ok(azure > 200, `quad is missing its azure corner (${azure} px)`);
});

test("the admin PNG is the brand mark, not a hashed one", () => {
  const admin = agentAvatarPng({ slug: "administrator", name: "管理者" });
  // `leader` is the older admin slug and must resolve to the same mark.
  assert.deepEqual(admin, agentAvatarPng({ slug: "leader", name: "Leader" }));
  assert.notDeepEqual(admin, agentAvatarPng({ slug: "administrator-2", name: "Not admin" }));
});

test("a transparent mark is the white-background mark minus the white", () => {
  const size = 96;
  const options = { badge: BRAND_BADGE, size };
  const onWhite = decodeRgba(rasterizeMark(brandMark(), options), size, size);
  const clear = decodeRgba(
    rasterizeMark(brandMark(), { ...options, background: "transparent" }),
    size,
    size,
  );

  // Corners are empty, so a dark-mode email shows no square around the mark.
  for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]]) {
    assert.equal(clear[(y! * size + x!) * 4 + 3], 0, `corner (${x}, ${y}) is transparent`);
  }

  // Laid back over white, every pixel matches the white-background render
  // (±2 for rounding the alpha and the un-premultiplied colour separately).
  let opaque = 0;
  let partial = 0;
  for (let i = 0; i < clear.length; i += 4) {
    const a = clear[i + 3]! / 255;
    if (a === 1) opaque += 1;
    else if (a > 0) partial += 1;
    for (let c = 0; c < 3; c += 1) {
      const composed = clear[i + c]! * a + 255 * (1 - a);
      assert.ok(
        Math.abs(composed - onWhite[i + c]!) <= 2,
        `pixel ${i / 4} channel ${c}: ${composed.toFixed(1)} vs ${onWhite[i + c]}`,
      );
    }
  }
  assert.ok(opaque > 1000, `the body is fully opaque (${opaque} px)`);
  assert.ok(partial > 500, `the glow and edges are partly transparent (${partial} px)`);
});
