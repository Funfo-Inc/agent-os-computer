/**
 * Model-safe image sizing.
 *
 * Vision providers put hard ceilings on an input image and REJECT anything
 * above them rather than downscale it:
 *
 *   - OpenAI tokenizes an image in 32px patches and refuses any image over
 *     30,000 patches (`ceil(w/32) * ceil(h/32)`) with "The image you provided
 *     requires N patches after processing, exceeding the limit of 30000."
 *     Its own resizing rules run first, but on the gpt-5.6 series `original`
 *     detail has no patch budget, so a large scan or a whiteboard export
 *     reaches the check untouched. A 600-dpi A4 scan is already over it.
 *   - Anthropic refuses any image over 8000px on a side.
 *
 * Because an attachment URL is replayed to the provider on EVERY later turn
 * of the thread (the provider re-downloads it each time), one such image
 * fails not just its own turn but every turn after it, until the message
 * ages out of the history window — which it can't, since every turn fails.
 * Seen live 2026-09-10: four consecutive failed runs in one thread over an
 * image uploaded four weeks earlier.
 *
 * This module decides when an image is over those limits and renders a
 * rendition the model can take: the long side capped at
 * `MODEL_RENDITION_MAX_DIMENSION`, which keeps any aspect ratio under 16,384
 * patches with room to spare, at a size where a scanned page is still
 * legible. The ORIGINAL bytes are never touched — only what the provider
 * downloads changes (model-rendition.ts).
 */
import sharp from "sharp";

/** Side of one vision patch, in pixels (OpenAI's tokenizer). */
export const IMAGE_PATCH_SIZE_PX = 32;

/** OpenAI's rejection limit, in patches per image. */
export const MAX_IMAGE_PATCHES = 30_000;

/** Anthropic's rejection limit, in pixels on either side. */
export const MAX_IMAGE_SIDE_PX = 8_000;

/**
 * Long side of a rendition. 4096 on the long side is at most 128 patches on
 * that axis, so any aspect ratio lands at or under 16,384 patches — a
 * comfortable margin under the 30,000 ceiling, and a resolution at which a
 * receipt photo or a scanned page keeps its small print readable.
 */
export const MODEL_RENDITION_MAX_DIMENSION = 4096;

const MODEL_RENDITION_JPEG_QUALITY = 85;

export type ImageDimensions = { width: number; height: number };

export type ModelImageLimits = {
  /** Reject above this many `IMAGE_PATCH_SIZE_PX` patches. */
  maxPatches: number;
  /** Reject above this many pixels on the longer side. */
  maxSidePx: number;
};

export const DEFAULT_MODEL_IMAGE_LIMITS: ModelImageLimits = {
  maxPatches: MAX_IMAGE_PATCHES,
  maxSidePx: MAX_IMAGE_SIDE_PX,
};

/** How many 32px patches an image of these dimensions costs. */
export function imagePatchCount(dims: ImageDimensions): number {
  return (
    Math.ceil(dims.width / IMAGE_PATCH_SIZE_PX) *
    Math.ceil(dims.height / IMAGE_PATCH_SIZE_PX)
  );
}

/** True when a provider would refuse an image of these dimensions outright. */
export function exceedsModelImageLimits(
  dims: ImageDimensions,
  limits: ModelImageLimits = DEFAULT_MODEL_IMAGE_LIMITS,
): boolean {
  return (
    imagePatchCount(dims) > limits.maxPatches ||
    Math.max(dims.width, dims.height) > limits.maxSidePx
  );
}

/**
 * Dimensions after fitting inside a `maxDimension` square, aspect ratio
 * preserved, never upscaled. Rounded the way sharp rounds, so callers can
 * predict the rendition's size before rendering it.
 */
export function fitWithin(dims: ImageDimensions, maxDimension: number): ImageDimensions {
  const longest = Math.max(dims.width, dims.height);
  if (longest <= maxDimension) return { width: dims.width, height: dims.height };
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(dims.width * scale)),
    height: Math.max(1, Math.round(dims.height * scale)),
  };
}

