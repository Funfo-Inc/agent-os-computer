// Hydrate inbound Lark message attachments so agents can actually see them.
//
// The Lark adapter normalizes image/file messages to markdown placeholders
// (`![image](img_v3_…)` / `[name](file_v3_…)`) and always sets
// `attachments: []` — the agent receives an opaque resource key it has no way
// to fetch (message resources are only downloadable by the app that RECEIVED
// the message, i.e. the per-agent channel app, not the lark-cli app).
//
// This module closes the gap at the seam we already own (the channel handler
// wrapper in channel-mirror.ts): before the default pipeline runs, scan the
// message text for resource keys, download each via the channel app's own
// tenant token, and
//   - images / PDFs → push a chat-SDK `Attachment` with `fetchData`; core's
//     processChatMessage inlines those mime types as multimodal file parts,
//     so the model genuinely sees the image. The ORIGINAL bytes are ALSO
//     saved into the agent workspace — seeing a receipt is not the same as
//     having it: without the file on disk the agent can't re-upload the
//     original anywhere (e.g. accounting evidence), and it would otherwise
//     tell the user "send it as a file instead";
//   - other files   → save into the agent workspace (`lark-inbound/…`) and
//     rewrite the placeholder to the workspace-relative path, so the agent
//     can process them with its shell/file tools.
//
// Everything is best-effort: a failed download logs (with a scope hint — the
// channel app needs `im:resource`) and leaves the placeholder untouched; the
// message itself is never blocked.
//
// Files attached under a rich-text message (a `post` whose body carries a
// top-level `files` array — text and a file sent in one bubble) arrive as the
// same `<file key="…" name="…"/>` tag a standalone file message gets; the
// adapter's normalizer (`@larksuite/channel` ≥ 0.7.1) renders that zone.
// Before it did, those files never reached the text at all.

import {
  durableLinkSuffix,
  uploadChannelMedia,
  type ChannelMediaUpload,
} from "./channel-media.js";
import {
  INLINE_MIME_TYPES,
  MIME_EXTENSIONS,
  sanitizeFilename,
  saveInboundFile,
} from "./inbound-files.js";
import {
  createInlineBudget,
  fitInlineImage,
  inlineImageNoteSuffix,
  type InlineBudget,
} from "./inline-image-fit.js";
import { placeholderName, placeholderSpan, resourceKeys } from "./lark-placeholders.js";
import { apiBase, tenantToken } from "./lark-tenant-token.js";
import { setMessageText } from "./message-text.js";
import { describeAudio, isAudioMimeType } from "./voice-transcribe.js";

/** Structural slice of the chat-SDK `Message` the hydrator touches. */
export type HydratableMessage = {
  id: string;
  text: string;
  /** Core's markdown AST of the text — what the agent turn is built from. */
  formatted?: unknown;
  /** Platform sender — LINE uses `userId` to Drive-own media by paired member. */
  author?: { userId?: string };
  attachments: Array<{
    type: "image" | "file" | "video" | "audio";
    mimeType?: string;
    name?: string;
    size?: number;
    /**
     * Where the model fetches the bytes itself. Set INSTEAD of `fetchData`
     * when the Drive copy has a signed URL: core passes it straight through
     * as a URL file part (the shape web chat sends), so nothing is base64'd
     * into the stored message and the model reads the original pixels.
     */
    url?: string;
    fetchData?: () => Promise<Buffer>;
  }>;
};

type HydratorOptions = {
  agentSlug: string;
  /** Env var NAMES (not values) — creds are read live so secret patches apply. */
  envKeys: { appId: string; appSecret: string; domain: string };
};

/**
 * Hydration runs before the agent's turn starts, and every resource is one
 * Lark download plus one R2 upload plus one Drive finalize, so a ceiling keeps
 * a pathological post from stalling a turn for minutes. It used to be 5, from
 * the days when each picture cost memory-row bytes (inline-image-fit.ts); a
 * URL part costs the same whether it is the first or the thirtieth, so this
 * is a safety net rather than a budget. Whatever falls past it is NOTED in
 * the message text, never left as a raw key: an unexplained key once sent an
 * agent hunting for the file with lark-cli instead of asking the sender.
 */
