"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { AgentActiveRunStatus } from "./canvas/use-agent-active-runs";

/**
 * Dot geometry per host. The org chart's card emblem is 40 px, the sidebar
 * row's is 24 px — one dot size can't sit right on both, so the caller picks
 * the scale rather than the chart's proportions leaking into the nav.
 */
const DOT_SIZE = {
  sm: { box: "size-2", core: "size-1.5" },
  md: { box: "size-2.5", core: "size-2" },
} as const;

/**
 * The live "this agent is working" dot, pinned to the corner of the agent's
 * emblem — the presence-indicator position, so it reads as a property of the
 * agent rather than another badge competing with the labels beside it.
 *
 * Shared by the org chart's cards and the sidebar's Agent Members rows: the
 * same fact about the same agent, so it must look the same in both places.
 * Emerald ping + solid core is itself lifted from the chat sidebar's
 * thread-active dot. `queued` and `waiting_approval` get the steady dot
 * without the ping: something is pending, but nothing is moving, and an
 * animation would overstate it.
 *
 * `ringClassName` matches the ring to the SURFACE behind the emblem (card vs
 * sidebar), never to the emblem — emblem colour is per-slug, so a ring in it
 * would be a different colour on every agent.
 */
export function AgentBusyDot({
  status,
  size = "md",
  ringClassName = "ring-card",
}: {
  status?: AgentActiveRunStatus;
  size?: keyof typeof DOT_SIZE;
  ringClassName?: string;
}) {
  const t = useT();
  if (!status) return null;
  // Reuses the chat sidebar's run-status vocabulary rather than adding
  // synonyms — the same state should be worded the same everywhere.
  const label =
    status === "waiting_approval"
      ? t("Needs approval")
      : status === "queued"
        ? t("Queued…")
        : t("Working…");
  const geom = DOT_SIZE[size];
  return (
    // `pointer-events-auto` because the org chart's NodeBox disables them on
    // its children so the card-wide click target wins; without it the tooltip
    // never appears there.
    <span
      className={cn(
        "pointer-events-auto absolute -bottom-0.5 -right-0.5 flex items-center justify-center",
        geom.box,
      )}
      title={label}
      aria-label={label}
      role="status"
    >
      {status === "running" ? (
        <span
          className={cn(
            "absolute inline-flex animate-ping rounded-full bg-emerald-500 opacity-75 motion-reduce:hidden",
            geom.core,
          )}
        />
      ) : null}
      <span
        className={cn(
          "relative inline-flex rounded-full ring-2",
          geom.core,
          ringClassName,
          status === "running" ? "bg-emerald-500" : "bg-amber-500",
        )}
      />
    </span>
  );
}
