import "server-only";

import { AwsClient } from "aws4fetch";

import { serverEnv } from "@/env";

import { parseListObjectsV2, type R2ListPage } from "./list-objects-xml";

/**
 * Cloudflare R2 client.
 *
 * R2 is S3-compatible; we sign with SigV4 via aws4fetch (~5 KB, Edge-safe)
 * targeting `https://<account>.r2.cloudflarestorage.com/<bucket>`.
 *
 * Surface:
 *   - presignPut(key, opts)    — for browser-direct uploads (§11.2)
 *   - presignGet(key, opts)    — for browser/agent computer reads (§11.3)
 *   - headObject(key)          — for /finalize confirms post-upload (§8.3)
 *   - getObject / putObject / deleteObject
 *   - copyObject(src, dst, { ifMatchEtag }) — server-side copy, optionally
 *     conditional on the source's etag (workspace-file relay commit)
 *   - listObjects({ prefix })  — one page of ListObjectsV2 (relay sweep)
 *
 * Multipart and lifecycle management are still out of scope; lifecycle rules
 * are bucket-admin operations the app's object-scoped token cannot perform.
 */

const R2_REGION = "auto";
const R2_SERVICE = "s3";

let cached: { client: AwsClient; endpoint: string; bucket: string } | null = null;

function r2() {
  if (cached) return cached;
  const env = serverEnv();
  // The local edition keeps files in a store on the same machine. It speaks the
  // same S3 protocol at a different address and region, so only those change.
  const endpointOverride = process.env.STORAGE_S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const region = process.env.STORAGE_S3_REGION?.trim() || R2_REGION;
  cached = {
    client: new AwsClient({
      accessKeyId: env.r2AccessKeyId,
      secretAccessKey: env.r2SecretAccessKey,
      service: R2_SERVICE,
      region,
    }),
    endpoint: endpointOverride || `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
    bucket: env.r2Bucket,
  };
  return cached;
}

function objectUrl(key: string): string {
  const { endpoint, bucket } = r2();
  // A key becomes a URL path, and a URL collapses `.` and `..` segments before
  // it is signed, so `a/../b` would sign `b`. No key this app builds has one;
  // a key that does was assembled from something it should not have been.
  const segments = key.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new Error("r2: refusing a storage key with a dot segment");
  }
  // R2 path-style; key segments are URL-encoded but `/` is preserved.
  const safeKey = segments
    .map((s) => encodeURIComponent(s))
    .join("/");
  return `${endpoint}/${bucket}/${safeKey}`;
}

export type PresignOptions = {
  /** Lifetime in seconds. Default 5 minutes for PUT, 1 hour for GET. */
  expiresIn?: number;
  /** Force a Content-Type the client must use on PUT. */
  contentType?: string;
  /** Require a signed If-None-Match: * so a transfer cannot be overwritten. */
  createOnly?: boolean;
  /**
   * Sign the exact `Content-Length` a PUT must send, so the uploader cannot
   * store more than it declared (free shares from the Mac: the account's
   * allowance is checked against the declared size).
   */
  contentLength?: number;
  /** Force a download filename on GET (`Content-Disposition: attachment`). */
  downloadFilename?: string;
  /**
   * Force `Content-Disposition: inline; filename="..."` for GET presigned
   * URLs. Used by attachment preview iframes so browsers render the file
   * (PDF/image/text) instead of triggering a download. Mutually exclusive
   * with `downloadFilename`.
   */
  inlineFilename?: string;
  /**
   * A complete `Content-Disposition` value for GET presigned URLs (S3
   * `response-content-disposition`), for callers that build the RFC 6266
   * form themselves (ASCII fallback + `filename*=UTF-8''…`). Takes precedence
   * over `downloadFilename` / `inlineFilename`.
   */
  contentDisposition?: string;
  /**
   * Override the response Content-Type returned by R2 (S3
   * `response-content-type`). Useful when the bucket has a generic
   * content-type but the caller knows the right MIME (e.g. forcing
   * `application/pdf` so the browser sniffs to render inline).
   */
  responseContentType?: string;
};

export async function presignPut(
  key: string,
  opts: PresignOptions = {},
): Promise<string> {
  const expiresIn = opts.expiresIn ?? 300;
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const headers = new Headers();
  if (opts.contentType) headers.set("Content-Type", opts.contentType);
  if (opts.createOnly) headers.set("If-None-Match", "*");
  if (opts.contentLength !== undefined) {
    if (!Number.isSafeInteger(opts.contentLength) || opts.contentLength < 0) {
      throw new Error("r2: content length must be a non-negative integer");
    }
    headers.set("Content-Length", String(opts.contentLength));
  }
  const signed = await r2().client.sign(
    new Request(url.toString(), { method: "PUT", headers }),
    { aws: { signQuery: true, allHeaders: opts.createOnly || opts.contentLength !== undefined } },
  );
  return signed.url;
}

export async function presignGet(
  key: string,
  opts: PresignOptions = {},
): Promise<string> {
  const expiresIn = opts.expiresIn ?? 3600;
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  if (opts.contentDisposition) {
    url.searchParams.set("response-content-disposition", opts.contentDisposition);
  } else if (opts.downloadFilename) {
    url.searchParams.set(
      "response-content-disposition",
      `attachment; filename="${opts.downloadFilename.replace(/"/g, "")}"`,
    );
  } else if (opts.inlineFilename) {
    url.searchParams.set(
      "response-content-disposition",
      `inline; filename="${opts.inlineFilename.replace(/"/g, "")}"`,
    );
  }
  if (opts.responseContentType) {
    url.searchParams.set("response-content-type", opts.responseContentType);
  }
  const signed = await r2().client.sign(
    new Request(url.toString(), { method: "GET" }),
    { aws: { signQuery: true } },
  );
  return signed.url;
}

