"use client";

import { BarChart3, FileText, Globe, ImageIcon, Link2, PencilLine, Users, Video } from "lucide-react";

import { useT } from "@/lib/i18n";
import {
  LINKEDIN_MAX_COMMENTARY,
  type LinkedinAttachmentPreview,
  type LinkedinPostPreview,
} from "@/lib/linkedin/post-preview";
import { cn } from "@/lib/utils";

/**
 * The body of the approval card for `linkedin_post` / `linkedin_edit_post`:
 * the post as it will read under the person's own name — with the feed's
 * "…see more" fold marked, who can see it, and what it carries — instead of
 * an argument dump. LinkedIn's rule for AI tools is that the member is
 * involved and can change a generated post before it goes out; the footer
 * says how (decline and tell the agent).
 */
export function LinkedinPostApprovalPreview({ preview }: { preview: LinkedinPostPreview }) {
  const t = useT();
  const shown = preview.foldAt === null ? preview.text : preview.text.slice(0, preview.foldAt);
  const folded = preview.foldAt === null ? "" : preview.text.slice(preview.foldAt);
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        {preview.mode === "edit" ? (
          <>
            <PencilLine className="size-3 shrink-0" />
            <span className="shrink-0 whitespace-nowrap">{t("Replaces the text of")}</span>
            {preview.target?.startsWith("https://") ? (
              <a
                href={preview.target}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 truncate font-mono text-foreground/80 underline-offset-2 hover:underline"
              >
                {preview.target}
              </a>
            ) : (
              <span className="min-w-0 truncate font-mono text-foreground/80">{preview.target}</span>
            )}
          </>
        ) : preview.visibility === "CONNECTIONS" ? (
          <>
            <Users className="size-3" />
            {t("Posts on your LinkedIn profile · connections only")}
          </>
        ) : (
          <>
            <Globe className="size-3" />
            {t("Posts on your LinkedIn profile · anyone can see it")}
          </>
        )}
      </p>
      <div className="rounded-lg border bg-background px-3 py-2">
        <p className="whitespace-pre-wrap break-words text-[13px] leading-5">
          {shown}
          {folded ? (
            <>
              <span
                className="mx-1 rounded bg-muted px-1 text-[10px] font-medium text-muted-foreground"
                title={t("LinkedIn's feed shows about this much before “…see more”.")}
              >
                {t("…see more")}
              </span>
              <span className="text-foreground/60">{folded}</span>
            </>
          ) : null}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
          <span className={cn("font-mono", preview.tooLong && "font-semibold text-rose-600 dark:text-rose-400")}>
            {preview.length.toLocaleString("en-US")} / {LINKEDIN_MAX_COMMENTARY.toLocaleString("en-US")}
          </span>
          {preview.attachment ? <AttachmentLine attachment={preview.attachment} /> : null}
        </div>
      </div>
      {preview.attachment?.type === "poll" ? (
        <ul className="space-y-1 rounded-lg border bg-background px-3 py-2 text-[12px]">
          <li className="font-medium">{preview.attachment.question}</li>
          {preview.attachment.options.map((option) => (
            <li key={option} className="rounded border px-2 py-0.5 text-muted-foreground">
              {option}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-[11px] text-muted-foreground">
        {t("Drafted by the agent, published under your name. To change it, decline and tell the agent what to change.")}
      </p>
    </div>
  );
}

function AttachmentLine({ attachment }: { attachment: LinkedinAttachmentPreview }) {
  const t = useT();
  switch (attachment.type) {
    case "images":
      return (
        <span className="flex items-center gap-1" title={attachment.paths.join("\n")}>
          <ImageIcon className="size-3" />
          {attachment.paths.length === 1 ? t("1 image") : t("{n} images", { n: attachment.paths.length })}
        </span>
      );
    case "document":
      return (
        <span className="flex min-w-0 items-center gap-1" title={attachment.path}>
          <FileText className="size-3" />
          <span className="truncate">{attachment.title || attachment.path}</span>
        </span>
      );
    case "video":
      return (
        <span className="flex min-w-0 items-center gap-1" title={attachment.path}>
          <Video className="size-3" />
          <span className="truncate">{attachment.title || attachment.path}</span>
        </span>
      );
    case "link":
      return (
        <span className="flex min-w-0 items-center gap-1" title={attachment.url}>
          <Link2 className="size-3" />
          <span className="truncate">{attachment.title || attachment.url}</span>
        </span>
      );
    case "poll":
      return (
        <span className="flex items-center gap-1">
          <BarChart3 className="size-3" />
          {t("Poll · {n} answers", { n: attachment.options.length })}
        </span>
      );
  }
}
