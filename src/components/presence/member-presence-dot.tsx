"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import type { MemberPresenceStatus } from "@/lib/presence/snapshot";
import { cn } from "@/lib/utils";

/**
 * A person's online dot, pinned to the bottom-right of their avatar. The host
 * wraps the avatar in a `relative` box OUTSIDE the avatar's own
 * `overflow-hidden` circle, so the dot isn't clipped.
 *
 * Deliberately unlike the agent busy dot (`AgentBusyDot`): steady, never
 * animated, and online vs offline differ in SHAPE (filled vs hollow), not just
 * colour. The text equivalent rides on the element and in a tooltip that
 * keyboard focus opens too. No live region — a chart full of people changing
 * state must not narrate itself.
 *
 *   - `null`: render nothing (feature off, Unassigned lane, unlisted member).
 *   - `"unknown"`: no dot, only a screen-reader "Status unavailable".
 */
export function MemberPresenceDot({ status }: { status: MemberPresenceStatus | null }) {
  const t = useT();
  if (status === null) return null;
  if (status === "unknown") return <span className="sr-only">{t("Status unavailable")}</span>;

  const online = status === "online";
  const label = online ? t("Online") : t("Offline");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            tabIndex={0}
            // `pointer-events-auto`: the org chart's card disables pointer
            // events on its contents so the card-wide targets win.
            className="pointer-events-auto absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
        }
      >
        <span
          aria-hidden
          className={cn(
            "block size-2.5 rounded-full ring-2 ring-card",
            online ? "bg-emerald-500" : "border-2 border-muted-foreground/70 bg-card",
          )}
        />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex-col items-start gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="opacity-80">{t("Status may take about two minutes to update.")}</span>
      </TooltipContent>
    </Tooltip>
  );
}
