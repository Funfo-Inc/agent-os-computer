"use client";

import { Clapperboard, ImageIcon, Link2, Reply } from "lucide-react";

import { TiktokPostVideo } from "@/components/chat/tiktok-post-video";
import { useT } from "@/lib/i18n";
import { videoFileName } from "@/lib/tiktok/post-settings";
import { cn } from "@/lib/utils";
import { formatUsd, type XPostPreview } from "@/lib/x/post-preview";

/**
 * The body of the approval card for `x_post`: the exact posts as they will
 * appear, each with X's own length count, plus what X will bill. The person is
 * approving public text on a real account, so they see the text itself rather
 * than an argument dump, and a link — which makes a post cost about 13 times
 * more — is called out. A video plays on the card (through the same
 * authorized file relay as the Files viewer) until the approval is decided.
 */
export function XPostApprovalPreview({
  preview,
  apiFetch,
  resolved = false,
}: {
  preview: XPostPreview;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  resolved?: boolean;
}) {
  const t = useT();
  const thread = preview.posts.length > 1;
  const anyLink = preview.posts.some((post) => post.hasLink);
  return (
    <div className="space-y-2">
      {preview.replyTo ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Reply className="size-3" />
          {t("Reply to")}{" "}
          <span className="truncate font-mono text-foreground/80">{preview.replyTo}</span>
        </p>
      ) : null}
      <ol className="space-y-1.5">
        {preview.posts.map((post, index) => (
          <li key={index} className="rounded-lg border bg-background px-3 py-2">
            {thread ? (
              <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {t("Post {n} of {total}", { n: index + 1, total: preview.posts.length })}
              </p>
            ) : null}
            {post.text.trim() ? (
              <p className="whitespace-pre-wrap break-words text-[13px] leading-5">{post.text}</p>
            ) : null}
            {index === 0 && preview.video && !resolved ? (
              <div className={cn(post.text.trim() && "mt-2")}>
                <TiktokPostVideo video={preview.video} apiFetch={apiFetch} />
              </div>
            ) : null}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
              <span className={cn("font-mono", post.tooLong && "font-semibold text-rose-600 dark:text-rose-400")}>
                {post.length} / {post.max.toLocaleString("en-US")}
              </span>
              {post.hasLink ? (
                <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <Link2 className="size-3" />
                  {t("Contains a link")}
                </span>
              ) : null}
              {index === 0 && preview.images.length > 0 ? (
                <span className="flex items-center gap-1">
                  <ImageIcon className="size-3" />
                  {t("{n} images", { n: preview.images.length })}
                </span>
              ) : null}
              {/* The player names the file while it shows; once decided, only the name stays. */}
              {index === 0 && preview.video && resolved ? (
                <span className="flex min-w-0 items-center gap-1">
                  <Clapperboard className="size-3 shrink-0" />
                  <span className="min-w-0 truncate">{videoFileName(preview.video)}</span>
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-muted-foreground">
        {t("X bills about {amount} to the account's developer credits.", {
          amount: formatUsd(preview.estimatedCostUsd),
        })}{" "}
        {anyLink ? t("A post with a link costs $0.20 instead of $0.015.") : null}
      </p>
    </div>
  );
}
