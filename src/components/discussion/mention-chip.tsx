import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * The inline chip a mention renders as — amber when it addresses the reader.
 *
 * Its own module because two renderers need it and cannot import each other:
 * the plain-text message body (`message.tsx`) and the Markdown pipeline agent
 * messages go through (`tasks/task-activity-feed.tsx`), which `message.tsx`
 * already imports.
 */
export function MentionChipSpan({
  isMe,
  className,
  children,
}: {
  isMe: boolean;
  className?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <span
      data-discussion-mention={isMe ? "self" : "other"}
      className={cn(
        "rounded px-1 py-px text-[13px] font-medium",
        isMe ? "bg-amber-400/25 text-amber-900 dark:text-amber-200" : "bg-primary/10 text-primary",
        className,
      )}
    >
      {children}
    </span>
  );
}
