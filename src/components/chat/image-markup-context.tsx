"use client";

import * as React from "react";

import {
  ImageMarkupDialog,
  type ImageMarkupResult,
  type ImageMarkupSource,
} from "./image-markup-dialog";
import {
  isComposerImage,
  type ComposerAttachment,
  type ComposerMarkup,
} from "./use-composer-attachments";
import { useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import {
  isMarkableImageMime,
  markableMimeFromPath,
  markedUpFilenames,
  type ImageMarkupOriginal,
} from "@/lib/chat/image-markup";
import type { MarkupStroke } from "@/lib/chat/image-markup-geometry";

/** A picture someone asked to draw on, named by where it was found. */
export type ImageMarkupRequest =
  /** A `gpt_image_generate` result card: its serving path and its file in the agent's workspace. */
  | { kind: "generated"; src: string; workspacePath: string | null }
  /** A chat attachment, from a message bubble or its preview. */
  | { kind: "attachment"; driveObjectId: string; filename: string; mimeType: string }
  /** A chip in the composer, by its composer id. */
  | { kind: "composer"; id: string };

export type ImageMarkupApi = {
  open: (request: ImageMarkupRequest) => void;
  /** Whether a chip in the composer can be drawn on right now. */
  canMarkUp: (item: ComposerAttachment) => boolean;
};

/**
 * Present wherever a composer can take the result: the thread and the new-chat
 * hub. A card or bubble rendered anywhere else (a shared read-only view, a
 * feed card) finds null and shows no "Mark up" button.
 */
export const ImageMarkupContext = React.createContext<ImageMarkupApi | null>(null);

export function useImageMarkup(): ImageMarkupApi | null {
  return React.useContext(ImageMarkupContext);
}

type Session = {
  key: number;
  source: ImageMarkupSource;
  /** The original's name and type: the new files are named after it. */
  filename: string;
  mimeType: string;
  /** Null when the original lives nowhere a tool can read yet: its bytes get uploaded. */
  original: ImageMarkupOriginal | null;
  initialStrokes?: MarkupStroke[];
  replaceId?: string;
};

type Files = {
  items: ComposerAttachment[];
  attachments: ComposerAttachment[];
  addFiles: (files: File[], options?: { replaceId?: string }) => ComposerAttachment[];
  addMarked: (
    marked: File,
    markup: ComposerMarkup,
    replaceId?: string,
  ) => ComposerAttachment | undefined;
};

function canMarkUpItem(item: ComposerAttachment): boolean {
  if (!isComposerImage(item)) return false;
  // A mark-up made here can always be changed: its original is in memory.
  if (item.markup) return true;
  return (
    item.status === "ready" &&
    Boolean(item.attachment) &&
    isMarkableImageMime(item.attachment?.mimeType ?? item.mimeType)
  );
}

/**
 * Owns one mark-up at a time for a composer: which picture is open in the
 * dialog, and what happens when the person is done (the marked-up copy takes
 * its place among the composer's attachments).
 */
export function useImageMarkupSession(files: Files, onAdded: () => void) {
  const workspaceSlug = useWorkspaceSlug();
  const [session, setSession] = React.useState<Session | null>(null);
  // Also remember flattened copies from very large images, which have no
  // separate marks file. Retain ids so editor undo restores the hint too.
  const [markedCopyIds, setMarkedCopyIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const filesRef = React.useRef(files);
  React.useLayoutEffect(() => {
    filesRef.current = files;
  }, [files]);
  const nextKey = React.useRef(0);

  const open = React.useCallback(
    (request: ImageMarkupRequest) => {
      const attachmentUrl = (driveObjectId: string) =>
        workspaceApiPath(
          workspaceSlug,
          `/api/chat/attachments/${encodeURIComponent(driveObjectId)}/preview`,
        );
      const start = (next: Omit<Session, "key">) =>
        setSession({ ...next, key: ++nextKey.current });

      const fromComposer = (item: ComposerAttachment) => {
        if (!canMarkUpItem(item)) return;
        if (item.markup) {
          const { session: saved, original } = item.markup;
          start({
            source: { blob: saved.original },
            filename: saved.filename,
            mimeType: saved.mimeType,
            original: original.kind === "file" ? null : original,
            initialStrokes: saved.strokes,
            replaceId: item.id,
          });
          return;
        }
        const attachment = item.attachment!;
        start({
          // The local file only when it is what was uploaded: an iPhone HEIC
          // is stored as a JPEG, and the marks have to fit the stored one.
          source:
            item.file && item.file.type === attachment.mimeType
              ? { blob: item.file }
              : { url: attachmentUrl(attachment.driveObjectId) },
          filename: attachment.filename,
          mimeType: attachment.mimeType,
          original: {
            kind: "attachment",
            driveObjectId: attachment.driveObjectId,
            filename: attachment.filename,
          },
          replaceId: item.id,
        });
      };

      if (request.kind === "composer") {
        const item = filesRef.current.items.find((candidate) => candidate.id === request.id);
        if (item) fromComposer(item);
        return;
      }
      if (request.kind === "attachment") {
        // The same file as a chip in the composer: draw on that chip, so the
        // message doesn't end up carrying the picture twice.
        const staged = filesRef.current.attachments.find(
          (item) => item.attachment?.driveObjectId === request.driveObjectId,
        );
        if (staged) return fromComposer(staged);
        if (!isMarkableImageMime(request.mimeType)) return;
        start({
          source: { url: attachmentUrl(request.driveObjectId) },
          filename: request.filename,
          mimeType: request.mimeType.trim().toLowerCase(),
          original: {
            kind: "attachment",
            driveObjectId: request.driveObjectId,
            filename: request.filename,
          },
        });
        return;
      }
      const mimeType =
        markableMimeFromPath(request.workspacePath ?? "") ?? markableMimeFromPath(request.src);
      if (!mimeType) return;
      const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.slice("image/".length);
      start({
        // The serving route redirects to storage, whose pixels a canvas may
        // not read; `bytes=1` asks it to send them itself.
        source: {
          url: request.src.startsWith("/api/browser-screenshots/")
            ? `${request.src}${request.src.includes("?") ? "&" : "?"}bytes=1`
            : request.src,
        },
        filename: request.workspacePath?.split("/").pop() || `image.${extension}`,
        mimeType,
        original: request.workspacePath
          ? { kind: "workspace", path: request.workspacePath }
          : null,
      });
    },
    [workspaceSlug],
  );

  const done = React.useCallback(
    (result: ImageMarkupResult) => {
      if (!session) return;
      const current = filesRef.current;
      const names = markedUpFilenames(session.filename, session.mimeType);
      const marked = new File([result.marked], names.marked, { type: names.markedMimeType });
      let added: ComposerAttachment | undefined;
      if (result.marks) {
        added = current.addMarked(
          marked,
          {
            marksFile: new File([result.marks], names.marks, { type: "image/png" }),
            original:
              session.original ??
              {
                kind: "file",
                file: new File([result.original], session.filename, { type: session.mimeType }),
              },
            session: {
              original: result.original,
              filename: session.filename,
              mimeType: session.mimeType,
              strokes: result.strokes,
            },
          },
          session.replaceId,
        );
      } else {
        // Too large for a marks overlay: the marked-up copy alone still shows
        // a model where the person means.
        [added] = current.addFiles([marked], { replaceId: session.replaceId });
      }
      if (added) {
        const id = added.id;
        setMarkedCopyIds((ids) => new Set([...ids, id]));
      }
      setSession(null);
    },
    [session],
  );

  const api = React.useMemo<ImageMarkupApi>(
    () => ({ open, canMarkUp: canMarkUpItem }),
    [open],
  );

  const dialog = session ? (
    <ImageMarkupDialog
      key={session.key}
      source={session.source}
      markedMimeType={markedUpFilenames(session.filename, session.mimeType).markedMimeType}
      initialStrokes={session.initialStrokes}
      onDone={done}
      onAdded={onAdded}
      onClose={() => setSession(null)}
    />
  ) : null;

  const hasMarkedImage = files.attachments.some(
    (item) => markedCopyIds.has(item.id) || item.markup || item.attachment?.markup,
  );
  return { api, dialog, hasMarkedImage };
}
