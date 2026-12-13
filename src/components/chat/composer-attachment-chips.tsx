"use client";

import { FileText, ImageIcon, Loader2, PenLine, RotateCcw, TextCursorInput, X } from "lucide-react";
import * as React from "react";
import { useImageMarkup } from "./image-markup-context";
import {
  isComposerImage,
  type ComposerAttachment,
} from "./use-composer-attachments";
import { useT } from "@/lib/i18n";

export type ComposerAttachmentActions = {
  items: ComposerAttachment[];
  preview: (id: string) => void;
  retry: (id: string) => void;
  remove: (id: string) => void;
  insertAsText?: (id: string) => void;
};
export const ComposerAttachmentContext =
  React.createContext<ComposerAttachmentActions>({
    items: [],
    preview: () => {},
    retry: () => {},
    remove: () => {},
  });

function pastedTextExcerpt(pastedText: string | undefined): string | null {
  if (pastedText === undefined) return null;
  const text = pastedText.replace(/\s+/g, " ").trim();
  // Count visible characters so Japanese and compound emoji aren't cut apart.
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let preview = "";
  let count = 0;
  for (const { segment } of segments.segment(text)) {
    if (count++ === 30) return `${preview.trimEnd()}…`;
    preview += segment;
  }
  return preview;
}

/**
 * A picture's thumbnail, or a picture icon when it doesn't load. A file put
 * back from a saved draft or a queued message has only its server preview,
 * which can fail (the file was deleted, the connection dropped, or the
 * composer preview page, which has no Drive behind it): a broken image with
 * its name cut off reads as a fault, the icon as the picture it is.
 */
function Thumbnail({
  src,
  alt,
  className,
  iconClassName,
}: {
  src: string;
  alt: string;
  className: string;
  iconClassName: string;
}) {
  const [brokenSrc, setBrokenSrc] = React.useState<string | null>(null);
  if (brokenSrc === src) return <ImageIcon className={iconClassName} aria-hidden />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className={className} onError={() => setBrokenSrc(src)} />
  );
}

export function ComposerAttachmentChip({
  id,
  filename,
}: {
  id: string;
  filename: string;
}) {
  const t = useT();
  const actions = React.useContext(ComposerAttachmentContext);
  const item = actions.items.find((candidate) => candidate.id === id);
  const failed = item?.status === "failed";
  const excerpt = pastedTextExcerpt(item?.pastedText);
  const label =
    excerpt === null
      ? (item?.filename ?? filename)
      : (excerpt || t("Pasted text"));
  const thumbnail =
    item && isComposerImage(item)
      ? (item.attachment?.downloadUrl ?? item.previewUrl)
      : undefined;
  return (
    <span
      className="agent-os-attachment-chip"
      data-status={item?.status ?? "missing"}
      contentEditable={false}
    >
      <button
        type="button"
        className="agent-os-attachment-chip__preview"
        disabled={!item}
        title={item?.error ?? label}
        aria-label={t("Preview {name}", { name: label })}
        onClick={() => actions.preview(id)}
      >
        {item?.status === "uploading" ? (
          <Loader2 className="size-3 animate-spin" />
        ) : thumbnail ? (
          <Thumbnail
            src={thumbnail}
            alt=""
            className="agent-os-attachment-chip__thumb"
            iconClassName="size-3"
          />
        ) : (
          <FileText className="size-3" />
        )}
        <span className="truncate">{label}</span>
        {item?.status === "uploading" ? (
          <span className="tabular-nums text-muted-foreground">
            {Math.floor(item.progress * 100)}%
          </span>
        ) : null}
        {!item ? <span>{t("Attach again")}</span> : null}
        {failed ? (
          <span className="text-destructive">
            {t(item?.file ? "Upload failed" : "Attach again")}
          </span>
        ) : null}
      </button>
      {item?.pastedText !== undefined && actions.insertAsText ? (
        <button
          type="button"
          className="agent-os-attachment-chip__action"
          title={t("Insert as text")}
          aria-label={t("Insert as text")}
          onClick={() => actions.insertAsText?.(id)}
        >
          <TextCursorInput className="size-3" />
        </button>
      ) : null}
      {failed && item?.file ? (
        <button
          type="button"
          className="agent-os-attachment-chip__action"
          aria-label={t("Retry upload for {name}", { name: label })}
          onClick={() => actions.retry(id)}
        >
          <RotateCcw className="size-3" />
        </button>
      ) : null}
      <button
        type="button"
        className="agent-os-attachment-chip__action"
        aria-label={t("Remove {name}", { name: label })}
        onClick={() => actions.remove(id)}
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

export function ComposerImageTray({
  images,
}: {
  images: ComposerAttachment[];
}) {
  const actions = React.useContext(ComposerAttachmentContext);
  const markup = useImageMarkup();
  const t = useT();
  if (!images.length) return null;
  return (
    <div
      className="flex flex-wrap gap-2 px-3 pt-3 pb-1"
      aria-label={t("Image attachments")}
    >
      {images.map((item) => (
        <div
          key={item.id}
          className="relative size-16 shrink-0 overflow-hidden rounded-lg border bg-muted"
          data-attachment-id={item.id}
        >
          <button
            type="button"
            className="size-full cursor-zoom-in"
            onClick={() => actions.preview(item.id)}
            aria-label={t("Preview {name}", { name: item.filename })}
            title={item.error ?? item.filename}
          >
            {/* Local URLs give immediate feedback, before the upload has completed. */}
            {item.attachment?.downloadUrl || item.previewUrl ? (
              <Thumbnail
                src={(item.attachment?.downloadUrl || item.previewUrl)!}
                alt={item.filename}
                className="size-full object-cover"
                iconClassName="mx-auto size-5 text-muted-foreground"
              />
            ) : (
              <FileText className="mx-auto size-5 text-muted-foreground" />
            )}
          </button>
          <button
            type="button"
            className="absolute right-0.5 top-0.5 rounded-full border bg-background/90 p-0.5"
            aria-label={t("Remove {name}", { name: item.filename })}
            onClick={() => actions.remove(item.id)}
          >
            <X className="size-3" />
          </button>
          {markup?.canMarkUp(item) && item.status === "ready" ? (
            <button
              type="button"
              className="absolute bottom-0.5 right-0.5 rounded-full border bg-background/90 p-0.5"
              aria-label={t(item.markup ? "Change the marks on {name}" : "Mark up {name}", {
                name: item.filename,
              })}
              title={t(item.markup ? "Change marks" : "Mark up")}
              onClick={() => markup.open({ kind: "composer", id: item.id })}
            >
              <PenLine className="size-3" />
            </button>
          ) : null}
          {item.status === "uploading" ? (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/90 text-center text-[10px] tabular-nums">
              {Math.floor(item.progress * 100)}%
            </span>
          ) : null}
          {item.status === "failed" && !item.file ? (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/95 text-center text-[10px] text-destructive">
              {t("Attach again")}
            </span>
          ) : item.status === "failed" ? (
            <button
              type="button"
              title={item.error}
              aria-label={t("Retry upload for {name}", { name: item.filename })}
              className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-background/95 py-0.5 text-[10px] text-destructive"
              onClick={() => actions.retry(item.id)}
            >
              <RotateCcw className="size-3" />
              {t("Retry")}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