export const MAX_ATTACHMENTS_PER_MESSAGE = 30;
/** Resources in flight at once; the message is edited in key order afterwards. */
const HYDRATE_CONCURRENCY = 4;
const MAX_BYTES = 20 * 1024 * 1024;

type DownloadedResource = {
  bytes: Buffer;
  mimeType: string;
  filename: string | null;
};

async function downloadResource(
  base: string,
  token: string,
  messageId: string,
  key: string,
): Promise<DownloadedResource> {
  const type = key.startsWith("img_") ? "image" : "file";
  const response = await fetch(
    `${base}/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/resources/${encodeURIComponent(key)}?type=${type}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const contentType = (response.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim();
  if (!response.ok || contentType === "application/json") {
    // Lark returns a JSON error body (e.g. missing `im:resource` scope).
    const text = await response.text().catch(() => "");
    throw new Error(
      `resource ${key} download failed (HTTP ${response.status}): ${text.slice(0, 200)}`,
    );
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error(
      `resource ${key} exceeds the ${MAX_BYTES / (1024 * 1024)}MB inbound limit (${buffer.byteLength} bytes)`,
    );
  }
  return {
    bytes: buffer,
    mimeType:
      contentType ||
      (type === "image" ? "image/png" : "application/octet-stream"),
    filename: filenameFromDisposition(
      response.headers.get("content-disposition"),
    ),
  };
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8 = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      /* fall through */
    }
  }
  const plain = header.match(/filename="?([^";]+)"?/i);
  return plain?.[1] ?? null;
}

/**
 * Build the per-agent inbound hydrator passed to `channelMirrorHandlers`.
 * Never throws: failures log and leave the message as the adapter shaped it.
 */
export function createLarkAttachmentHydrator(
  options: HydratorOptions,
): (message: HydratableMessage) => Promise<void> {
  return async (message) => {
    try {
      const keys = resourceKeys(message.text);
      if (keys.length === 0) return;

      // Per-agent creds first, legacy global slot as fallback — the same
      // resolution order the adapter itself uses (channels.ts).
      const appId =
        process.env[options.envKeys.appId] || process.env.LARK_APP_ID;
      const appSecret =
        process.env[options.envKeys.appSecret] || process.env.LARK_APP_SECRET;
      if (!appId || !appSecret) return;
      const base = apiBase(process.env[options.envKeys.domain]);

      const hydrating = keys.slice(0, MAX_ATTACHMENTS_PER_MESSAGE);
      const skipped = keys.slice(MAX_ATTACHMENTS_PER_MESSAGE);
      if (skipped.length > 0) {
        console.warn(
          `[lark-attachments] message ${message.id} carries ${keys.length} resources; hydrating the first ${MAX_ATTACHMENTS_PER_MESSAGE}`,
        );
      }

      const token = await tenantToken(base, appId, appSecret);
      // Downloads and durable copies run a few at a time; the message itself
      // is edited afterwards, in key order, so the attachment list and the
      // notes keep the order the sender put them in whatever finished first.
      const prepared = await mapConcurrent(hydrating, HYDRATE_CONCURRENCY, async (key) => {
        try {
          return await prepareOne(options.agentSlug, message, base, token, key);
        } catch (err) {
          // Most likely cause: the channel app lacks the `im:resource` scope
          // (enable it in the Lark developer console and publish the app).
          console.warn(
            `[lark-attachments] ${err instanceof Error ? err.message : String(err)}`,
          );
          return null;
        }
      });
      // One inline budget for the message, not one per resource, and only
      // for the fallback lane (no Drive copy, so no URL to hand over): five
      // capped images pass every individual check and still make the row too
      // big to save. A URL part spends nothing here.
      //
      // So it is divided by the attachments that will ACTUALLY spend it, not
      // by everything hydrated — which is why this waits for `prepared`.
      // Sizing it earlier made a message's one un-uploadable image share the
      // allowance with pictures that went out as URLs and cost nothing: on
      // 2026-09-14 a three-image Lark message lost one Drive copy to a
      // presign 500, and the fallback copy was squeezed into a third of the
      // budget it had entirely to itself — two shrink steps lower than it
      // needed to be, on the one image whose small print mattered.
      const budget = createInlineBudget(prepared.filter(willInline).length);
      for (const item of prepared) {
        if (!item) continue;
        try {
          await applyOne(message, item, budget);
        } catch (err) {
          console.warn(
            `[lark-attachments] ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      for (const key of skipped) {
        replacePlaceholder(message, key, skippedNote(key, keys.length));
      }
    } catch (err) {
      console.warn(
        `[lark-attachments] hydration failed for message ${message.id}:`,
        err instanceof Error ? err.message : err,
      );
    }
  };
}

