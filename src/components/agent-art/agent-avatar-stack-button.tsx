"use client";

import type * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { DiscussionIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const MAX_VISIBLE_AGENTS = 3;

/** Overlapping agent faces, at most three plus a `+N` count. The toolbar
 * button that opens a conversation and the conversation's own header draw
 * the same stack, so the dock shows the faces that opened it. `size="sm"` is
 * the stack beside a line of small text, as on a project card. */
export function AgentAvatarStack({
  agents,
  total,
  size = "md",
  className,
}: {
  agents: readonly { slug: string; name: string }[];
  /** How many agents there are, when `agents` holds only the first of them. */
  total?: number;
  size?: "sm" | "md";
  className?: string;
}): React.ReactElement {
  const visible = agents.slice(0, MAX_VISIBLE_AGENTS);
  const remaining = Math.max(total ?? agents.length, agents.length) - visible.length;
  const small = size === "sm";
  const face = cn(
    "relative flex shrink-0 items-center justify-center rounded-full border border-border/60 ring-2 ring-background",
    small ? "size-6" : "size-9",
  );
  return (
    <span
      aria-hidden
      className={cn("isolate flex shrink-0 items-center", small ? "-space-x-1.5" : "-space-x-2.5", className)}
    >
      {visible.map((agent, index) => (
        <span
          key={agent.slug}
          style={{ zIndex: visible.length - index }}
          className={cn(face, "bg-background p-0.5")}
        >
          <AgentAvatar slug={agent.slug} name={agent.name} px={small ? 18 : 30} className="size-full" />
        </span>
      ))}
      {remaining > 0 && (
        <span
          className={cn(
            face,
            "bg-muted font-medium tabular-nums text-muted-foreground",
            small ? "text-[10px]" : "text-xs",
          )}
        >
          +{remaining}
        </span>
      )}
    </span>
  );
}

/** Shared avatar entry point for an agent chat or a project discussion.
 * Leave `open` unset for navigation; discussion toggles expose their state. */
export function AgentAvatarStackButton({
  agents,
  label,
  tooltipTitle,
  open,
  disabled,
  onClick,
}: {
  agents: readonly { slug: string; name: string }[];
  label: string;
  tooltipTitle?: string;
  open?: boolean;
  disabled?: boolean;
  onClick: () => void;
}): React.ReactElement {
  const visible = agents.slice(0, MAX_VISIBLE_AGENTS);
  const remaining = agents.length - visible.length;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={label}
            aria-expanded={open}
            aria-pressed={open}
            onClick={onClick}
            disabled={disabled}
            className={cn(
              "h-10 shrink-0 rounded-full px-1.5 transition-colors [@media(pointer:coarse)]:h-11",
              open && "bg-muted ring-1 ring-border",
            )}
          >
            <AgentAvatarStack agents={agents} />
          </Button>
        }
      />
      <TooltipContent side="bottom" align="end" sideOffset={8} className="max-w-64 flex-col items-start gap-0">
        <span className="flex items-center gap-1.5 font-medium">
          <DiscussionIcon className="size-3.5" />
          {tooltipTitle ?? label}
        </span>
        <span className="mt-1 block text-[11px] opacity-75">
          {visible.map((agent) => agent.name).join(" · ")}
          {remaining > 0 && ` · +${remaining}`}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
