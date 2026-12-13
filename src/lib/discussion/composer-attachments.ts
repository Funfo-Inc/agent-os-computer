import type { ComposerAttachment } from "@/components/chat/use-composer-attachments";
import {
  attachmentToken,
  composerAttachmentIds,
  composerSegments,
} from "@/lib/chat/composer-document";
import { composerFileMimeType } from "@/lib/chat/composer-attachment-files";
import type { DraftAttachment } from "./drafts";
import { formatFileToken } from "./file-tokens";

export function durableComposerAttachments(
  items: ComposerAttachment[],
): DraftAttachment[] {
  return items.map((item) => ({
    key: item.id,
    filename: item.attachment?.filename ?? item.filename,
    status: item.status === "ready" ? "ready" : "error",
    driveObjectId: item.attachment?.driveObjectId ?? null,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
  }));
}

/** Migrate old tray drafts too, images included; missing local bytes remain visible and block send. */
export function restoreDiscussionAttachments(
  text: string,
  attachments: DraftAttachment[],
) {
  const ids = composerAttachmentIds(text);
  const items = attachments.map((attachment): ComposerAttachment => {
    const mimeType = composerFileMimeType({
      name: attachment.filename,
      type: typeof attachment.mimeType === "string" ? attachment.mimeType : "",
    });
    const sizeBytes =
      typeof attachment.sizeBytes === "number" &&
      Number.isFinite(attachment.sizeBytes) &&
      attachment.sizeBytes >= 0
        ? attachment.sizeBytes
        : undefined;
    const ready =
      attachment.status === "ready" && attachment.driveObjectId !== null;
    return {
      id: attachment.key,
      filename: attachment.filename,
      mimeType,
      sizeBytes: sizeBytes ?? 0,
      progress: ready ? 1 : 0,
      status: ready ? "ready" : "failed",
      ...(ready
        ? {
            attachment: {
              composerId: attachment.key,
              driveObjectId: attachment.driveObjectId!,
              filename: attachment.filename,
              mimeType,
              sizeBytes,
            },
          }
        : {}),
    };
  });
  for (const item of items)
    if (!ids.has(item.id)) {
      text = `${text}${text && !/\s$/.test(text) ? " " : ""}${attachmentToken(item)} `;
    }
  return { text, items };
}

/** Keep the existing discussion wire format, with file tokens at their caret positions. */
export function discussionComposerMessage(
  text: string,
  items: ComposerAttachment[],
): string {
  const byId = new Map(items.map((item) => [item.id, item]));
  const inline = composerAttachmentIds(text);
  const token = (item: ComposerAttachment) =>
    item.status === "ready" && item.attachment
      ? formatFileToken({
          id: item.attachment.driveObjectId,
          name: item.attachment.filename,
        })
      : "";
  const body = composerSegments(text)
    .map((segment) =>
      segment.kind === "text"
        ? segment.text
        : byId.has(segment.id)
          ? token(byId.get(segment.id)!)
          : "",
    )
    .join("");
  const remaining = items
    .filter((item) => !inline.has(item.id))
    .map(token)
    .filter(Boolean);
  return [body, ...remaining]
    .filter(Boolean)
    .join(body ? "\n" : " ")
    .trim();
}
