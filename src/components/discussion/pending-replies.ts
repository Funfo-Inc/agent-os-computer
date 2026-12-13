"use client";

import * as React from "react";

import type { MessageAuthor } from "@/components/discussion/message";
import type { MentionDirectory, PendingAgentReply } from "@/components/shell/types";
import { useT } from "@/lib/i18n";

/**
 * A run a channel is waiting on, resolved to the identity its typing row
 * renders as — the same `MessageAuthor` shape the reply itself will use, so
 * the indicator and the message it becomes are drawn by one code path.
 */
export type PendingReplyAuthor = MessageAuthor & {
  runId: string;
  progress?: string | null;
  /**
   * `queued` | `running` | `waiting_approval`, straight from the run row, or
   * `waiting` for an agent queued behind another one the same message
   * mentioned (`mention-queue.ts`).
   */
  status: string;
};

/**
 * Group the channel's pending agent runs by the thread their answer will land
 * in, and resolve each to a renderable author.
 *
 * Every discussion surface (feed channel, project topic, anchor rail, ticket
 * channel) waits on the same `PendingAgentReply` rows and drew this same map
 * inline; one hook keeps the four in step. The key `""` is the channel itself
 * — a mention that wasn't inside a thread — matching `threadRootId: null`.
 */
export function usePendingReplyAuthors(
  pending: readonly PendingAgentReply[],
  directory: MentionDirectory,
): (threadRootId: string) => PendingReplyAuthor[] {
  const t = useT();
  const agents = directory.agents;
  const byThread = React.useMemo(() => {
    const map = new Map<string, PendingReplyAuthor[]>();
    for (const run of pending) {
      const agent = agents.find((candidate) => candidate.agentId === run.agentId);
      const key = run.threadRootId ?? "";
      map.set(key, [
        ...(map.get(key) ?? []),
        {
          runId: run.runId,
          status: run.status,
          progress: run.progress,
          // An agent deleted mid-run still has a row to draw; fall back to the
          // generic name rather than dropping the indicator.
          key: `agent:${agent?.slug ?? run.agentId ?? run.runId}`,
          name: agent?.name ?? t("Agent"),
          avatarUrl: null,
          isAgent: true,
          agentSlug: agent?.slug ?? null,
        },
      ]);
    }
    return map;
  }, [pending, agents, t]);

  return React.useCallback(
    (threadRootId: string) => byThread.get(threadRootId) ?? [],
    [byThread],
  );
}
