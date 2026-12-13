/**
 * The bytes a vision model gets for a Drive image: the original when a
 * provider would take it, a downscaled rendition when it would not.
 *
 * Why this sits on the serving side rather than at upload: the URL a model
 * downloads is stamped into the message history and replayed on every later
 * turn, so a guard at upload time would protect new messages only. Deciding
 * at fetch time heals every thread already wedged on an oversized image the
 * moment this deploys — the stored URL doesn't change, what it serves does.
 *
 * Storage (R2, next to the original, never registered in Drive):
 *
 *   tenants/<tenantId>/drive-renditions/<objectId>/model.<ext>  the rendition
 *   tenants/<tenantId>/drive-renditions/<objectId>/model.json   the verdict
 *
 * The verdict caches what the probe learned — the original's dimensions,
 * its etag, and the rendition (if one was needed) — so the steady state per
 * fetch is one small R2 read, then the usual redirect. A verdict is trusted
 * only while its etag matches the row's, and only while the rendition was
 * made at the current `MODEL_RENDITION_MAX_DIMENSION`; the dimensions are
 * re-checked against the CURRENT limits on every hit, so tightening a limit
 * takes effect without invalidating anything by hand.
 *
 * Everything here is best-effort: any failure — R2, a codec, an image that
 * won't decode — logs and serves the original, which is exactly what was
 * served before this module existed. Serving must never break because
 * fitting could not happen.
 */
import { getObjectIfExists, putObject } from "@/lib/r2/client";

import {
  DEFAULT_MODEL_IMAGE_LIMITS,
  MODEL_RENDITION_MAX_DIMENSION,
  exceedsModelImageLimits,
  isFittableImageMime,
  probeImageDimensions,
  renderModelRendition,
  renditionExtension,
  type ImageDimensions,
  type ModelImageLimits,
  type RenditionFormat,
} from "./image-fit";

/**
 * How much of the original the probe reads. Every supported format keeps its
 * dimensions in the header, and for JPEG the header ends at the first SOF
 * marker, which sits after any EXIF/ICC blocks — 256KB clears even a large
 * embedded colour profile. A probe that comes up empty falls back to the
 * whole object, so this is a cost bound, not a correctness one.
 */
export const PROBE_HEAD_BYTES = 256 * 1024;

/**
 * The last byte the probe asks for: the head, or the whole file when the
 * file is shorter than the head.
 *
 * The range must end inside the file. R2 answers a range that runs past the
 * end with the bytes there are, but the local edition's file store never
 * answers one at all: the read sat until its connection was cut 30 seconds
 * later, nothing was remembered, and so every message sent in a Mac chat
 * holding a picture under 256KB started 30 seconds late (found 2026-12-04).
 * A size we do not know keeps the plain head.
 */
export function probeRangeEnd(sizeBytes: number | null): number {
  const head = sizeBytes !== null && sizeBytes > 0 ? Math.min(PROBE_HEAD_BYTES, sizeBytes) : PROBE_HEAD_BYTES;
  return head - 1;
}

/**
 * Originals above this are served as-is without probing: rendering means
 * holding the decoded pixels in memory, and an image this large is not one
 * a chat attachment ever turned out to be.
 */
export const MAX_RENDITION_SOURCE_BYTES = 64 * 1024 * 1024;

const VERDICT_VERSION = 1;

/** The columns of a `drive_objects` row this needs. */
export type ModelRenditionSource = {
  id: string;
  tenant_id: string;
  r2_key: string;
  mime_type: string | null;
  etag: string | null;
  size_bytes: number | null;
};

export type ModelRenditionVerdict = {
  v: typeof VERDICT_VERSION;
  /** The original's etag when this was written; a mismatch voids it. */
  etag: string | null;
  /** The original's pixel dimensions. */
  source: ImageDimensions;
  /** Null when the original fit the limits and nothing was rendered. */
  rendition: {
    key: string;
    contentType: string;
    width: number;
    height: number;
    bytes: number;
    /** The cap it was rendered at; a different current cap re-renders. */
    maxDimension: number;
  } | null;
  createdAt: string;
};

/** Object storage as this module uses it — injectable so tests need no R2. */
export type ModelRenditionStore = {
  /** Bytes `start..end` (inclusive) of `key`, or null when it doesn't exist. */
  getRange(key: string, start: number, end: number): Promise<Uint8Array | null>;
  /** All bytes of `key`, or null when it doesn't exist. */
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
};

export type ModelSourceResolution =
  | {
      /** The stored original's R2 key. */
      key: string;
      rendered: false;
    }
  | {
      /** The rendition's R2 key. */
      key: string;
      rendered: true;
      contentType: string;
    };

export function modelRenditionKeys(
  tenantId: string,
  objectId: string,
): { verdict: string; image: (format: RenditionFormat) => string } {
  const base = `tenants/${tenantId}/drive-renditions/${objectId}`;
  return {
    verdict: `${base}/model.json`,
    image: (format) => `${base}/model.${renditionExtension(format)}`,
  };
}

/**
 * The download filename for a rendition of `filename`: the original's stem
 * with the rendition's extension (which is the original's format, so this
 * usually only normalises `.jpeg`/`.JPG` to `.jpg`).
 */
export function modelRenditionFilename(filename: string, contentType: string): string {
  const stem = filename.replace(/\.[^./\\]+$/, "");
  const extension =
    Object.entries(RENDITION_EXTENSIONS).find(([type]) => type === contentType)?.[1] ??
    "jpg";
  return `${stem || "image"}.${extension}`;
}

