"use client";

import { Quote, X } from "lucide-react";
import type { SelectionQuote } from "@/lib/discussion/selection-quotes";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The same cited context in the draft and the sent message. */
export function SelectionQuoteCard({ quote, onRemove }: {
  quote: Pick<SelectionQuote, "text" | "position">;
  onRemove?: () => void;
}) {
  const t = useT();
  const position = quote.position;
  const location = !position ? null : position.kind === "section" ? position.heading
    : position.end && position.end > position.start
      ? t(position.kind === "slide" ? "Slides {from}–{to}" : "Pages {from}–{to}", { from: position.start, to: position.end })
      : position.kind === "slide" ? t("Slide {number}", { number: position.start }) : t("Page {n}", { n: position.start });
  return (
    <blockquote
      data-composer-selection={onRemove ? "" : undefined}
      data-selection-quote=""
      className="flex min-w-0 items-start gap-2.5 rounded-xl border border-border/50 bg-muted/30 px-3 py-2.5"
    >
      <Quote aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-muted-foreground/60" />
      <div className="min-w-0 flex-1">
        {location && <div data-selection-position="" className="mb-0.5 truncate text-[11px] font-medium leading-5 text-muted-foreground" title={location}>{location}</div>}
        <p className={cn(
          "whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90",
          onRemove ? "line-clamp-3" : "max-h-48 overflow-y-auto",
        )}>
          {quote.text}
        </p>
      </div>
      {onRemove && (
        <button
          type="button"
          aria-label={t("Remove selected text")}
          title={t("Remove selected text")}
          onClick={onRemove}
          className="-mr-1 flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      )}
    </blockquote>
  );
}
