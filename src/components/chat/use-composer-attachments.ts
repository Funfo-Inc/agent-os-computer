"use client";

import * as React from "react";
import type { AttachmentPreview } from "./attachment-preview-dialog";
import {
  uploadAttachmentDirect,
  type AttachmentUploadOptions,
} from "./attachment-upload";
import type { ChatMessageAttachment } from "@/components/shell/types";
import {
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_ATTACHMENTS,
} from "@/lib/chat/attachment-limits";
import {
  attachmentToken,
  composerAttachmentIds,
  removeAttachmentTokens,
  type ComposerFileReference,
} from "@/lib/chat/composer-document";
import type {
  ImageMarkupOriginal,
  ImageMarkupRef,
} from "@/lib/chat/image-markup";
import type { MarkupStroke } from "@/lib/chat/image-markup-geometry";
import {
  useWorkspaceApi,
  useWorkspaceSlug,
  workspaceApiPath,
} from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import {
  composerFileMimeType,
  composerFileRejection,
} from "@/lib/chat/composer-attachment-files";
import { composerReadyAttachments } from "@/lib/chat/composer-ready-attachments";
import type { ComposerDraftFile } from "@/lib/chat/composer-drafts";
import { settleUploadBatches, type UploadBatch } from "@/lib/chat/composer-upload-batches";

/** The development preview exercises the real composer with a local upload transport. */
export const ComposerUploadContext = React.createContext(
  uploadAttachmentDirect,
);

/**
 * What a picture drawn on in chat carries besides itself (the item's own
 * `file` is the marked-up copy): the marks-only overlay, where the clean
 * original is, and what "change the marks" needs to start from.
 */
export type ComposerMarkup = {
  /** The transparent overlay, uploaded beside the marked-up copy. */
  marksFile: File;
  /** A place a tool can already read, or bytes that still have to be uploaded. */
  original: ImageMarkupOriginal | { kind: "file"; file: File };
  session: {
    original: Blob;
    filename: string;
    mimeType: string;
    strokes: MarkupStroke[];
  };
};

export type ComposerAttachment = ComposerFileReference & {
  mimeType: string;
  sizeBytes: number;
  status: "uploading" | "ready" | "failed";
  progress: number;
  error?: string;
  file?: File;
  /** Original clipboard text, retained locally for inline restore and scratch drafts. */
  pastedText?: string;
  previewUrl?: string;
  attachment?: ChatMessageAttachment;
  markup?: ComposerMarkup;
};

export function isComposerImage(
  item: Pick<ComposerAttachment, "mimeType">,
): boolean {
  return item.mimeType.startsWith("image/");
}

/** The registry retains deleted inline files until the draft is sent/unmounted so
 * editor undo can restore their identity. Only files the draft references send;
 * images are referenced inline too and also preview in the tray above the editor. */
