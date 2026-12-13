"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import type { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * What an agent says it does, under its name: three lines, and the rest behind
 * "Show more". Shared by the agent's chat page and the Inbox's invitation to
 * clone it.
 */
export function AgentDescription({ description, t }: { description: string; t: ReturnType<typeof useT> }) {
  const id = React.useId();
  const textRef = React.useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [overflowing, setOverflowing] = React.useState(false);

  React.useEffect(() => {
    const text = textRef.current;
    if (!text) return;
    // Compare with three lines even when expanded, so the collapse control
    // remains available. Re-measure when the available width changes.
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight);
      setOverflowing(text.scrollHeight > lineHeight * 3 + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    return () => observer.disconnect();
  }, [description]);

  return (
    <div className="mt-3 w-full max-w-xl">
      <p
        id={id}
        ref={textRef}
        className={cn(
          "whitespace-pre-line break-words text-balance text-sm leading-6 text-muted-foreground",
          !expanded && "line-clamp-3",
        )}
      >
        {description}
      </p>
      {overflowing && (
        <Button
          size="xs"
          variant="ghost"
          className="mt-1 text-muted-foreground"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? "Show less" : "Show more")}
          {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </Button>
      )}
    </div>
  );
}
