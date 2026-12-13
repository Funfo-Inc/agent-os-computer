import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MAX_IMAGE_PATCHES, imagePatchTokens, readImageDimensions } from "./image-dimensions.js";
import { jpegHeader, pngHeader } from "./test-fixtures/image-headers.js";

describe("readImageDimensions", () => {
  it("reads a JPEG frame that sits behind an EXIF block", () => {
    assert.deepEqual(readImageDimensions(jpegHeader(5712, 4284, 40_000)), {
      width: 5712,
      height: 4284,
    });
  });

  it("reads a PNG", () => {
    assert.deepEqual(readImageDimensions(pngHeader(1280, 800)), { width: 1280, height: 800 });
  });

  it("reads a GIF", () => {
    const gif = Buffer.alloc(13);
    gif.write("GIF89a", 0, "ascii");
    gif.writeUInt16LE(320, 6);
    gif.writeUInt16LE(200, 8);
    assert.deepEqual(readImageDimensions(gif), { width: 320, height: 200 });
  });

  it("reads an extended WebP", () => {
    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0, "ascii");
    webp.write("WEBP", 8, "ascii");
    webp.write("VP8X", 12, "ascii");
    webp.writeUIntLE(1080 - 1, 24, 3);
    webp.writeUIntLE(1440 - 1, 27, 3);
    assert.deepEqual(readImageDimensions(webp), { width: 1080, height: 1440 });
  });

  it("returns null for a JPEG cut off before its frame, and for other bytes", () => {
    assert.equal(readImageDimensions(jpegHeader(5712, 4284, 40_000).subarray(0, 1_000)), null);
    assert.equal(readImageDimensions(Buffer.from("%PDF-1.7 not an image")), null);
    assert.equal(readImageDimensions(Buffer.alloc(0)), null);
  });
});

describe("imagePatchTokens", () => {
  it("counts 32px patches, rounding each side up", () => {
    // The photo behind the 2026-11-12 incident, and what the other stores send.
    assert.equal(imagePatchTokens({ width: 5712, height: 4284 }), 179 * 134);
    assert.equal(imagePatchTokens({ width: 1080, height: 1440 }), 34 * 45);
    assert.equal(imagePatchTokens({ width: 1, height: 1 }), 1);
  });

  it("never exceeds the provider's rejection limit", () => {
    assert.equal(imagePatchTokens({ width: 12_000, height: 9_000 }), MAX_IMAGE_PATCHES);
  });
});