/**
 * Raster formats a rendition can be made from, which is also the set a vision
 * model would take in the first place. HEIC is deliberately absent: the
 * prebuilt image codec can't decode it, and no provider we call accepts it
 * inline either (chat/attachments.ts already routes HEIC to a tool reference).
 */
const FITTABLE_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function isFittableImageMime(mime: string | null | undefined): boolean {
  if (!mime) return false;
  const bare = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  return FITTABLE_IMAGE_MIME_TYPES.has(bare === "image/jpg" ? "image/jpeg" : bare);
}

/**
 * Pixel dimensions from the image header. Works on a truncated prefix of the
 * file for every format above — only the header is read — so callers can
 * probe with a range read instead of downloading the whole object. Null when
 * the bytes don't decode as an image (or the prefix was cut before the header
 * ended); the caller then decides whether to retry with the full bytes.
 *
 * Orientation is ignored on purpose: the patch count is a product, so an
 * EXIF rotation doesn't change it, and `renderModelRendition` applies the
 * rotation itself before resizing.
 */
export async function probeImageDimensions(
  bytes: Uint8Array,
): Promise<ImageDimensions | null> {
  try {
    const meta = await sharp(bytes).metadata();
    if (!meta.width || !meta.height) return null;
    return { width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

export type RenditionFormat = "jpeg" | "png" | "webp" | "gif";

const RENDITION_FORMATS: Record<RenditionFormat, { contentType: string; extension: string }> = {
  jpeg: { contentType: "image/jpeg", extension: "jpg" },
  png: { contentType: "image/png", extension: "png" },
  webp: { contentType: "image/webp", extension: "webp" },
  gif: { contentType: "image/gif", extension: "gif" },
};

export function renditionContentType(format: RenditionFormat): string {
  return RENDITION_FORMATS[format].contentType;
}

export function renditionExtension(format: RenditionFormat): string {
  return RENDITION_FORMATS[format].extension;
}

export type RenderedRendition = {
  bytes: Buffer;
  width: number;
  height: number;
  format: RenditionFormat;
  contentType: string;
};

/**
 * Re-encode `bytes` at the same format, with the long side at most
 * `maxDimension`.
 *
 * Same format on purpose: the media type of the image part is already
 * stamped in the stored message next to the URL, and a provider that is
 * told `image/png` should be handed PNG bytes. The formats that reach here
 * all shrink well enough — a photo is a JPEG, a screenshot or whiteboard
 * export is a PNG of mostly flat colour. EXIF orientation is baked in (the
 * rendition carries no EXIF), an animated GIF contributes its first frame,
 * and nothing is ever upscaled.
 */
export async function renderModelRendition(
  bytes: Uint8Array,
  options: { maxDimension?: number } = {},
): Promise<RenderedRendition> {
  const maxDimension = options.maxDimension ?? MODEL_RENDITION_MAX_DIMENSION;
  const image = sharp(bytes);
  const format = toRenditionFormat((await image.metadata()).format);
  let pipeline = image.rotate().resize({
    width: maxDimension,
    height: maxDimension,
    fit: "inside",
    withoutEnlargement: true,
  });
  switch (format) {
    case "jpeg":
      pipeline = pipeline
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: MODEL_RENDITION_JPEG_QUALITY, mozjpeg: true });
      break;
    case "png":
      pipeline = pipeline.png({ compressionLevel: 9 });
      break;
    case "webp":
      pipeline = pipeline.webp({ quality: MODEL_RENDITION_JPEG_QUALITY });
      break;
    case "gif":
      pipeline = pipeline.gif();
      break;
  }
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  return {
    bytes: data,
    width: info.width,
    height: info.height,
    format,
    contentType: renditionContentType(format),
  };
}

/**
 * The format the decoder reported, as a format we write. Anything else —
 * which `isFittableImageMime` should have kept out, but a mislabelled
 * upload can still reach here — becomes a JPEG, the one every provider takes.
 */
function toRenditionFormat(format: string | undefined): RenditionFormat {
  switch (format) {
    case "jpeg":
    case "png":
    case "webp":
    case "gif":
      return format;
    default:
      return "jpeg";
  }
}
