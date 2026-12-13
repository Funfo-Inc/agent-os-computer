import * as React from "react";

import type { AttachmentPreview } from "@/components/chat/attachment-preview-dialog";

type CopilotMessageLike = {
  id: string;
  role?: string;
  content?: unknown;
};

function normalizedAttachmentName(value: string): string {
  return value.replace(/^[A-Z0-9]+\s+/, "").trim().normalize("NFC");
}

export function useAttachmentPreviewChips(
  messages: CopilotMessageLike[],
  onPreview: (preview: AttachmentPreview) => void,
) {
  const attachmentLinksByMessageId = React.useMemo(() => {
    const byMessage = new Map<
      string,
      { byFilename: Map<string, AttachmentPreview>; ordered: AttachmentPreview[] }
    >();
    for (const message of messages) {
      if (message.role !== "user" || !Array.isArray(message.content)) continue;
      const byFilename = new Map<string, AttachmentPreview>();
      const ordered: AttachmentPreview[] = [];
      for (const part of message.content) {
        if (
          !part ||
          typeof part !== "object" ||
          !("source" in part) ||
          !("metadata" in part)
        ) {
          continue;
        }
        const source = part.source as { type?: unknown; value?: unknown; mimeType?: unknown };
        const metadata = part.metadata as {
          driveObjectId?: unknown;
          filename?: unknown;
          mimeType?: unknown;
        };
        if (source.type !== "url") continue;
        if (typeof source.value !== "string" || !source.value) continue;
        if (typeof metadata.filename !== "string" || !metadata.filename) continue;
        const driveObjectId =
          typeof metadata.driveObjectId === "string" && metadata.driveObjectId
            ? metadata.driveObjectId
            : null;
        const preview = {
          driveObjectId,
          filename: metadata.filename,
          mimeType:
            typeof metadata.mimeType === "string"
              ? metadata.mimeType
              : typeof source.mimeType === "string"
                ? source.mimeType
                : "application/octet-stream",
          downloadUrl: source.value,
          previewUrl: driveObjectId
            ? `/api/chat/attachments/${encodeURIComponent(driveObjectId)}/preview`
            : source.value,
        };
        byFilename.set(normalizedAttachmentName(metadata.filename), preview);
        ordered.push(preview);
      }
      if (ordered.length > 0) byMessage.set(message.id, { byFilename, ordered });
    }
    return byMessage;
  }, [messages]);

  return React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const chip = target.closest(
        ".agent-os-copilot-user-message [class*='cpk:bg-muted'][class*='cpk:border']",
      );
      if (!(chip instanceof HTMLElement)) return;
      const message = chip.closest<HTMLElement>("[data-message-id]");
      const messageId = message?.dataset.messageId;
      if (!messageId) return;
      const attachmentGroup = attachmentLinksByMessageId.get(messageId);
      if (!attachmentGroup) return;
      const filename = normalizedAttachmentName(chip.textContent ?? "");
      const siblingChips = Array.from(
        chip.parentElement?.querySelectorAll<HTMLElement>(
          "[class*='cpk:bg-muted'][class*='cpk:border']",
        ) ?? [],
      );
      const chipIndex = siblingChips.indexOf(chip);
      const preview =
        (filename ? attachmentGroup.byFilename.get(filename) : undefined) ??
        (chipIndex >= 0 ? attachmentGroup.ordered[chipIndex] : undefined);
      if (!preview) return;
      event.preventDefault();
      onPreview(preview);
    },
    [attachmentLinksByMessageId, onPreview],
  );
}
