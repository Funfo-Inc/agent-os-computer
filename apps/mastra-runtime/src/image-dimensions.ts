// Pixel size of an image from its first bytes, and what that size costs a model.
//
// Why the runtime needs this: OpenAI tokenizes an image in 32px patches, and on
// the current GPT series `original` detail has no patch budget, so a picture
// costs about one token per patch up to the 30,000-patch rejection limit
// (src/lib/drive/image-fit.ts in the control plane documents the limit). A
// 5712x4284 phone photo is 23,986 patches. Core's token limiter counts every
// image as a flat 765 tokens, so a thread of such photos looked a third of its
// real size and was never trimmed (2026-11-12: a Lark group sent 966k input
// tokens the day before the model refused it; the limiter had estimated 400k).
// context-budget.ts uses these numbers to count pictures at what they cost.
//
// Header parsing only: every format here keeps its dimensions in the first few
// hundred kilobytes, so nothing is decoded and no image library is needed.

export type ImageDimensions = { width: number; height: number };

/** Side of one vision patch, in pixels (OpenAI's tokenizer). */
export const IMAGE_PATCH_SIZE_PX = 32;

/** OpenAI refuses an image above this many patches, so no image costs more. */
export const MAX_IMAGE_PATCHES = 30_000;

/** How many tokens an image of these dimensions costs a model that counts patches. */
export function imagePatchTokens(dims: ImageDimensions): number {
  const patches =
    Math.ceil(dims.width / IMAGE_PATCH_SIZE_PX) * Math.ceil(dims.height / IMAGE_PATCH_SIZE_PX);
  return Math.min(Math.max(patches, 1), MAX_IMAGE_PATCHES);
}

/**
 * Dimensions of a JPEG, PNG, GIF or WebP from its leading bytes, or null when
 * the bytes are another format, are cut off before the size, or are not an
 * image at all. Never throws.
 */
export function readImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dims = readPng(view) ?? readGif(view) ?? readWebp(view) ?? readJpeg(view);
    if (!dims) return null;
    return dims.width > 0 && dims.height > 0 ? dims : null;
  } catch {
    // A truncated header reads past the end of the view; that is "unknown".
    return null;
  }
}

function readPng(view: DataView): ImageDimensions | null {
  // 8-byte signature, then the IHDR chunk: length, "IHDR", width, height.
  if (view.byteLength < 24) return null;
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return null;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function readGif(view: DataView): ImageDimensions | null {
  if (view.byteLength < 10) return null;
  // "GIF8"
  if (view.getUint32(0) !== 0x47494638) return null;
  return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
}

function readWebp(view: DataView): ImageDimensions | null {
  if (view.byteLength < 30) return null;
  // "RIFF" …size… "WEBP"
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250) return null;
  const chunk = view.getUint32(12);
  if (chunk === 0x56503820) {
    // "VP8 " (lossy): 14-bit width and height after the 3-byte start code.
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  }
  if (chunk === 0x5650384c) {
    // "VP8L" (lossless): 14 bits of width-1, then 14 bits of height-1.
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 0x56503858) {
    // "VP8X" (extended): 24-bit width-1 and height-1.
    const width = view.getUint8(24) | (view.getUint8(25) << 8) | (view.getUint8(26) << 16);
    const height = view.getUint8(27) | (view.getUint8(28) << 8) | (view.getUint8(29) << 16);
    return { width: width + 1, height: height + 1 };
  }
  return null;
}

function readJpeg(view: DataView): ImageDimensions | null {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 9 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = view.getUint8(offset + 1);
    // Fill bytes and markers that carry no length.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    // A start-of-frame marker holds the size. C4, C8 and CC share the range
    // but are tables, not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}