/**
 * Stream an object's bytes from R2. Returns the raw `fetch` Response so callers
 * can consume `res.body` as a web `ReadableStream` without buffering the whole
 * object — used by the bulk zip-download route to pipe each file into the
 * archive. Throws on any non-2xx (including 404) so a missing key surfaces.
 */
export async function getObject(key: string): Promise<Response> {
  const res = await readObjectResponse(key, "GET", null);
  if (!res.ok) {
    throw new Error(`R2 GET ${key} failed: ${res.status}`);
  }
  return res;
}

/** Preserve storage's status and byte-range headers when proxying a media response. */
export async function readObjectResponse(key: string, method: "HEAD" | "GET", range: string | null): Promise<Response> {
  const headers = new Headers();
  if (range) headers.set("Range", range);
  const signed = await r2().client.sign(new Request(objectUrl(key), { method, headers }));
  return fetch(signed, { cache: "no-store", redirect: "error" });
}

/**
 * Like `getObject`, but a missing key is `null` rather than a throw, and an
 * optional byte range asks R2 for just that slice (`Range: bytes=start-end`,
 * inclusive; R2 answers 206 with only those bytes). Used where a key may
 * legitimately not exist yet (a cached rendition) or where only the head of
 * a large object is needed (an image header).
 */
export async function getObjectIfExists(
  key: string,
  opts: { range?: { start: number; end: number } } = {},
): Promise<Response | null> {
  const headers = new Headers();
  if (opts.range) {
    headers.set("Range", `bytes=${opts.range.start}-${opts.range.end}`);
  }
  const signed = await r2().client.sign(
    new Request(objectUrl(key), { method: "GET", headers }),
  );
  const res = await fetch(signed);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`R2 GET ${key} failed: ${res.status}`);
  }
  return res;
}

export type R2HeadResult = {
  exists: boolean;
  contentLength: number | null;
  contentType: string | null;
  etag: string | null;
  lastModified: Date | null;
};

