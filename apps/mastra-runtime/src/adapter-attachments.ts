// Hydrate inbound Slack / Teams attachments, the way Lark and LINE already are.
//
// Those two platforms hand the adapter an opaque resource key, so their
// hydrators (lark-attachments.ts, line-adapter.ts) had to do the download
// themselves. Slack and Teams don't: their SDK adapters put a working
// `fetchData` on every attachment. That looked like nothing left to do, and
// so nothing was done — which cost them two things.
//
// The first is the one that loses messages. Core's channel pipeline base64s
// whatever `fetchData` returns into the agent's message, that message is what
// gets written to memory, and past roughly 2MB the write is refused — taking
// the user's message with it, silently and permanently (inline-image-fit.ts
// tells the whole story). Slack and Teams handed core the untouched original,
// so they had that failure in full: a phone screenshot pasted into Slack is
// routinely over the line.
//
// The second is quieter. With no hydrator, an inbound file existed only as a
// platform URL the agent cannot fetch — Slack's `url_private` needs the bot
// token, which the agent does not have. The picture could be seen and never
// opened, and nothing survived the turn. So this also saves the ORIGINAL
// bytes into the agent workspace and takes the durable Drive copy, the same
// contract the other two channels have.
//
// Best-effort throughout: a failure logs and leaves the message alone. The
// one thing it may never do is leave an uncapped `fetchData` in place, so the
// cap is applied FIRST, before the disk and Drive work that is allowed to
// fail. When the cap can't be met the attachment leaves the list entirely —
// core inlines anything still carrying `fetchData`, and would fall back to
// the unreachable platform URL if it were merely cleared.
//
// One future hazard worth naming: both adapters expose `rehydrateAttachment`,
// which rebuilds the uncapped `fetchData` from stored metadata. Nothing in
// core calls it today. If that changes, replayed messages will need this
// treatment too.

import { extname } from "node:path";

import { durableLinkSuffix, uploadChannelMedia } from "./channel-media.js";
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
  type FittedInlineImage,
  type InlineBudget,
} from "./inline-image-fit.js";
import type { HydratableMessage } from "./lark-attachments.js";
import { appendToMessage } from "./message-text.js";
import { describeAudio, isAudioMimeType } from "./voice-transcribe.js";

/**
 * Channels whose adapter resolves attachments before we ever see them
 * (iMessage: bytes fetched through Photon's SDK, see imessage-adapter.ts).
 */
export type AdapterPlatform = "slack" | "teams" | "imessage" | "discord" | "wechat" | "email" | "agentos";

type Attachment = HydratableMessage["attachments"][number];

/**
 * Same ceiling Lark and LINE download under. Slack allows far larger uploads;
 * anything past this is left as the platform's own reference rather than
 * pulled through the runtime's memory.
 */
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Only the inline set matters here: an extension we don't recognize still
 * lands on disk, it just isn't offered to the model as a picture.
 */
const EXTENSION_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
};

export function createAdapterAttachmentHydrator(options: {
  agentSlug: string;
  platform: AdapterPlatform;
  /**
   * False: no copy is kept in Drive. For a conversation in another app
   * (`agentos`), whose files that app keeps: ours is the working copy in the
   * agent's folder, and a picture is shown to the model from a capped copy.
   */
  durableCopy?: boolean;
}): (message: HydratableMessage) => Promise<void> {
  return async (message: HydratableMessage): Promise<void> => {
    if (message.attachments.length === 0) return;

    // Every inline-able attachment in this message competes for one budget,
    // because they all end up in one stored row.
    const budget = createInlineBudget(
      message.attachments.filter((att) => INLINE_MIME_TYPES.has(resolveMimeType(att))).length,
    );
    const dropped = new Set<Attachment>();
    const usedNames = new Set<string>();

    for (const attachment of message.attachments) {
      try {
        await hydrateOne({
          agentSlug: options.agentSlug,
          platform: options.platform,
          durableCopy: options.durableCopy !== false,
          message,
          attachment,
          budget,
          usedNames,
          dropped,
        });
      } catch (err) {
        // The download is the only step that runs before the cap is applied,
        // so a throw here means we never touched `fetchData` — core will call
        // the adapter's own, fail the same way, and say so in the prompt.
        console.warn(
          `[adapter-attachments] ${options.platform} attachment hydration failed (message ${message.id}):`,
          err instanceof Error ? err.message : err,
        );
        // A file from another app's conversation comes from one address, made
        // for this delivery: asking it again fails the same way, and for a
        // file the model is not shown nothing would say so. Say it here, once.
        if (options.platform === "agentos") {
          dropped.add(attachment);
          appendToMessage(
            message,
            `[attached: ${attachment.name ?? "a file"} — it could not be taken from the other app, so you don't have it. If the request depends on it, say so and ask for it to be sent again.]`,
          );
        }
      }
    }

    // Spliced in place rather than reassigned: this whole module exists
    // because an inline copy can sink a message silently, and a write that a
    // future SDK quietly ignores would put us right back there.
    for (let i = message.attachments.length - 1; i >= 0; i -= 1) {
      if (dropped.has(message.attachments[i]!)) message.attachments.splice(i, 1);
    }
  };
}

