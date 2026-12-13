"use client";

import * as React from "react";

import { AgentIconWorking } from "@/components/icons/agent-working";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** The animated agent shown while a chat reply is queued or in progress. */
export function AgentOsWorkingCursor({
  className,
  queueReason,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { queueReason?: string }) {
  const t = useT();
  const status = t(queueReason ?? "Working…");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="status"
            aria-live="polite"
            aria-label={status}
            tabIndex={queueReason ? 0 : undefined}
            {...props}
            className={cn(
              "agent-os-working-cursor inline-flex w-fit items-center py-1",
              queueReason && "cursor-help rounded-md text-amber-600 focus-visible:outline-2 focus-visible:outline-ring dark:text-amber-400",
              className,
            )}
          />
        }
      >
        <AgentIconWorking className="size-9" />
        <span className="sr-only">{status}</span>
      </TooltipTrigger>
      <TooltipContent align="start">{status}</TooltipContent>
    </Tooltip>
  );
}
