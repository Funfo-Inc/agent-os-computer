"use client";

import { ChevronDown } from "lucide-react";
import * as React from "react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const COLLAPSED_LINES = 8;
/**
 * Fold only when that hides at least four more lines: a button that reveals
 * one or two lines costs the reader more than it saves.
 */
const EXTRA_LINES_TO_FOLD = 4;

/**
 * A long group message, Slack-style: the first eight lines fade out above a
 * "Show more" that expands the message in place. It stays an ordinary message,
 * not a card — unlike the pasted-document text block (`DiscussionTextBlock`)
 * the plain-text discussions use — because a note addressed to someone should
 * read like one.
 *
 * Whether to fold is measured, not guessed from the character count: the same
 * text is four lines in the wide feed and twenty in the thread panel. The feed
 * never re-pins to its bottom as content grows (`overflow-anchor: none`, and it
 * only jumps on a new message), so expanding grows the message downward from
 * where the reader already is.
 */
export function CollapsibleMessageBody({ children }: { children: React.ReactNode }) {
  const t = useT();
  const regionId = React.useId();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const [foldable, setFoldable] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  // Measured before paint so a long message never flashes at full height, then
  // re-measured as the column resizes (thread panel, window) or images load.
  React.useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight);
      setFoldable(content.offsetHeight > (COLLAPSED_LINES + EXTRA_LINES_TO_FOLD) * lineHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const collapsed = foldable && !expanded;
  return (
    <div ref={rootRef}>
      <div
        id={regionId}
        style={collapsed ? { maxHeight: `${COLLAPSED_LINES}lh` } : undefined}
        className={cn(
          collapsed &&
            "overflow-hidden [mask-image:linear-gradient(to_bottom,black_calc(100%-3rem),transparent)]",
        )}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {foldable && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={regionId}
          onClick={() => {
            setExpanded(!expanded);
            // "Show less" sits at the end of a message that may be taller than
            // the viewport; once it shrinks, bring its start back into view
            // instead of leaving the reader past it.
            if (expanded)
              requestAnimationFrame(() =>
                rootRef.current?.scrollIntoView({ block: "nearest" }),
              );
          }}
          className="mt-1 inline-flex items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? t("Show less") : t("Show more")}
          <ChevronDown
            aria-hidden="true"
            className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
          />
        </button>
      )}
    </div>
  );
}