export async function headObject(key: string): Promise<R2HeadResult> {
  const signed = await r2().client.sign(
    new Request(objectUrl(key), { method: "HEAD" }),
  );
  const res = await fetch(signed);
  if (res.status === 404) {
    return { exists: false, contentLength: null, contentType: null, etag: null, lastModified: null };
  }
  if (!res.ok) {
    throw new Error(`R2 HEAD ${key} failed: ${res.status}`);
  }
  return {
    exists: true,
    contentLength: res.headers.has("content-length") ? Number(res.headers.get("content-length")) : null,
    contentType: res.headers.get("content-type"),
    etag: res.headers.get("etag")?.replace(/"/g, "") ?? null,
    lastModified: parseHttpDate(res.headers.get("last-modified")),
  };
}

function parseHttpDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export async function putObject(
  key: string,
  body: BodyInit,
  opts: { contentType?: string } = {},
): Promise<{ etag: string | null }> {
  const headers = new Headers();
  if (opts.contentType) headers.set("Content-Type", opts.contentType);
  const contentLength = bodyContentLength(body);
  if (contentLength !== null) {
    headers.set("Content-Length", String(contentLength));
  }
  const signed = await r2().client.sign(
    new Request(objectUrl(key), { method: "PUT", headers, body }),
  );
  const res = await fetch(signed);
  if (!res.ok) {
    throw new Error(`R2 PUT ${key} failed: ${res.status}`);
  }
  return { etag: res.headers.get("etag")?.replace(/"/g, "") ?? null };
}

function bodyContentLength(body: BodyInit): number | null {
  if (typeof body === "string") return new TextEncoder().encode(body).byteLength;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof Blob) return body.size;
  if (body instanceof URLSearchParams) {
    return new TextEncoder().encode(body.toString()).byteLength;
  }
  return null;
}

/**
 * Permanently delete an object. R2 (like S3) returns 204 on success and on
 * delete-of-missing-key, so this is idempotent.
 */
export async function deleteObject(key: string): Promise<void> {
  const signed = await r2().client.sign(
    new Request(objectUrl(key), { method: "DELETE" }),
  );
  const res = await fetch(signed);
  if (!res.ok && res.status !== 404) {
    throw new Error(`R2 DELETE ${key} failed: ${res.status}`);
  }
}

/** Thrown by `copyObject` when `ifMatchEtag` no longer matches the source. */
export class R2PreconditionFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "R2PreconditionFailedError";
  }
}

/**
 * Server-side copy (S3 `CopyObject`): the bytes never leave R2. With
 * `ifMatchEtag` the copy only happens if the source's current etag matches
 * (`x-amz-copy-source-if-match`; R2 answers 412 otherwise) — which for a
 * single-part upload pins the source to a specific MD5. Metadata, including
 * Content-Type, is carried over from the source.
 */
export async function copyObject(
  sourceKey: string,
  destKey: string,
  opts: { ifMatchEtag?: string } = {},
): Promise<{ etag: string | null }> {
  const { bucket } = r2();
  const headers = new Headers();
  headers.set(
    "x-amz-copy-source",
    `/${bucket}/${sourceKey.split("/").map((s) => encodeURIComponent(s)).join("/")}`,
  );
  if (opts.ifMatchEtag) {
    headers.set("x-amz-copy-source-if-match", `"${opts.ifMatchEtag.replace(/"/g, "")}"`);
  }
  const signed = await r2().client.sign(
    new Request(objectUrl(destKey), { method: "PUT", headers }),
  );
  const res = await fetch(signed);
  if (res.status === 412) {
    throw new R2PreconditionFailedError(
      `R2 COPY ${sourceKey} -> ${destKey}: source etag did not match`,
    );
  }
  if (!res.ok) {
    throw new Error(`R2 COPY ${sourceKey} -> ${destKey} failed: ${res.status}`);
  }
  // S3 reports a failed copy inside a 200 body, so the etag is parsed from the
  // XML rather than a header.
  const body = await res.text();
  const etag = body.match(/<ETag>([^<]*)<\/ETag>/)?.[1] ?? null;
  return { etag: etag ? etag.replace(/&quot;|"/g, "") : null };
}

/**
 * One page of `ListObjectsV2` under `prefix`. Pass the returned
 * `nextContinuationToken` back in to page; R2 caps a page at 1000 keys.
 */
export async function listObjects(opts: {
  prefix: string;
  continuationToken?: string | null;
  maxKeys?: number;
}): Promise<R2ListPage> {
  const { endpoint, bucket } = r2();
  const url = new URL(`${endpoint}/${bucket}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", opts.prefix);
  if (opts.maxKeys) url.searchParams.set("max-keys", String(opts.maxKeys));
  if (opts.continuationToken) {
    url.searchParams.set("continuation-token", opts.continuationToken);
  }
  const signed = await r2().client.sign(new Request(url.toString(), { method: "GET" }));
  const res = await fetch(signed);
  if (!res.ok) {
    throw new Error(`R2 LIST ${opts.prefix} failed: ${res.status}`);
  }
  return parseListObjectsV2(await res.text());
}
