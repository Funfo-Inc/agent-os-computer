"use client";

import * as React from "react";
import toast from "react-hot-toast";
import { composerAttachmentIds } from "@/lib/chat/composer-document";
import { isLongComposerPaste } from "@/lib/discussion/message-limits";
import { useT } from "@/lib/i18n";
import type { ComposerEditorHandle } from "./agent-os-composer-editor";
import type { useComposerAttachments } from "./use-composer-attachments";

export function useComposerPastedText({
  editorRef,
  draft,
  files,
}: {
  editorRef: React.RefObject<ComposerEditorHandle | null>;
  draft: string;
  files: ReturnType<typeof useComposerAttachments>;
}) {
  const t = useT();
  const toasterId = React.useId();
  const notices = React.useRef(new Map<string, string>());

  React.useEffect(() => {
    const ids = composerAttachmentIds(draft);
    for (const [id, notice] of notices.current) {
      if (ids.has(id)) continue;
      toast.remove(notice, toasterId);
      notices.current.delete(id);
    }
  }, [draft, toasterId]);
  React.useEffect(() => {
    const current = notices.current;
    return () => {
      for (const notice of current.values()) toast.remove(notice, toasterId);
      current.clear();
    };
  }, [toasterId]);

  const insertAsText = (id: string) => {
    const text = files.items.find((item) => item.id === id)?.pastedText;
    if (text !== undefined) editorRef.current?.restorePastedText(id, text);
  };

  const onPasteText = (text: string): boolean => {
    if (!isLongComposerPaste(text)) return false;
    const [item] = files.addFiles(
      [new File([text], `${t("Pasted text")}.txt`, { type: "text/plain" })],
      { pastedText: text },
    );
    // Rejected files fall through to the editor's ordinary paste; never swallow the text.
    if (!item) return false;
    const notice = toast(
      (notice) => (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>{t("Long paste attached as a text file.")}</span>
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => {
              editorRef.current?.restorePastedText(item.id, text);
              toast.remove(notice.id, toasterId);
            }}
          >
            {t("Insert as text")}
          </button>
        </span>
      ),
      { toasterId, duration: 10_000 },
    );
    notices.current.set(item.id, notice);
    return true;
  };

  return { onPasteText, insertAsText, toasterId };
}