const RENDITION_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const r2Store: ModelRenditionStore = {
  async getRange(key, start, end) {
    const res = await getObjectIfExists(key, { range: { start, end } });
    return res ? new Uint8Array(await res.arrayBuffer()) : null;
  },
  async get(key) {
    const res = await getObjectIfExists(key);
    return res ? new Uint8Array(await res.arrayBuffer()) : null;
  },
  async put(key, bytes, contentType) {
    // A fresh copy is a `Uint8Array<ArrayBuffer>`, which is what `BodyInit`
    // wants; the incoming view may sit on a shared or offset buffer.
    await putObject(key, new Uint8Array(bytes), { contentType });
  },
};

export type ResolveModelSourceOptions = {
  store?: ModelRenditionStore;
  limits?: ModelImageLimits;
  maxDimension?: number;
  now?: () => Date;
};

/**
 * Decide which R2 key the model variant of `object` should serve, rendering
 * and caching a rendition when the original is over a provider's limits.
 */
export async function resolveModelSource(
  object: ModelRenditionSource,
  options: ResolveModelSourceOptions = {},
): Promise<ModelSourceResolution> {
  const original: ModelSourceResolution = { key: object.r2_key, rendered: false };
  if (!isFittableImageMime(object.mime_type)) return original;
  if (object.size_bytes !== null && object.size_bytes > MAX_RENDITION_SOURCE_BYTES) {
    return original;
  }
  // An empty file has no header to read, and no range that ends inside it.
  if (object.size_bytes === 0) return original;

  const store = options.store ?? r2Store;
  const limits = options.limits ?? DEFAULT_MODEL_IMAGE_LIMITS;
  const maxDimension = options.maxDimension ?? MODEL_RENDITION_MAX_DIMENSION;
  const keys = modelRenditionKeys(object.tenant_id, object.id);

  try {
    const cached = parseVerdict(await store.get(keys.verdict));
    let source: ImageDimensions | null = null;
    if (cached && cached.etag === object.etag) {
      if (cached.rendition && cached.rendition.maxDimension === maxDimension) {
        return {
          key: cached.rendition.key,
          rendered: true,
          contentType: cached.rendition.contentType,
        };
      }
      if (!exceedsModelImageLimits(cached.source, limits)) return original;
      // The verdict predates a tighter limit or a different cap: the probe
      // is still good, only the rendering has to happen (again).
      source = cached.source;
    }

    let full: Uint8Array | null = null;
    if (!source) {
      const head = await store.getRange(object.r2_key, 0, probeRangeEnd(object.size_bytes));
      source = head ? await probeImageDimensions(head) : null;
      if (!source) {
        full = await store.get(object.r2_key);
        source = full ? await probeImageDimensions(full) : null;
      }
      // Not decodable as an image: nothing to fit, and nothing worth caching
      // — the provider's own error is the right one for a broken file.
      if (!source) return original;
    }

    const verdictBase = {
      v: VERDICT_VERSION,
      etag: object.etag,
      source,
      createdAt: (options.now ?? (() => new Date()))().toISOString(),
    } as const;

    if (!exceedsModelImageLimits(source, limits)) {
      await store.put(
        keys.verdict,
        encodeVerdict({ ...verdictBase, rendition: null }),
        "application/json",
      );
      return original;
    }

    full ??= await store.get(object.r2_key);
    if (!full) return original;
    const rendered = await renderModelRendition(full, { maxDimension });
    const imageKey = keys.image(rendered.format);
    await store.put(imageKey, rendered.bytes, rendered.contentType);
    await store.put(
      keys.verdict,
      encodeVerdict({
        ...verdictBase,
        rendition: {
          key: imageKey,
          contentType: rendered.contentType,
          width: rendered.width,
          height: rendered.height,
          bytes: rendered.bytes.byteLength,
          maxDimension,
        },
      }),
      "application/json",
    );
    console.info("[model-rendition] rendered", {
      objectId: object.id,
      source,
      rendition: {
        contentType: rendered.contentType,
        width: rendered.width,
        height: rendered.height,
        bytes: rendered.bytes.byteLength,
      },
    });
    return { key: imageKey, rendered: true, contentType: rendered.contentType };
  } catch (err) {
    console.warn("[model-rendition] serving the original instead", {
      objectId: object.id,
      message: err instanceof Error ? err.message : String(err),
    });
    return original;
  }
}

function encodeVerdict(verdict: ModelRenditionVerdict): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(verdict));
}

export function parseVerdict(bytes: Uint8Array | null): ModelRenditionVerdict | null {
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (record.v !== VERDICT_VERSION) return null;
    const source = record.source as Record<string, unknown> | undefined;
    if (
      !source ||
      typeof source.width !== "number" ||
      typeof source.height !== "number" ||
      source.width <= 0 ||
      source.height <= 0
    ) {
      return null;
    }
    const etag = typeof record.etag === "string" ? record.etag : null;
    const rendition = record.rendition as Record<string, unknown> | null | undefined;
    if (rendition !== null && rendition !== undefined) {
      if (
        typeof rendition.key !== "string" ||
        typeof rendition.contentType !== "string" ||
        typeof rendition.width !== "number" ||
        typeof rendition.height !== "number" ||
        typeof rendition.bytes !== "number" ||
        typeof rendition.maxDimension !== "number"
      ) {
        return null;
      }
    }
    return {
      v: VERDICT_VERSION,
      etag,
      source: { width: source.width, height: source.height },
      rendition: rendition
        ? {
            key: rendition.key as string,
            contentType: rendition.contentType as string,
            width: rendition.width as number,
            height: rendition.height as number,
            bytes: rendition.bytes as number,
            maxDimension: rendition.maxDimension as number,
          }
        : null,
      createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    };
  } catch {
    return null;
  }
}
