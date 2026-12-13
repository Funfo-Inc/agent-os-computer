import type { ChatMessageAttachment } from "@/components/shell/types";
import { MAX_CHAT_ATTACHMENTS } from "./attachment-limits";
import { composerAttachmentIds } from "./composer-document";

/** null means blocked, while [] is a valid message without attachments. */
export function composerReadyAttachments(
  draft: string,
  items: readonly {
    id: string;
    status: "uploading" | "ready" | "failed";
    attachment?: ChatMessageAttachment;
  }[],
): ChatMessageAttachment[] | null {
  const ids = composerAttachmentIds(draft);
  if (ids.size > MAX_CHAT_ATTACHMENTS) return null;
  const ready: ChatMessageAttachment[] = [];
  for (const id of ids) {
    const item = items.find((candidate) => candidate.id === id);
    if (item?.status !== "ready" || !item.attachment) return null;
    ready.push(item.attachment);
  }
  return ready;
}