export function useComposerAttachments({
  draft,
  onInsert,
  onRemoveReference,
  onReplaceReference,
  onPreview,
  uploadOverride,
}: {
  draft: string;
  onInsert: (files: ComposerAttachment[], options?: { textIfEmpty?: string }) => void;
  onRemoveReference: (id: string) => void;
  /**
   * Swap one file's reference for another's where it stands in the draft.
   * False when the draft holds no such reference. Only a composer that can
   * mark up pictures needs it.
   */
  onReplaceReference?: (id: string, file: ComposerAttachment) => boolean;
  onPreview?: (preview: AttachmentPreview) => void;
  uploadOverride?: (
    file: File,
    options?: AttachmentUploadOptions,
  ) => Promise<ChatMessageAttachment>;
}) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const previewPath = React.useCallback(
    (id: string) =>
      workspaceApiPath(
        workspaceSlug,
        `/api/chat/attachments/${encodeURIComponent(id)}/preview`,
      ),
    [workspaceSlug],
  );
  const uploadFile = React.useContext(ComposerUploadContext);
  const t = useT();
  const [items, setItems] = React.useState<ComposerAttachment[]>([]);
  const itemsRef = React.useRef(items);
  const draftRef = React.useRef(draft);
  React.useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const [error, setError] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const controllers = React.useRef(new Map<string, AbortController>());
  const objectUrls = React.useRef(new Set<string>());
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  // Files added together whose sender waits for the upload's end (a meeting
  // recording: `composer-upload-batches.ts`).
  const batches = React.useRef<UploadBatch[]>([]);
  const settleBatches = React.useCallback(() => {
    const { uploaded, waiting } = settleUploadBatches(batches.current, itemsRef.current);
    batches.current = waiting;
    for (const batch of uploaded) batch.onUploaded?.();
  }, []);
  const abandonBatches = React.useCallback(() => {
    const left = batches.current;
    batches.current = [];
    for (const batch of left) batch.onAbandoned?.();
  }, []);

  const update = React.useCallback(
    (fn: (previous: ComposerAttachment[]) => ComposerAttachment[]) => {
      itemsRef.current = fn(itemsRef.current);
      setItems(itemsRef.current);
    },
    [],
  );

  React.useEffect(
    () => () => {
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current.clear();
      abandonBatches();
    },
    [abandonBatches],
  );

  const active = React.useCallback(() => {
    const ids = composerAttachmentIds(draftRef.current);
    return itemsRef.current.filter((item) => ids.has(item.id));
  }, []);

  const upload = React.useCallback(
    async (item: ComposerAttachment) => {
      if (!item.file) return;
      controllers.current.get(item.id)?.abort();
      const controller = new AbortController();
      controllers.current.set(item.id, controller);
      const patch = (values: Partial<ComposerAttachment>) => {
        if (
          controller.signal.aborted ||
          controllers.current.get(item.id) !== controller
        )
          return;
        update((all) =>
          all.map((current) =>
            current.id === item.id ? { ...current, ...values } : current,
          ),
        );
      };
      patch({ status: "uploading", progress: 0, error: undefined });
      try {
        const send = (file: File, onProgress?: (progress: number) => void) => {
          const options = { signal: controller.signal, onProgress };
          return uploadOverride
            ? uploadOverride(file, options)
            : uploadFile(apiFetch, file, options);
        };
        // A marked-up picture is ready only once its marks (and, when it has
        // nowhere else to live, its original) are uploaded too: the message
        // names them, and an image edit can't start without them.
        const pending = item.markup;
        const [attachment, marks, original] = await Promise.all([
          send(item.file, (progress) => patch({ progress })),
          pending ? send(pending.marksFile) : null,
          pending?.original.kind === "file" ? send(pending.original.file) : null,
        ]);
        let markup: ComposerMarkup | undefined;
        let markupRef: ImageMarkupRef | undefined;
        if (pending && marks) {
          const resolved: ImageMarkupOriginal =
            pending.original.kind !== "file"
              ? pending.original
              : {
                  kind: "attachment",
                  driveObjectId: original!.driveObjectId,
                  filename: original!.filename,
                };
          // Changing the marks later reuses the uploaded original.
          markup = { ...pending, original: resolved };
          markupRef = {
            marksDriveObjectId: marks.driveObjectId,
            marksFilename: marks.filename,
            original: resolved,
          };
        }
        patch({
          status: "ready",
          progress: 1,
          filename: attachment.filename,
          attachment: {
            ...attachment,
            composerId: item.id,
            ...(markupRef ? { markup: markupRef } : {}),
          },
          ...(markup ? { markup } : {}),
        });
        settleBatches();
      } catch (cause) {
        patch({
          status: "failed",
          error: cause instanceof Error ? cause.message : t("Upload failed"),
        });
      } finally {
        if (controllers.current.get(item.id) === controller)
          controllers.current.delete(item.id);
      }
    },
    [apiFetch, settleBatches, t, update, uploadFile, uploadOverride],
  );

  const addFiles = React.useCallback(
    (
      files: File[],
      options?: {
        /** Insert this with the file references in one editor update. */
        textIfEmpty?: string;
        pastedText?: string;
        markup?: ComposerMarkup;
        /** The reference this one file takes the place of. */
        replaceId?: string;
        /** Every one of these files is uploaded. */
        onUploaded?: () => void;
        /** They were refused, or let go before every upload finished. */
        onAbandoned?: () => void;
      },
    ): ComposerAttachment[] => {
      setDragOver(false);
      const refuse = (): ComposerAttachment[] => {
        options?.onAbandoned?.();
        return [];
      };
      if (files.length === 0) return refuse();
      // The slot a replaced file holds is free for the count below; the
      // editor's own change reaches `draft` a render later.
      if (options?.replaceId)
        draftRef.current = removeAttachmentTokens(draftRef.current, options.replaceId);
      // Count pending reservations too: multiple paste/drop events may arrive before React renders.
      const count = new Set([
        ...active().map((item) => item.id),
        ...controllers.current.keys(),
      ]).size;
      if (count + files.length > MAX_CHAT_ATTACHMENTS) {
        setError(
          t("You can attach up to {max} files at once.", {
            max: MAX_CHAT_ATTACHMENTS,
          }),
        );
        return refuse();
      }
      for (const file of files) {
        const reason = composerFileRejection(file, MAX_CHAT_ATTACHMENT_BYTES);
        if (!reason) continue;
        const mb = 1024 * 1024;
        setError(
          reason === "unsupported"
            ? t(
                "Cannot attach {name}: this kind of file isn't supported. You can attach pictures, video, audio, PDFs, text, Office files and zip files.",
                { name: file.name },
              )
            : reason === "empty"
              ? t("Cannot attach {name}: the file is empty.", {
                  name: file.name,
                })
              : t("Cannot attach {name}: it is {size} MB, over the {max} MB limit.", {
                  name: file.name,
                  size: Math.ceil(file.size / mb),
                  max: Math.floor(MAX_CHAT_ATTACHMENT_BYTES / mb),
                }),
        );
        return refuse();
      }
      setError(null);
      const added = files.map((file): ComposerAttachment => {
        const mimeType = composerFileMimeType(file);
        const previewUrl = URL.createObjectURL(file);
        objectUrls.current.add(previewUrl);
        return {
          id: crypto.randomUUID(),
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
          pastedText: options?.pastedText,
          markup: options?.markup,
          file:
            mimeType === file.type
              ? file
              : new File([file], file.name, {
                  type: mimeType,
                  lastModified: file.lastModified,
                }),
          previewUrl,
          status: "uploading",
          progress: 0,
        };
      });
      update((all) => [...all, ...added]);
      const replaceId = options?.replaceId;
      if (!replaceId || !onReplaceReference?.(replaceId, added[0]!)) {
        if (replaceId) onRemoveReference(replaceId);
        onInsert(added, options);
      }
      draftRef.current += added.map(attachmentToken).join("");
      if (options?.onUploaded || options?.onAbandoned) {
        batches.current.push({
          ids: added.map((item) => item.id),
          onUploaded: options.onUploaded,
          onAbandoned: options.onAbandoned,
        });
      }
      for (const item of added) void upload(item);
      return added;
    },
    [active, onInsert, onRemoveReference, onReplaceReference, t, update, upload],
  );

  /**
   * Attach a picture the person drew on: one chip (the marked-up copy), with
   * its marks and original riding along. `replaceId` is the chip it takes the
   * place of: the plain picture that was drawn on, or an earlier mark-up.
   */
  const addMarked = React.useCallback(
    (marked: File, markup: ComposerMarkup, replaceId?: string) =>
      addFiles([marked], { markup, replaceId })[0],
    [addFiles],
  );

  const stagedId = React.useCallback(
    (attachment: ChatMessageAttachment) =>
      attachment.composerId ??
      itemsRef.current.find(
        (item) => item.attachment?.driveObjectId === attachment.driveObjectId,
      )?.id ??
      `drive:${attachment.driveObjectId}`,
    [],
  );

  const canStage = React.useCallback(
    (attachments: ChatMessageAttachment[]) => {
      const ids = new Set([
        ...active().map((item) => item.id),
        ...controllers.current.keys(),
        ...attachments.map(stagedId),
      ]);
      if (ids.size <= MAX_CHAT_ATTACHMENTS) return true;
      setError(
        t("You can attach up to {max} files at once.", {
          max: MAX_CHAT_ATTACHMENTS,
        }),
      );
      return false;
    },
    [active, stagedId, t],
  );

  const stage = React.useCallback(
    (attachment: ChatMessageAttachment, insert = true) => {
      if (!canStage([attachment])) return;
      const id = stagedId(attachment);
      const existing = itemsRef.current.find((item) => item.id === id);
      const item: ComposerAttachment = existing ?? {
        id,
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes ?? 0,
        status: "ready",
        progress: 1,
        previewUrl: previewPath(attachment.driveObjectId),
        attachment: { ...attachment, composerId: id },
      };
      if (!existing) update((all) => [...all, item]);
      if (!composerAttachmentIds(draftRef.current).has(id)) {
        if (insert) onInsert([item]);
        draftRef.current += attachmentToken(item);
      }
      setError(null);
      return item;
    },
    [canStage, stagedId, onInsert, previewPath, update],
  );

  // Removing only drops the reference; the file stays registered for undo.
  const remove = React.useCallback(
    (id: string) => onRemoveReference(id),
    [onRemoveReference],
  );

  const preview = React.useCallback(
    (id: string) => {
      const item = itemsRef.current.find((candidate) => candidate.id === id);
      if (!item) return;
      const attachment = item.attachment;
      const url =
        attachment?.downloadUrl ??
        item.previewUrl ??
        (attachment ? previewPath(attachment.driveObjectId) : undefined);
      if (!url) return;
      onPreview?.({
        driveObjectId: attachment?.driveObjectId ?? null,
        filename: item.filename,
        mimeType: attachment?.mimeType ?? item.mimeType,
        downloadUrl: url,
        previewUrl:
          attachment && !url.startsWith("blob:")
            ? previewPath(attachment.driveObjectId)
            : url,
      });
    },
    [onPreview, previewPath],
  );

  const retry = React.useCallback(
    (id: string) => {
      const item = itemsRef.current.find((candidate) => candidate.id === id);
      if (item?.status === "failed") void upload(item);
    },
    [upload],
  );

  const canConsume = React.useCallback(
    (value: string) => composerReadyAttachments(value, itemsRef.current) !== null,
    [],
  );

  const consume = React.useCallback((value = draftRef.current): ChatMessageAttachment[] | null => {
    const ready = composerReadyAttachments(value, itemsRef.current);
    // A stale handler must leave the draft and uploads intact, not send text alone.
    if (ready === null) return null;
    // Uploads still running here belong to files the message doesn't carry;
    // they end now, and whoever waited on them hears so.
    abandonBatches();
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    for (const url of objectUrls.current) URL.revokeObjectURL(url);
    objectUrls.current.clear();
    update(() => []);
    return ready;
  }, [abandonBatches, update]);

  const restore = React.useCallback(
    (restored: ComposerAttachment[], replace = false) => {
      if (replace) {
        setError(null);
        abandonBatches();
        for (const controller of controllers.current.values())
          controller.abort();
        controllers.current.clear();
        for (const url of objectUrls.current) URL.revokeObjectURL(url);
        objectUrls.current.clear();
      }
      update((current) => {
        const combined = new Map(
          (replace ? [] : current).map((item) => [item.id, item]),
        );
        for (const item of restored)
          if (!combined.has(item.id))
            combined.set(item.id, {
              ...item,
              previewUrl: item.attachment
                ? previewPath(item.attachment.driveObjectId)
                : undefined,
            });
        return [...combined.values()];
      });
    },
    [abandonBatches, previewPath, update],
  );

  /**
   * A saved draft coming back: its uploaded files as ready chips again, and
   * a notice naming the ones it couldn't keep (still uploading or failed when
   * the person left), so text that names a file never stands in for one.
   */
  const restoreDraftFiles = React.useCallback(
    (files: readonly ComposerDraftFile[], dropped: readonly string[]) => {
      restore(
        files.map(({ composerId, ...attachment }) => ({
          id: composerId,
          filename: attachment.filename,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes ?? 0,
          status: "ready",
          progress: 1,
          attachment: { ...attachment, composerId },
        })),
      );
      if (dropped.length === 0) return;
      setError(
        dropped.length === 1
          ? t("{name} couldn't be kept with your draft. Attach it again.", { name: dropped[0] })
          : t("{names} couldn't be kept with your draft. Attach them again.", {
              names: dropped.join(", "),
            }),
      );
    },
    [restore, t],
  );

  const ids = composerAttachmentIds(draft);
  const attachments = items.filter((item) => ids.has(item.id));
  // Undo may bring back a removed file after the user has filled its slot.
  const overLimit = attachments.length > MAX_CHAT_ATTACHMENTS;
  const blocked = composerReadyAttachments(draft, items) === null;
  const handleDragOver = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragOver(true);
  };
  const handleDragLeave = (event: React.DragEvent) => {
    if (
      event.relatedTarget instanceof globalThis.Node &&
      event.currentTarget.contains(event.relatedTarget)
    )
      return;
    setDragOver(false);
  };
  const handleDrop = (event: React.DragEvent) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    addFiles(Array.from(event.dataTransfer.files));
  };
  return {
    items,
    attachments,
    blocked,
    error: overLimit
      ? t("You can attach up to {max} files at once.", {
          max: MAX_CHAT_ATTACHMENTS,
        })
      : error,
    fileInputRef,
    addFiles,
    addMarked,
    stage,
    canStage,
    remove,
    preview,
    retry,
    consume,
    canConsume,
    restore,
    restoreDraftFiles,
    dragOver,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
}
