"use client";

import * as React from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * An agent's profile card: who it is and which accounts it is connected to.
 * It opens over the agent's picture wherever a conversation shows one (a
 * group, a project discussion, a ticket), on hover with a mouse and on a tap
 * on a phone, which never hovers.
 *
 * The card shows the agent's name, its description and its accounts, with a
 * Connect button beside one that is not connected where the conversation can
 * ask the agent for its connect card (`agent-connect-ask.tsx`). Not its
 * HTML profile: that is a page of its own on the chat screen
 * (docs/plans/agent-profile-html.md), too large for a card.
 *
 * The picture also carries a badge: the logo of the account the agent works
 * with, and an orange dot when it is not connected
 * (`agent-connection-badge.tsx`), so nobody has to open the card, or ask the
 * agent, to see that it still needs connecting.
 *
 * Only this wrapper is in the message's own code. The badge, the card's
 * content and the reads behind them load separately, after the conversation
 * is on screen.
 */

const AgentProfileContent = React.lazy(() => import("./agent-profile-content"));
const AgentConnectionBadge = React.lazy(() => import("./agent-connection-badge"));

export function AgentProfileCard({
  agentSlug,
  name,
  description,
  className,
  children,
}: {
  agentSlug: string;
  name: string;
  /** What the conversation already knows of the agent, shown until its own row says more. */
  description?: string | null;
  className?: string;
  /** The agent's picture: the thing hovered or tapped. */
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={350}
        closeDelay={120}
        render={
          <button
            type="button"
            aria-label={name}
            data-agent-profile-trigger
            className={cn(
              "relative block shrink-0 cursor-default rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              className,
            )}
          />
        }
      >
        {children}
        <React.Suspense fallback={null}>
          <AgentConnectionBadge agentSlug={agentSlug} />
        </React.Suspense>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="max-h-(--available-height) w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-3"
        data-agent-profile-card
      >
        <React.Suspense fallback={<div className="h-16" aria-hidden="true" />}>
          <AgentProfileContent
            agentSlug={agentSlug}
            name={name}
            description={description ?? null}
            // The request is now a message in the conversation: step out of its way.
            onAsked={() => setOpen(false)}
          />
        </React.Suspense>
      </PopoverContent>
    </Popover>
  );
}