/** One resource, downloaded and copied out, not yet written into the message. */
type PreparedResource = {
  key: string;
  resource: DownloadedResource;
  /** Display name from the disposition header or the markdown link, if any. */
  name: string | null;
  /** Workspace-relative path of the saved original. */
  relPath: string;
  upload: ChannelMediaUpload | null;
};

/**
 * The I/O half of hydrating one resource — everything that can run alongside
 * the other resources of the message. Reads the message text, never writes it.
 */
async function prepareOne(
  agentSlug: string,
  message: HydratableMessage,
  base: string,
  token: string,
  key: string,
): Promise<PreparedResource> {
  const span = placeholderSpan(key).exec(message.text);
  const linkedName = span ? placeholderName(span) : undefined;

  const resource = await downloadResource(base, token, message.id, key);
  const name =
    resource.filename ||
    (linkedName && linkedName !== "image" ? linkedName : null);
  const ext = MIME_EXTENSIONS[resource.mimeType] ?? "";
  const safeName = sanitizeFilename(name ?? `${key}${ext}`);

  // ALWAYS persist the original bytes: seeing a receipt is not the same as
  // having it — only a file on disk lets the agent re-upload the original
  // (accounting evidence, etc.) or process it with shell tools. Name from the
  // disposition header when present, else the resource key + mime extension
  // (unique per message). Path is relative to the agent workspace root —
  // exactly how the agent addresses files.
  const relPath = saveInboundFile(agentSlug, "lark-inbound", message.id, safeName, resource.bytes);

  // Durable copy off the volume, registered as a Drive object (best-effort,
  // null on failure): the workspace file dies with the runtime, the Drive
  // copy does not — and members can browse it under `Channel media/`. Lark
  // has no sender→member mapping, so the control plane assigns the workspace
  // owner. When the control plane can also sign a URL for it, that URL is
  // what the model reads (applyOne).
  const upload = await uploadChannelMedia(resource.bytes, resource.mimeType, {
    drive: { filename: safeName, agentSlug, channel: "lark" },
  });

  return { key, resource, name, relPath, upload };
}

/**
 * Will this resource base64 a copy into the message, and so spend budget?
 *
 * Mirrors the branching in `applyOne`: audio is named rather than inlined, a
 * Drive copy the model can fetch goes out as a URL part, and anything not
 * inline-able (docx, zip, …) is left to the agent's file tools. Only what
 * falls through all three costs anything.
 */
function willInline(item: PreparedResource | null): item is PreparedResource {
  if (!item) return false;
  if (isAudioMimeType(item.resource.mimeType)) return false;
  if (!INLINE_MIME_TYPES.has(item.resource.mimeType)) return false;
  return !item.upload?.modelUrl;
}

