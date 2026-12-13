"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { mergeSharedAgentChats, type SharedAgentChat } from "@/components/chat/shared-agent-chats";
import type { ChatConversation, RuntimeAgentRow } from "@/components/shell/types";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/**
 * Slower than the sessions poll (10s): these are other people's chats, read
 * at the owner's leisure, and each refresh resolves their names. Paused in a
 * hidden tab like every other poll.
 */
const SHARED_AGENT_CHATS_POLL_MS = 30_000;

/**
 * Lists the chats other people have with the open agent in the chat page's
 * Recents, for its owner while "Share chat history" is on
 * (docs/agent-sharing.md). The rows land in the shared conversation list as
 * read-only `historyReader` threads; when the switch is off (or the caller
 * doesn't own the agent) the agent's reader rows leave it.
 *
 * Asks only when the agent row says the caller is its owner and the switch is
 * on — the route answers everyone else with an empty list anyway, but there
 * is no reason to ask on every agent anyone opens.
 */
export function useSharedAgentChats(
  agent: RuntimeAgentRow | null,
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>,
): void {
  const t = useT();
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const slug = agent?.slug ?? "";
  const sharedAt = agent?.chat_history_shared_at ?? "";
  const covered = Boolean(slug && agent?.is_owner === true && sharedAt);

  const query = useQuery({
    queryKey: chatKeys.sharedAgentChats(workspaceSlug ?? "", slug, sharedAt),
    enabled: Boolean(workspaceSlug) && covered,
    queryFn: ({ signal }) =>
      fetchJson<{ chats?: SharedAgentChat[] }>(
        `/api/agents/${encodeURIComponent(slug)}/shared-chats`,
        { signal },
      ),
    refetchInterval: SHARED_AGENT_CHATS_POLL_MS,
  });

  const name = agent?.name ?? "";
  const model = agent?.model ?? null;
  const data = query.data;
  React.useEffect(() => {
    if (!slug) return;
    const target = { slug, name, model };
    const copy = {
      someone: t("A member"),
      chatOf: (person: string) => t("{name}'s chat", { name: person }),
    };
    if (!covered) {
      setConversations((prev) => mergeSharedAgentChats(prev, target, null, copy));
      return;
    }
    // A failed or pending load lists nothing new and drops nothing: the rows
    // already shown stay until the switch is seen off.
    const chats = data?.chats;
    if (!Array.isArray(chats)) return;
    setConversations((prev) => mergeSharedAgentChats(prev, target, chats, copy));
  }, [covered, data, model, name, setConversations, slug, t]);
}
