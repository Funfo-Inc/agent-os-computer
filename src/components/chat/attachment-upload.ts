"use client";

type InitResponse = {
  object: { id: string };
  uploadUrl: string;
  attachment: {
    mimeType: string;
  };
};

type FinalizeResponse = {
  attachment: {
    driveObjectId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number | null;
    downloadUrl: string;
  };
};

export type AttachmentUploadOptions = {
  context?: "chat" | "feed" | "page";
  signal?: AbortSignal;
  /** Byte progress; 1 is reported only after the object has been finalized. */
  onProgress?: (progress: number) => void;
};

/**
 * The init → browser PUT → finalize lane, shared by every composer that
 * uploads to the attachment endpoint. `context: "feed"` files the object
 * under the dedicated `Feed uploads` Drive folder instead of `Chat uploads`
 * (the feed composer serializes the result into a `<file:…>` body token —
 * `@/lib/discussion/file-tokens` — rather than a CopilotKit attachment).
 * `context: "page"` is a video added from a Project Page's editor, filed
 * under `Page uploads` and embedded by its Drive id.
 */
export async function uploadAttachmentDirect(
  apiFetch: typeof fetch,
  file: File,
  options?: AttachmentUploadOptions,
): Promise<FinalizeResponse["attachment"]> {
  options?.signal?.throwIfAborted();
  // iPhone/Mac photos are HEIC, which OpenAI/Anthropic/Codex vision can't read.
  // Transcode to JPEG in the browser before upload so the agent sees the image
  // regardless of its model. (A server-side guard degrades any HEIC that slips
  // through to a text reference, so this is best-effort — a failure here never
  // blocks the upload.)
  const upload = await maybeConvertHeic(file);
  options?.signal?.throwIfAborted();

  const initRes = await apiFetch("/api/chat/attachments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal: options?.signal,
    body: JSON.stringify({
      filename: upload.name,
      mimeType: upload.type || "application/octet-stream",
      sizeBytes: upload.size,
      ...(options?.context && options.context !== "chat"
        ? { context: options.context }
        : {}),
    }),
  });
  if (!initRes.ok) throw new Error(await readUploadError(initRes));
  const init = (await initRes.json()) as InitResponse;

  await putFileToR2(upload, init.uploadUrl, init.attachment.mimeType, options);
  options?.signal?.throwIfAborted();

  const finalizeRes = await apiFetch("/api/chat/attachments/finalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal: options?.signal,
    body: JSON.stringify({ objectId: init.object.id }),
  });
  if (!finalizeRes.ok) throw new Error(await readUploadError(finalizeRes));

  const body = (await finalizeRes.json()) as FinalizeResponse;
  options?.signal?.throwIfAborted();
  options?.onProgress?.(1);
  return body.attachment;
}

/**
 * Convert a HEIC/HEIF file to JPEG in the browser, returning a new `File`. Any
 * other input (or a conversion failure) is returned unchanged so the upload
 * proceeds — the server-side guard handles a HEIC that reaches it. The libheif
 * wasm is dynamically imported only when a HEIC is actually detected, so it
 * never weighs on the bundle for normal uploads.
 */
async function maybeConvertHeic(file: File): Promise<File> {
  const name = file.name.toLowerCase();
  const looksHeic =
    /^image\/hei[cf]/.test(file.type) ||
    name.endsWith(".heic") ||
    name.endsWith(".heif");
  if (!looksHeic) return file;
  try {
    const { heicTo, isHeic } = await import("heic-to/next");
    // `looksHeic` is a cheap pre-filter; confirm by content before transcoding
    // so a mislabeled file isn't needlessly re-encoded.
    if (!(await isHeic(file))) return file;
    const converted = await heicTo({
      blob: file,
      type: "image/jpeg",
      quality: 0.9,
    });
    const jpgName = `${file.name.replace(/\.(heic|heif)$/i, "")}.jpg`;
    return new File([converted], jpgName, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch (err) {
    console.error(
      "[chat] HEIC→JPEG conversion failed; uploading original",
      err,
    );
    return file;
  }
}

async function putFileToR2(
  file: File,
  uploadUrl: string,
  mimeType: string,
  options?: AttachmentUploadOptions,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    options?.signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => options?.signal?.removeEventListener("abort", abort);
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", mimeType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0)
        options?.onProgress?.(Math.min(0.99, event.loaded / event.total));
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`R2 PUT failed: ${xhr.status}`));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error("R2 PUT network error"));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    options?.signal?.addEventListener("abort", abort, { once: true });
    xhr.send(file);
  });
}

async function readUploadError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) return body.error;
  } catch {
    // Non-JSON error — keep the status-code fallback.
  }
  return `upload failed (${res.status})`;
}