/** The mutation half: attachments list and placeholder note, in key order. */
async function applyOne(
  message: HydratableMessage,
  item: PreparedResource,
  budget: InlineBudget,
): Promise<void> {
  const { key, resource, name, relPath, upload } = item;

  // Voice notes arrive as ordinary `file_v…` resources — the message type is
  // gone by the time Lark normalizes to markdown, so we key off the mime type
  // the download reported. Name the transcribe_audio tool and let the agent
  // decide whether to listen (hydration never spends on a model).
  if (isAudioMimeType(resource.mimeType)) {
    replacePlaceholder(
      message,
      key,
      describeAudio({
        relPath,
        mimeType: resource.mimeType,
        bytes: resource.bytes.byteLength,
        linkSuffix: durableLinkSuffix(upload),
      }),
    );
    return;
  }

  if (INLINE_MIME_TYPES.has(resource.mimeType)) {
    const label = name ? `attached: ${name}` : "image attached";
    const type = resource.mimeType.startsWith("image/") ? "image" : "file";
    const modelUrl = upload?.modelUrl ?? null;
    if (modelUrl) {
      // The model fetches the Drive copy itself, through the same signed URL
      // file part web chat sends. The stored message carries a URL instead of
      // the bytes, so the per-message inline budget does not apply, and the
      // pixels are exactly the file Lark delivered.
      message.attachments.push({
        type,
        mimeType: resource.mimeType,
        ...(name ? { name } : {}),
        size: resource.bytes.byteLength,
        url: modelUrl,
      });
      replacePlaceholder(
        message,
        key,
        `[${label} — original file saved to workspace path: ${relPath}${durableLinkSuffix(upload)}]`,
      );
      return;
    }
    // No Drive copy, so no URL to hand over: core base64s a copy into the
    // message — but an oversized inline copy makes the whole inbound message
    // fail to persist, so it is capped first (inline-image-fit.ts). Null means
    // it could not be brought under the cap: attach nothing, and let the note
    // carry the agent to the saved file instead of losing the message.
    const allowance = budget.allowance();
    const inlined = allowance
      ? await fitInlineImage(resource.bytes, resource.mimeType, { maxBytes: allowance })
      : null;
    if (inlined) {
      budget.spend(inlined.bytes.byteLength);
      message.attachments.push({
        type: inlined.mimeType.startsWith("image/") ? "image" : "file",
        mimeType: inlined.mimeType,
        ...(name ? { name } : {}),
        size: inlined.bytes.byteLength,
        fetchData: () => Promise.resolve(inlined.bytes),
      });
    }
    replacePlaceholder(
      message,
      key,
      `[${label} — original file saved to workspace path: ${relPath}${durableLinkSuffix(upload)}${inlineImageNoteSuffix(inlined, allowance ? "size" : "budget")}]`,
    );
    return;
  }

  // Not inline-able (docx, xlsx, csv, zip, …): the agent processes the saved
  // file with its shell/file tools.
  replacePlaceholder(
    message,
    key,
    `[file received and saved to workspace path: ${relPath} (${resource.mimeType}, ${resource.bytes.byteLength} bytes) — read it from there${durableLinkSuffix(upload)}]`,
  );
}

/** What a resource past the ceiling becomes — a note, never a bare key. */
function skippedNote(key: string, total: number): string {
  const kind = key.startsWith("img_") ? "image" : "file";
  return `[${kind} not processed — this message carried ${total} files and only the first ${MAX_ATTACHMENTS_PER_MESSAGE} were handled; ask the sender to resend it in a message of its own]`;
}

/** `Promise.all` with at most `limit` calls in flight; results keep item order. */
async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function replacePlaceholder(
  message: HydratableMessage,
  key: string,
  note: string,
): void {
  const span = placeholderSpan(key);
  // Through setMessageText: core reads the AST, not `text` (message-text.ts).
  setMessageText(
    message,
    span.test(message.text)
      ? message.text.replace(span, note)
      : // Bare key outside a markdown span — still swap it for the note.
        message.text.split(key).join(note),
  );
}
