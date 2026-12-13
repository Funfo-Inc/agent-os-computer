"use client";

import * as React from "react";

import {
  ChatConversationsContext,
  type ChatConversationsContextValue,
  useChatStreamRegistry,
} from "@/components/chat/context";
import { useChatRuntimeAgents, useChatSessions } from "@/components/chat/hooks";
import type { ChatConversation } from "@/components/shell/types";

/**
 * `ChatConversationsContext` for the direct-agent embed.
 *
 * The full app supplies this from the application shell. The embed has no
 * sidebar and no deep-linking, but it still mounts the real chat surface
 * (`ChatPage`) inside the agent's chat, so it provides everything that
 * surface reads:
 *   - the conversation list, seeded with the `cv_agent_<slug>` placeholders
 *     `useChatRuntimeAgents` merges in from `/api/agents`, then overlaid with
 *     the member's real persisted threads via `useChatSessions` (bearer-scoped
 *     to this member through the workspace rewrite, so they only ever see
 *     their own threads);
 *   - the live runtime-agent rows;
 *   - the in-browser stream registry;
 *   - session pagination (so the "show older threads" footer works).
 */
export function EmbedChatProvider({ children }: { children: React.ReactNode }) {
  const [conversations, setConversations] = React.useState<ChatConversation[]>([]);
  // Fetches /api/agents (shared react-query key with the fleet grid, so no
  // double fetch) and merges `cv_agent_<slug>` placeholders into conversations.
  const runtime = useChatRuntimeAgents(setConversations);
  // Polls /api/chat/sessions and merges the member's real persisted threads in.
  const sessions = useChatSessions(setConversations);
  const stream = useChatStreamRegistry();

  const value = React.useMemo<ChatConversationsContextValue>(
    () => ({
      conversations,
      setConversations,
      runtimeAgents: runtime.agents,
      runtimeAgentsLoading: runtime.loading,
      runtimeReadySlugs: runtime.mountedSlugs,
      streamingConversationIds: stream.streamingConversationIds,
      registerStream: stream.registerStream,
      unregisterStream: stream.unregisterStream,
      cancelStream: stream.cancelStream,
      waitingSessions: sessions.waitingSessions,
      activeSessions: sessions.activeSessions,
      sessionsOlderCursor: sessions.olderCursor,
      sessionsInitialLoading: sessions.initialLoading,
    }),
    [conversations, runtime.agents, runtime.loading, runtime.mountedSlugs, sessions, stream],
  );

  return (
    <ChatConversationsContext.Provider value={value}>
      {children}
    </ChatConversationsContext.Provider>
  );
}
