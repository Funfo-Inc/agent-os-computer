import assert from "node:assert/strict";
import { describe, it } from "node:test";

import sharp from "sharp";

import {
  MAX_IMAGE_PATCHES,
  MAX_IMAGE_SIDE_PX,
  MODEL_RENDITION_MAX_DIMENSION,
  exceedsModelImageLimits,
  fitWithin,
  imagePatchCount,
  isFittableImageMime,
  probeImageDimensions,
  renderModelRendition,
} from "./image-fit";

// The shape that failed live (2026-09-10): a 6200x5600 photo is 194 x 175 =
// 33,950 patches, over OpenAI's 30,000. Solid colour so the encode is quick.
const OVERSIZED = { width: 6200, height: 5600 };

async function makeJpeg(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 80, b: 40 } },
  })
    .jpeg({ quality: 50 })
    .toBuffer();
}

async function makePng(width: number, height: number, alpha = false): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha ? { r: 0, g: 0, b: 0, alpha: 0 } : { r: 10, g: 200, b: 30 },
    },
  })
    .png()
    .toBuffer();
}

describe("imagePatchCount", () => {
  it("counts 32px patches, rounding each axis up", () => {
    assert.equal(imagePatchCount({ width: 32, height: 32 }), 1);
    assert.equal(imagePatchCount({ width: 33, height: 32 }), 2);
    assert.equal(imagePatchCount({ width: 1, height: 1 }), 1);
    assert.equal(imagePatchCount(OVERSIZED), 194 * 175);
  });
});

describe("exceedsModelImageLimits", () => {
  it("passes an image under both ceilings", () => {
    // 157 x 157 = 24,649 patches: large, but a provider takes it.
    assert.equal(exceedsModelImageLimits({ width: 5000, height: 5000 }), false);
  });

  it("flags the patch ceiling", () => {
    assert.ok(imagePatchCount(OVERSIZED) > MAX_IMAGE_PATCHES);
    assert.equal(exceedsModelImageLimits(OVERSIZED), true);
  });

  it("flags a side over the pixel ceiling even when the patch count is small", () => {
    const skinny = { width: MAX_IMAGE_SIDE_PX + 1, height: 100 };
    assert.ok(imagePatchCount(skinny) < MAX_IMAGE_PATCHES);
    assert.equal(exceedsModelImageLimits(skinny), true);
  });

  it("takes custom limits", () => {
    assert.equal(
      exceedsModelImageLimits({ width: 300, height: 200 }, { maxPatches: 50, maxSidePx: 400 }),
      true,
    );
    assert.equal(
      exceedsModelImageLimits({ width: 100, height: 100 }, { maxPatches: 50, maxSidePx: 400 }),
      false,
    );
  });
});

describe("fitWithin", () => {
  it("never upscales", () => {
    assert.deepEqual(fitWithin({ width: 300, height: 200 }, 4096), { width: 300, height: 200 });
  });

  it("caps the long side and keeps the aspect ratio", () => {
    assert.deepEqual(fitWithin(OVERSIZED, 4096), { width: 4096, height: 3700 });
    assert.deepEqual(fitWithin({ width: 1000, height: 9000 }, 4096), { width: 455, height: 4096 });
  });

  it("puts every aspect ratio at the cap under the patch ceiling", () => {
    for (const [w, h] of [
      [4096, 4096],
      [4096, 1],
      [4096, 3700],
    ] as const) {
      assert.ok(imagePatchCount({ width: w, height: h }) <= 128 * 128);
    }
  });
});

describe("isFittableImageMime", () => {
  it("accepts the raster formats a model takes", () => {
    for (const mime of ["image/jpeg", "image/png", "image/webp", "image/gif", "image/jpg"]) {
      assert.equal(isFittableImageMime(mime), true, mime);
    }
    assert.equal(isFittableImageMime("IMAGE/PNG; charset=binary"), true);
  });

  it("rejects what neither the codec nor a provider handles", () => {
    for (const mime of ["image/heic", "image/heif", "image/svg+xml", "application/pdf", "", null, undefined]) {
      assert.equal(isFittableImageMime(mime), false, String(mime));
    }
  });
});

describe("probeImageDimensions", () => {
  it("reads a whole small image", async () => {
    const png = await makePng(300, 200);
    assert.deepEqual(await probeImageDimensions(png), { width: 300, height: 200 });
  });

  it("reads dimensions from a truncated head of a large JPEG", async () => {
    const jpeg = await makeJpeg(OVERSIZED.width, OVERSIZED.height);
    assert.ok(jpeg.byteLength > 64 * 1024, "fixture should be larger than the probe head");
    const head = jpeg.subarray(0, 64 * 1024);
    assert.deepEqual(await probeImageDimensions(head), OVERSIZED);
  });

  it("reads dimensions from a truncated head of a PNG", async () => {
    const png = await makePng(2500, 1400);
    assert.deepEqual(await probeImageDimensions(png.subarray(0, 4096)), {
      width: 2500,
      height: 1400,
    });
  });

  it("returns null for bytes that are not an image", async () => {
    assert.equal(await probeImageDimensions(new TextEncoder().encode("not an image")), null);
    assert.equal(await probeImageDimensions(new Uint8Array(0)), null);
  });
});

describe("renderModelRendition", () => {
  it("brings an oversized photo under the ceilings as a JPEG", async () => {
    const jpeg = await makeJpeg(OVERSIZED.width, OVERSIZED.height);
    const rendered = await renderModelRendition(jpeg);
    assert.deepEqual(
      { width: rendered.width, height: rendered.height },
      fitWithin(OVERSIZED, MODEL_RENDITION_MAX_DIMENSION),
    );
    assert.equal(exceedsModelImageLimits(rendered), false);
    assert.equal(rendered.format, "jpeg");
    assert.equal(rendered.contentType, "image/jpeg");
    // JPEG magic.
    assert.equal(rendered.bytes[0], 0xff);
    assert.equal(rendered.bytes[1], 0xd8);
    assert.ok(rendered.bytes.byteLength < jpeg.byteLength);
    assert.deepEqual(await probeImageDimensions(rendered.bytes), {
      width: rendered.width,
      height: rendered.height,
    });
  });

  it("honours a custom cap and never upscales", async () => {
    const png = await makePng(300, 200);
    const capped = await renderModelRendition(png, { maxDimension: 128 });
    assert.deepEqual({ width: capped.width, height: capped.height }, { width: 128, height: 85 });
    const untouched = await renderModelRendition(png, { maxDimension: 4096 });
    assert.deepEqual({ width: untouched.width, height: untouched.height }, { width: 300, height: 200 });
  });

  it("keeps the original's format, transparency included", async () => {
    const png = await makePng(300, 200, true);
    const rendered = await renderModelRendition(png, { maxDimension: 128 });
    assert.equal(rendered.format, "png");
    assert.equal(rendered.contentType, "image/png");
    const meta = await sharp(rendered.bytes).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.channels, 4, "alpha survives: a PNG stays a PNG");

    const webp = await sharp(await makePng(300, 200)).webp().toBuffer();
    assert.equal((await renderModelRendition(webp, { maxDimension: 128 })).format, "webp");
    const gif = await sharp(await makePng(300, 200)).gif().toBuffer();
    assert.equal((await renderModelRendition(gif, { maxDimension: 128 })).format, "gif");
  });
});
