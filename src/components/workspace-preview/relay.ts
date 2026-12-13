import type { RendererKind } from "./dispatch";

/**
 * Which renderers consume the file as bytes (rather than the text body the
 * metadata call already carries), and how each one loads them. Drives the
 * viewer's single-round-trip preview: for these kinds the metadata request
 * asks the server to relay the bytes to R2 in the same exec round trip
 * (`?relay=1`) and hands back a presigned URL plus a relay key.
 *
 *   - `src` renderers (`<iframe>`, `<img>`, `<video>`, `<audio>`) can point
 *     straight at the presigned R2 URL — no CORS involved.
 *   - `fetch` renderers (docx-preview, SheetJS, the office-pdf blob loader)
 *     need a same-origin URL, so they keep the API route and pass the relay
 *     key back; the route then serves the existing object with one HEAD
 *     instead of another exec round trip.
 */
const SRC_RENDERERS: ReadonlySet<RendererKind> = new Set(["pdf", "image", "video", "audio"]);
const FETCH_RENDERERS: ReadonlySet<RendererKind> = new Set(["docx", "sheet", "office-pdf"]);

export function rendererLoadsBytes(kind: RendererKind): boolean {
  return SRC_RENDERERS.has(kind) || FETCH_RENDERERS.has(kind);
}

export function rendererLoadsBySrc(kind: RendererKind): boolean {
  return SRC_RENDERERS.has(kind);
}

/** Append `relayKey` to an API URL so the byte route can skip the exec. */
export function withRelayKey(url: string, relayKey: string | null | undefined): string {
  if (!relayKey) return url;
  return `${url}${url.includes("?") ? "&" : "?"}relayKey=${encodeURIComponent(relayKey)}`;
}