async function hydrateOne(ctx: {
  agentSlug: string;
  platform: AdapterPlatform;
  durableCopy: boolean;
  message: HydratableMessage;
  attachment: Attachment;
  budget: InlineBudget;
  usedNames: Set<string>;
  dropped: Set<Attachment>;
}): Promise<void> {
  const { attachment, message, platform, agentSlug } = ctx;
  const fetchOriginal = attachment.fetchData;
  if (!fetchOriginal) return;

  const mimeType = resolveMimeType(attachment);
  const inlineable = INLINE_MIME_TYPES.has(mimeType);

  // Slack reports the size up front, so an oversized file costs no download
  // at all. Teams doesn't, and gets caught below once the bytes are here.
  if (typeof attachment.size === "number" && attachment.size > MAX_BYTES) {
    refuse(ctx, mimeType, attachment.size);
    return;
  }

  const bytes = await fetchOriginal();
  if (bytes.byteLength > MAX_BYTES) {
    refuse(ctx, mimeType, bytes.byteLength);
    return;
  }

  const safeName = uniqueName(ctx, attachment, mimeType);

  // Durable copy off the volume, registered as a Drive object (best-effort,
  // null on failure — it never throws, and the catch below makes sure of it):
  // the workspace file dies with the runtime, the Drive copy does not.
  // Neither platform gives us a sender→member mapping, so the control plane
  // assigns the workspace owner (channel-inbound.ts). It runs before the cap
  // because, when the control plane can also sign a URL for the copy, that
  // URL is what the model reads and no bytes need capping at all.
  // `agentos` has no Drive lane on the control plane, whatever the option says.
  const upload = ctx.durableCopy && platform !== "agentos"
    ? await uploadChannelMedia(bytes, mimeType, {
        drive: { filename: safeName, agentSlug, channel: platform },
      }).catch(() => null)
    : null;

  // Then, before anything that is allowed to fail: bound what core will
  // base64 into the message. `bytes` stays the untouched original for the
  // disk copy below.
  let inlined: FittedInlineImage | null = null;
  let shortfall: "size" | "budget" = "size";
  let modelUrl: string | null = null;
  if (inlineable) {
    if (upload?.modelUrl) {
      // The model fetches the Drive copy itself, through the same signed URL
      // file part web chat sends — original pixels, nothing base64'd into the
      // stored message, so the per-message budget does not apply. The URL
      // replaces the platform's own (Slack's `url_private` needs the bot
      // token, which neither core nor the model has).
      modelUrl = upload.modelUrl;
      attachment.mimeType = mimeType;
      attachment.url = modelUrl;
      // Core prefers `fetchData` over `url` whenever both are present.
      delete attachment.fetchData;
    } else {
      const allowance = ctx.budget.allowance();
      if (allowance === 0) {
        shortfall = "budget";
      } else {
        inlined = await fitInlineImage(bytes, mimeType, { maxBytes: allowance });
      }
      const fitted = inlined;
      if (fitted) {
        ctx.budget.spend(fitted.bytes.byteLength);
        attachment.mimeType = fitted.mimeType;
        attachment.size = fitted.bytes.byteLength;
        attachment.fetchData = () => Promise.resolve(fitted.bytes);
      } else {
        ctx.dropped.add(attachment);
      }
    }
  }

  const relPath = saveInboundFile(
    agentSlug,
    `${platform}-inbound`,
    sanitizeFilename(message.id),
    safeName,
    bytes,
  );

  // Saved, and the note below names the path. A file the model can't be shown
  // keeps only its address, as it always did: from @mastra/core 1.81 core
  // downloads whatever still carries `fetchData` itself, pasting a text file
  // (up to 128 KB) into the prompt and writing any other file to a
  // `channel-attachments/` folder at the agent's root, outside every
  // person's folder. Neither should happen to a file already saved here.
  if (!inlineable) delete attachment.fetchData;

  // A voice clip is speech, not a file the agent can open: name the saved
  // path and the transcribe_audio tool, and let the agent decide whether to
  // listen. Nothing is transcribed during hydration — it must stay free.
  const note = isAudioMimeType(mimeType)
    ? describeAudio({
        relPath,
        mimeType,
        bytes: bytes.byteLength,
        linkSuffix: durableLinkSuffix(upload),
      })
    : inlineable
      ? `[${attachment.name ? `attached: ${attachment.name}` : `${attachment.type} attached`} — original file saved to workspace path: ${relPath}${durableLinkSuffix(upload)}${modelUrl ? "" : inlineImageNoteSuffix(inlined, shortfall)}]`
      : `[file received and saved to workspace path: ${relPath} (${mimeType}, ${bytes.byteLength} bytes) — read it from there${durableLinkSuffix(upload)}]`;
  appendToMessage(message, note);
}

