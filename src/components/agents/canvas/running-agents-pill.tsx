"use client";

import { LocateFixed } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentIcon } from "@/components/icons/emblems";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { AgentActivityState } from "./use-agent-active-runs";

/** Running agents drawn on the pill itself before it collapses into "+N". */
const PILL_MAX_AVATARS = 3;

export type RunningAgentEntry = {
  slug: string;
  name: string;
  /** Whose agent it is — or its handle, when no member on the roster owns it. */
  caption: string;
  /** Pans the chart to the agent's card. Absent when it has none (the 管理者 lives in the dock). */
  onLocate?: () => void;
};

/**
 * The org chart's running count, and who is behind it. The pill carries the
 * running agents' avatars; hovering or clicking it lists them, each opening a
 * chat (like its card does) or jumping the chart to its card. On a large org
 * the cards — and the busy dots on them — are usually off-screen or too small
 * to read, so a bare number can't say which agent is working.
 */
export function RunningAgentsPill({
  entries,
  state,
  label,
  onOpenAgent,
  className,
}: {
  entries: RunningAgentEntry[];
  state: AgentActivityState;
  /** Localized activity count or the current loading/error status. */
  label: string;
  onOpenAgent: (agentId: string) => void;
  className?: string;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const visible = entries.slice(0, PILL_MAX_AVATARS);
  const overflow = entries.length - visible.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* Outside the transformed world so the count stays readable at any zoom. */}
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={150}
        aria-label={label}
        className={cn(
          "flex cursor-pointer items-center gap-2 rounded-full border bg-background/95 px-3 py-2 text-xs font-medium shadow-sm outline-none backdrop-blur-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[popup-open]:bg-accent",
          className,
        )}
        // Keep the press from starting a canvas pan.
        onPointerDown={(event) => event.stopPropagation()}
      >
        <AgentIcon
          className={cn(
            "size-4 shrink-0",
            state === "ready" && entries.length > 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-muted-foreground",
          )}
        />
        <span aria-hidden="true" className="min-w-[1ch] text-center tabular-nums">
          {state === "ready" ? t("{count} working", { count: entries.length }) : label}
        </span>
        {visible.length > 0 ? (
          <span aria-hidden="true" className="isolate flex items-center -space-x-1.5">
            {visible.map((entry, index) => (
              <span
                key={entry.slug}
                style={{ zIndex: visible.length - index }}
                className="relative size-5 shrink-0"
              >
                <AgentAvatar slug={entry.slug} name={entry.name} px={20} />
              </span>
            ))}
            {overflow > 0 ? (
              <span className="relative pl-2.5 text-[10px] tabular-nums text-muted-foreground">
                +{overflow}
              </span>
            ) : null}
          </span>
        ) : null}
      </PopoverTrigger>
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {label}
      </span>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-72 p-1"
        // React events bubble through the React tree, not the DOM: a press in
        // this portaled popup would otherwise reach the canvas's pan handler.
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">{state === "ready" ? t("Working agents you can see") : label}</div>
        {entries.length > 0 ? (
          <ul className="max-h-72 overflow-y-auto">
            {entries.map((entry) => {
              const chatLabel = t("Chat with {name}", { name: entry.name });
              const locateLabel = t("Show {name} on the chart", { name: entry.name });
              return (
                <li key={entry.slug} className="flex items-center gap-1">
                  <button
                    type="button"
                    title={chatLabel}
                    aria-label={chatLabel}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
                    onClick={() => {
                      setOpen(false);
                      onOpenAgent(entry.slug);
                    }}
                  >
                    <span className="size-7 shrink-0">
                      <AgentAvatar slug={entry.slug} name={entry.name} px={28} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium">{entry.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {entry.caption}
                      </span>
                    </span>
                  </button>
                  {entry.onLocate ? (
                    <button
                      type="button"
                      title={locateLabel}
                      aria-label={locateLabel}
                      className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent"
                      onClick={() => {
                        setOpen(false);
                        entry.onLocate?.();
                      }}
                    >
                      <LocateFixed className="size-3.5" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : state === "ready" ? (
          // A title over nothing reads as broken: say what would be listed.
          <p className="px-2 pb-2 text-xs leading-5 text-muted-foreground">
            {t("Agents appear here while they are working.")}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
