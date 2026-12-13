"use client";

import { ChevronDown, FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useLocale } from "@/lib/i18n";
import { mentionsToPlainText } from "@/lib/projects/mentions";

/** A readable preview of a long user message, with the complete text on demand. */
export function DiscussionTextBlock({ text, children }: { text: string; children: ReactNode }) {
  const { t, locale } = useLocale();
  const plainText = mentionsToPlainText(text);
  const count = new Intl.NumberFormat(locale).format(Array.from(plainText).length);
  return (
    <details
      data-discussion-text-block
      className="group/text-block min-w-0 overflow-hidden rounded-xl border border-border/60 bg-muted/25"
      onToggle={(event) => {
        const block = event.currentTarget;
        if (!block.open) return;
        // The conversation follows its bottom as content grows. Bring the
        // opened block back into view after that resize so its header stays reachable.
        requestAnimationFrame(() => {
          if (block.isConnected && block.open) block.scrollIntoView({ block: "nearest" });
        });
      }}
    >
      <summary className="cursor-pointer list-none rounded-xl px-3 py-2.5 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2 text-xs leading-5 text-muted-foreground">
          <FileText aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="font-medium text-foreground/80">{t("Text block")}</span>
          <span className="min-w-0 truncate">{t("{count} characters", { count })}</span>
          <ChevronDown aria-hidden="true" className="ml-auto size-3.5 shrink-0 transition-transform group-open/text-block:rotate-180" />
        </span>
        <span className="mt-1.5 line-clamp-2 text-sm leading-6 text-foreground/80 [overflow-wrap:anywhere] group-open/text-block:hidden">
          {plainText.slice(0, 300)}
        </span>
        <span className="mt-1.5 block text-[11px] leading-5 text-muted-foreground">
          <span className="group-open/text-block:hidden">{t("Show more")}</span>
          <span className="hidden group-open/text-block:inline">{t("Show less")}</span>
        </span>
      </summary>
      <div tabIndex={0} role="region" aria-label={t("Text block")} className="max-h-80 overflow-y-auto overscroll-contain border-t border-border/50 px-3 py-2.5 [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        {children}
      </div>
    </details>
  );
}
