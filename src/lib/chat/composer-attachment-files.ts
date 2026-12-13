import { CHAT_ATTACHMENT_ACCEPT } from "./attachment-limits";

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  html: "text/html",
  htm: "text/html",
  json: "application/json",
  xml: "application/xml",
  zip: "application/zip",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  weba: "audio/webm",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

export type ComposerFileRejection = "unsupported" | "empty" | "too_large";

/** Why the composer turns a file away, or null when it takes it. */
export function composerFileRejection(
  file: Pick<File, "name" | "type" | "size">,
  maxBytes: number,
): ComposerFileRejection | null {
  if (!acceptsComposerFile(file)) return "unsupported";
  if (file.size === 0) return "empty";
  if (file.size > maxBytes) return "too_large";
  return null;
}

export function composerFileMimeType(
  file: Pick<File, "name" | "type">,
): string {
  const mime = file.type.toLowerCase();
  if (mime && mime !== "application/octet-stream") return mime;
  return (
    MIME_BY_EXTENSION[file.name.split(".").at(-1)?.toLowerCase() ?? ""] ?? mime
  );
}

export function acceptsComposerFile(
  file: Pick<File, "name" | "type">,
): boolean {
  const name = file.name.toLowerCase();
  const mime = composerFileMimeType(file);
  return CHAT_ATTACHMENT_ACCEPT.split(",").some((type) =>
    type.startsWith(".")
      ? name.endsWith(type)
      : type.endsWith("/*")
        ? mime.startsWith(type.slice(0, -1))
        : mime === type,
  );
}
