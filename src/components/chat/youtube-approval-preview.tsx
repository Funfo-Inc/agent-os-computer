"use client";

import {
  Bot,
  CalendarClock,
  EyeOff,
  Film,
  Globe,
  ImageIcon,
  Link2,
  ListVideo,
  Lock,
  MessageSquareReply,
  PencilLine,
  ShieldAlert,
  Trash2,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";

import { useT } from "@/lib/i18n";
import {
  YOUTUBE_MAX_DESCRIPTION_BYTES,
  YOUTUBE_MAX_TITLE,
  fileName,
  type YoutubeApprovalPreview,
  type YoutubeUploadPreview,
} from "@/lib/youtube/approval-preview";
import { cn } from "@/lib/utils";

/**
 * The body of the approval card for the YouTube write tools: the upload as the
 * channel will show it — title, description, who can watch and when, the two
 * settings YouTube requires a person to decide (audience and the AI label) —
 * or an edit's changes, a reply under the comment it answers, a moderation
 * action, a deletion. The footer says how to change it (decline and tell the
 * agent), the same as the X and LinkedIn cards.
 */
export function YoutubeApprovalPreview({ preview }: { preview: YoutubeApprovalPreview }) {
  const t = useT();
  switch (preview.kind) {
    case "upload":
      return <UploadPreview preview={preview} />;
    case "update":
      return (
        <div className="space-y-2">
          <Header icon={<PencilLine className="size-3 shrink-0" />}>
            <span className="shrink-0">{t("Changes this video:")}</span>
            <span className="min-w-0 truncate font-mono text-foreground/80">{preview.video}</span>
          </Header>
          <dl className="space-y-1 rounded-lg border bg-background px-3 py-2 text-[12px]">
            {preview.changes.map((change) => (
              <div key={change.field} className="grid grid-cols-[7rem_1fr] gap-2">
                <dt className="text-muted-foreground">{t(FIELD_LABELS[change.field] ?? change.field)}</dt>
                <dd className="whitespace-pre-wrap break-words">{changeValue(change.field, change.value, t)}</dd>
              </div>
            ))}
          </dl>
          <Footer />
        </div>
      );
    case "reply":
      return (
        <div className="space-y-2">
          <Header icon={<MessageSquareReply className="size-3 shrink-0" />}>
            {t("Replies as your channel")}
          </Header>
          {preview.replyingTo ? (
            <blockquote className="rounded-lg border-l-2 bg-muted/40 px-3 py-1.5 text-[12px] text-muted-foreground">
              {preview.author ? <span className="mb-0.5 block font-medium text-foreground/80">{preview.author}</span> : null}
              <span className="whitespace-pre-wrap break-words">{preview.replyingTo}</span>
            </blockquote>
          ) : null}
          <div className="rounded-lg border bg-background px-3 py-2">
            <p className="whitespace-pre-wrap break-words text-[13px] leading-5">{preview.text}</p>
          </div>
          <Footer />
        </div>
      );
    case "moderate":
      return (
        <div className="space-y-2">
          <Header icon={<ShieldAlert className="size-3 shrink-0" />}>
            {preview.action === "publish"
              ? t("Publishes {n} comments on your channel", { n: preview.count })
              : preview.action === "hold"
                ? t("Holds {n} comments for review", { n: preview.count })
                : t("Removes {n} comments from your channel", { n: preview.count })}
          </Header>
          {preview.banAuthor ? (
            <p className="text-[12px] text-rose-700 dark:text-rose-300">
              {t("Also hides their authors' future comments on your channel.")}
            </p>
          ) : null}
          {preview.reason ? <p className="text-[12px]">{preview.reason}</p> : null}
        </div>
      );
    case "delete":
      return (
        <div className="space-y-2">
          <Header icon={<Trash2 className="size-3 shrink-0" />}>
            <span className="shrink-0">{t("Deletes this video:")}</span>
            <span className="min-w-0 truncate font-medium text-foreground/80">{preview.title ?? preview.video}</span>
          </Header>
          {preview.reason ? <p className="text-[12px]">{preview.reason}</p> : null}
          <p className="text-[11px] text-rose-700 dark:text-rose-300">
            {t("This can't be undone: its views and comments go with it. Making it private keeps them.")}
          </p>
        </div>
      );
  }
}

const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  description: "Description",
  tags: "Tags",
  category: "Category",
  privacy: "Who can watch",
  publish_at: "Goes public",
  made_for_kids: "Made for kids",
  contains_synthetic_media: "AI label",
  thumbnail: "Thumbnail",
  language: "Language",
};

function changeValue(field: string, value: string, t: ReturnType<typeof useT>): string {
  if (field === "made_for_kids") return value === "true" ? t("Yes, made for kids") : t("No, not made for kids");
  if (field === "contains_synthetic_media") {
    return value === "true" ? t("Labeled as altered or synthetic") : t("No AI label");
  }
  if (field === "privacy") return t(PRIVACY_LABELS[value as keyof typeof PRIVACY_LABELS] ?? value);
  if (field === "publish_at") return formatWhen(value);
  if (field === "thumbnail") return fileName(value);
  return value;
}

