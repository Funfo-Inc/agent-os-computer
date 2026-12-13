import "server-only";

/** Per-file PUT cap. R2's single-shot PUT supports up to 5 GiB; v1 keeps a
 * tighter limit until multipart uploads ship. */
export const DEFAULT_MAX_UPLOAD_BYTES = 1 * 1024 ** 3;
