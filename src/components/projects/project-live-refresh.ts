"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import * as React from "react";

import type { PendingAgentReply, ProjectComment } from "@/components/shell/types";
import { agentFinishedBetween, isProjectContentKey } from "@/lib/query/project-content-keys";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { tasksKeys } from "@/lib/query/keys";

/**
 * How often an open Project view re-reads its own content while the tab is
 * focused. The same clock as the embed data feeds (`DB_TABLE_FEED_REFETCH_MS`)
 * — it is the fallback for an agent writing from somewhere the reader can't
 * see (a chat, a task), and one runtime GET per open view per half minute.
 * The discussion-reply edge below is the fast path.
 */
export const PROJECT_VIEW_POLL_MS = 30_000;

/** Refetch every cached piece of this Project's content. */
export function invalidateProjectContent(queryClient: QueryClient, projectId: string) {
  return queryClient.invalidateQueries({
    predicate: (query) => isProjectContentKey(query.queryKey, projectId),
  });
}

/**
 * The fast path: the discussion dock already polls a stream that knows when
 * an agent has finished — its reply appears, and its run leaves `pending`.
 * That moment is exactly when the page, table or app it was asked about has
 * changed, so the open view is refetched right then instead of waiting out
 * the 30 s poll or a manual reload. Mounted inside the message hooks, so
 * every surface that shows a discussion gets it for free.
 */
export function useRefreshOnAgentReply(
  projectId: string | null,
  messages: readonly ProjectComment[],
  pending: readonly PendingAgentReply[],
): void {
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  // Messages arrive oldest-first; the newest agent message is the last one.
  // A live card still being written isn't an answer yet: its turn ending is.
  let newestAgentMessageId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].agent_id && messages[i].status !== "streaming") {
      newestAgentMessageId = messages[i].id;
      break;
    }
  }
  const pendingCount = pending.length;
  const prevRef = React.useRef<{ newestAgentMessageId: string | null; pendingCount: number } | null>(
    null,
  );
  React.useEffect(() => {
    const now = { newestAgentMessageId, pendingCount };
    const prev = prevRef.current;
    prevRef.current = now;
    if (!projectId) return;
    if (agentFinishedBetween(prev, now)) {
      void invalidateProjectContent(queryClient, projectId);
      // Tasks are cached as one list per agent computer, then filtered by the
      // board. A manager can create or update them from any project discussion.
      void queryClient.invalidateQueries({ queryKey: tasksKeys.list(workspaceSlug) });
    }
  }, [projectId, newestAgentMessageId, pendingCount, queryClient, workspaceSlug]);
}
