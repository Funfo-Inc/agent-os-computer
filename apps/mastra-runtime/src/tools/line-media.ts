import { uploadChannelMedia } from "../channel-media.js";
import { fitInlineImage } from "../inline-image-fit.js";
import type { AgentLineMessage } from "../line-messages.js";

/** LINE's caps: the image itself and the preview a message names. */
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const PREVIEW_MAX_BYTES = 1024 * 1024;

type WorkspaceReader = { readFile?: (path: string) => Promise<unknown> };

function imageMime(bytes: Buffer): "image/png" | "image/jpeg" | null {
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

async function readWorkspaceFile(context: unknown, path: string, toolId: string): Promise<Buffer> {
  const filesystem = (context as { workspace?: { filesystem?: WorkspaceReader } } | undefined)?.workspace
    ?.filesystem;
  if (!filesystem?.readFile) throw new Error(`${toolId} has no workspace files to read on this turn.`);
  let raw: unknown;
  try {
    raw = await filesystem.readFile(path);
  } catch (error) {
    throw new Error(`${toolId} could not read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  throw new Error(`${toolId} could not read ${path} as an image file.`);
}

/**
 * Images given by workspace `path` become ones LINE can fetch: uploaded to a
 * signed public link, with a smaller preview when the original is over 1 MB.
 * Everything else passes through untouched.
 */
export async function withUploadedImages(
  messages: readonly AgentLineMessage[],
  context: unknown,
  toolId: string,
): Promise<AgentLineMessage[]> {
  const out: AgentLineMessage[] = [];
  for (const message of messages) {
    if (message.type !== "image" || message.url || !message.path) {
      out.push(message);
      continue;
    }
    const bytes = await readWorkspaceFile(context, message.path, toolId);
    const mime = imageMime(bytes);
    if (!mime) throw new Error(`${toolId}: ${message.path} isn't a JPEG or PNG, the only images LINE shows.`);
    if (bytes.byteLength > IMAGE_MAX_BYTES) {
      throw new Error(`${toolId}: ${message.path} is ${bytes.byteLength} bytes and LINE takes at most 10 MB.`);
    }
    const upload = await uploadChannelMedia(bytes, mime, { publicUrl: true });
    if (!upload?.publicUrl) throw new Error(`${toolId} could not upload ${message.path} for LINE.`);
    let previewUrl = upload.publicUrl;
    if (bytes.byteLength > PREVIEW_MAX_BYTES) {
      const fitted = await fitInlineImage(bytes, mime, { maxBytes: PREVIEW_MAX_BYTES }).catch(() => null);
      const preview = fitted ? await uploadChannelMedia(fitted.bytes, fitted.mimeType, { publicUrl: true }) : null;
      if (preview?.publicUrl) previewUrl = preview.publicUrl;
    }
    out.push({ type: "image", url: upload.publicUrl, previewUrl });
  }
  return out;
}
