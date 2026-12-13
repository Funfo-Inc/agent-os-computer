// Shared helpers for the files agents send OUT through a channel. The chat
// SDK's pipeline posts them as `{markdown, files}`; each channel decides its
// own delivery lane (Lark: SDK media upload, LINE: public URL — see
// channels.ts / line-adapter.ts). This module owns the payload/mime handling
// both lanes need.

/**
 * Outgoing file as the chat SDK models it (`FileUpload`): binary payload plus a
 * filename, mime type optional. `data` is never a string in that type, and our
 * conversion refuses one anyway — see `outboundFileBuffer`.
 */
export type OutboundFile = {
  data: unknown;
  filename?: unknown;
  mimeType?: unknown;
};

/**
 * Materialize an outgoing file's payload as a Buffer, or null if it isn't
 * binary. Refusing non-binary data is load-bearing, not defensive tidiness: the
 * SDK's media uploader treats a STRING source as a URL to fetch or a local
 * filesystem path to read, so letting one through would turn agent-authored
 * content into a file-read primitive.
 */
export async function outboundFileBuffer(data: unknown): Promise<Buffer | null> {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof Blob) return Buffer.from(await data.arrayBuffer());
  return null;
}

/** Extension used to pick the delivery lane: mime subtype first, filename second. */
export function outboundFileExtension(file: OutboundFile): string {
  const mimeType = typeof file.mimeType === "string" ? file.mimeType : "";
  const subtype = mimeType.split("/")[1]?.split(";")[0]?.trim().toLowerCase();
  if (subtype) return subtype;
  const filename = typeof file.filename === "string" ? file.filename : "";
  return filename.split(".").pop()?.toLowerCase() ?? "";
}

const EXTENSION_MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  m4a: "audio/x-m4a",
  aac: "audio/aac",
};

const MIME_RE = /^[\w.+-]+\/[\w.+-]+$/;

/** Best content type for an outgoing file: declared mime first, filename extension second. */
export function outboundMimeType(file: OutboundFile): string {
  const declared = typeof file.mimeType === "string" ? file.mimeType.split(";")[0]!.trim() : "";
  if (MIME_RE.test(declared)) return declared.toLowerCase();
  const filename = typeof file.filename === "string" ? file.filename : "";
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MIME_TYPES[ext] ?? "application/octet-stream";
}