/**
 * Too big to pull through the runtime. Nothing is saved, and an inline-able
 * one has to leave the list: its `fetchData` is still the adapter's own, and
 * core would happily base64 all of it.
 */
function refuse(
  ctx: { message: HydratableMessage; attachment: Attachment; dropped: Set<Attachment> },
  mimeType: string,
  bytes: number,
): void {
  const { attachment, message } = ctx;
  if (INLINE_MIME_TYPES.has(mimeType)) ctx.dropped.add(attachment);
  // Any other file stays in the list by name only: left with its `fetchData`,
  // core (1.81+) would download it a second time to keep or paste it.
  else delete attachment.fetchData;
  const megabytes = (bytes / 1024 / 1024).toFixed(1);
  const note = `[${attachment.name ? `attached: ${attachment.name}` : `${attachment.type} attached`} — ${megabytes}MB, too large for this agent computer to process; ask the sender for a smaller copy]`;
  appendToMessage(message, note);
}

/**
 * What the platform called the file, made safe for the filesystem and unique
 * within the message — two phone screenshots in one Slack post are both
 * `image.png`, and the second must not overwrite the first.
 */
function uniqueName(
  ctx: { usedNames: Set<string> },
  attachment: Attachment,
  mimeType: string,
): string {
  const ext = MIME_EXTENSIONS[mimeType] ?? "";
  const base = sanitizeFilename(attachment.name ?? `${attachment.type}${ext || ".bin"}`);
  if (!ctx.usedNames.has(base)) {
    ctx.usedNames.add(base);
    return base;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${n}-${base}`;
    if (!ctx.usedNames.has(candidate)) {
      ctx.usedNames.add(candidate);
      return candidate;
    }
  }
}

/**
 * Slack always declares a mime type; Teams usually does. The filename is the
 * fallback, and core's own default (`image` → PNG) is the last resort, so an
 * undeclared picture is at least offered to the model.
 */
function resolveMimeType(attachment: Attachment): string {
  const declared = attachment.mimeType?.split(";")[0]?.trim().toLowerCase();
  if (declared) return declared;
  const byExtension = EXTENSION_MIME_TYPES[extname(attachment.name ?? "").toLowerCase()];
  if (byExtension) return byExtension;
  return attachment.type === "image" ? "image/png" : "application/octet-stream";
}
