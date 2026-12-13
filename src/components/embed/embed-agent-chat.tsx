"use client";

import * as React from "react";

import { ChatPage } from "@/components/chat/chat-page";
import { ChatStarterProvider } from "@/components/chat/use-start-agent-chat";

/**
 * The agent chat inside the direct-agent embed. Mounts the real chat surface
 * (`ChatPage`) — the same two-pane thread UI the full app uses: conversation
 * transcript + composer on the left, and the agent panel (workspace files,
 * recent threads, capabilities) on the right.
 *
 * Embed-specific adjustments:
 *   - no top agent-name bar — the consent screen already introduced the agent,
 *     and the embed is meant to sit flush inside a host page, so we render the
 *     chat surface edge-to-edge,
 *   - selection is local state (`onSelectConversation` never calls
 *     `updateShellUrl`, which would break iframe routing),
 *   - `disableAgentSettings` hides the gear that would navigate the shell,
 *   - `disableThreadSharing` hides the thread-sharing (Access) tab, whose
 *     member search would expose workspace members' emails to embed viewers,
 *   - `disableThreadPin` hides the pin/unpin action — the embed opens a single
 *     fresh thread per visit, so there's nothing to organize, and
 *   - `disableSchedules` hides the Schedules tab, whose rows open the Tasks
 *     board and edit workspace Tasks — neither reachable inside the iframe.
 *
 * We land on the agent hub (the `cv_agent_<slug>` placeholder) so the surface
 * opens on the agent's profile + suggested prompts + composer instead of a
 * blank thread. Starting a chat swaps selection to the new thread id via
 * `onThreadStarted` — all client-side, so the iframe never navigates out of
 * `/embed/...`; "new conversation" / closing a thread returns to the hub. The
 * `ChatStarterProvider` extends that same handoff to threads started from
 * deeper inside the surface (the connections checklist's "Ask the agent"),
 * which would otherwise fall back to shell-URL navigation.
 */
export function EmbedAgentChat({ slug }: { slug: string }) {
  const hubId = `cv_agent_${slug}`;
  const [selectedConversationId, setSelectedConversationId] =
    React.useState<string>(hubId);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ChatStarterProvider onThreadStarted={(id) => setSelectedConversationId(id)}>
        <ChatPage
          subview="dm"
          selectedAgentSlug={slug}
          selectedConversationId={selectedConversationId}
          onSelectConversation={(id) => setSelectedConversationId(id ?? hubId)}
          onThreadStarted={(id) => setSelectedConversationId(id)}
          showConversationSwitcher
          disableAgentSettings
          disableThreadSharing
          disableThreadPin
          disableSchedules
        />
      </ChatStarterProvider>
    </div>
  );
}
