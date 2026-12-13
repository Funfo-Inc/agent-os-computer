"use client";

import * as React from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Measure rendered height, including markdown blocks and narrow-screen wraps. */
export function ExpandableDispatchMessage({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const t = useT();
  const id = React.useId();
  const content = React.useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [overflowing, setOverflowing] = React.useState(false);
  React.useEffect(() => {
    const node = content.current;
    if (!node) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
      setOverflowing(node.getBoundingClientRect().height > lineHeight * 6 + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="text-[13px] leading-relaxed">
      <div
        id={id}
        className="overflow-hidden"
        style={{ maxHeight: expanded ? undefined : "6lh" }}
      >
        <div ref={content} className={cn("flow-root break-words", className)}>
          {children}
        </div>
      </div>
      {overflowing && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
          className="mt-1 py-0.5 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:underline [@media(pointer:coarse)]:min-h-11"
        >
          {expanded ? t("Show less") : t("Show more")}
        </button>
      )}
    </div>
  );
}