const PRIVACY_LABELS = {
  public: "Public — anyone can watch",
  unlisted: "Unlisted — only people with the link",
  private: "Private — only you",
} as const;

function formatWhen(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function Header({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{icon}{children}</p>;
}

function Footer() {
  const t = useT();
  return (
    <p className="text-[11px] text-muted-foreground">
      {t("Drafted by the agent, published on your channel. To change it, decline and tell the agent what to change.")}
    </p>
  );
}

function UploadPreview({ preview }: { preview: YoutubeUploadPreview }) {
  const t = useT();
  const privacy =
    preview.privacy === "scheduled" ? (
      <>
        <CalendarClock className="size-3 shrink-0" />
        {t("Private until {when}, then public", { when: formatWhen(preview.publishAt ?? "") })}
      </>
    ) : preview.privacy === "public" ? (
      <>
        <Globe className="size-3 shrink-0" />
        {t(PRIVACY_LABELS.public)}
      </>
    ) : preview.privacy === "unlisted" ? (
      <>
        <Link2 className="size-3 shrink-0" />
        {t(PRIVACY_LABELS.unlisted)}
      </>
    ) : (
      <>
        <Lock className="size-3 shrink-0" />
        {t(PRIVACY_LABELS.private)}
      </>
    );
  return (
    <div className="space-y-2">
      <Header icon={<Film className="size-3 shrink-0" />}>{t("Uploads to your YouTube channel")}</Header>
      <div className="rounded-lg border bg-background px-3 py-2">
        <p className="break-words text-[14px] font-semibold leading-5">{preview.title}</p>
        <p className={cn("mt-0.5 font-mono text-[10.5px] text-muted-foreground", preview.titleTooLong && "font-semibold text-rose-600 dark:text-rose-400")}>
          {preview.titleLength} / {YOUTUBE_MAX_TITLE}
        </p>
        {preview.description ? (
          <p className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[12px] leading-5 text-foreground/80">
            {preview.description}
          </p>
        ) : null}
        {preview.descriptionBytes > YOUTUBE_MAX_DESCRIPTION_BYTES * 0.8 ? (
          <p className={cn("mt-0.5 font-mono text-[10.5px] text-muted-foreground", preview.descriptionTooLong && "font-semibold text-rose-600 dark:text-rose-400")}>
            {t("{n} / 5,000 bytes", { n: preview.descriptionBytes.toLocaleString("en-US") })}
          </p>
        ) : null}
        {preview.tags.length ? (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {preview.tags.map((tag) => (
              <span key={tag} className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                {tag}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <ul className="grid gap-1 text-[11.5px] text-muted-foreground sm:grid-cols-2">
        <li className="flex items-center gap-1.5">{privacy}</li>
        <li className="flex min-w-0 items-center gap-1.5" title={preview.file}>
          <Film className="size-3 shrink-0" />
          <span className="truncate">{fileName(preview.file)}</span>
        </li>
        <li className={cn("flex items-center gap-1.5", preview.madeForKids === null && "text-rose-600 dark:text-rose-400")}>
          <Users className="size-3 shrink-0" />
          {preview.madeForKids === null
            ? t("Audience not set")
            : preview.madeForKids
              ? t("Yes, made for kids")
              : t("No, not made for kids")}
        </li>
        <li className={cn("flex items-center gap-1.5", preview.synthetic === null && "text-rose-600 dark:text-rose-400")}>
          <Bot className="size-3 shrink-0" />
          {preview.synthetic === null
            ? t("AI label not set")
            : preview.synthetic
              ? t("Labeled as altered or synthetic")
              : t("No AI label")}
        </li>
        <li className="flex min-w-0 items-center gap-1.5" title={preview.thumbnail ?? undefined}>
          <ImageIcon className="size-3 shrink-0" />
          <span className="truncate">
            {preview.thumbnail ? fileName(preview.thumbnail) : t("Thumbnail: a frame YouTube picks")}
          </span>
        </li>
        <li className="flex items-center gap-1.5">
          <ListVideo className="size-3 shrink-0" />
          <span className="truncate">{t(preview.category)}</span>
        </li>
        {preview.playlistId ? (
          <li className="flex min-w-0 items-center gap-1.5">
            <ListVideo className="size-3 shrink-0" />
            <span className="truncate">{t("Added to playlist {id}", { id: preview.playlistId })}</span>
          </li>
        ) : null}
        {!preview.notifySubscribers ? (
          <li className="flex items-center gap-1.5">
            <EyeOff className="size-3 shrink-0" />
            {t("Subscribers aren't notified")}
          </li>
        ) : null}
      </ul>
      <Footer />
    </div>
  );
}
