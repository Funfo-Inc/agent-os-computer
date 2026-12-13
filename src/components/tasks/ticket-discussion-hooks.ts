"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import * as React from "react";

import type { MentionDirectory, PendingAgentReply, TaskComment } from "@/components/shell/types";
import {
  appendToNewestPage,
  optimisticMessageBase,
} from "@/components/discussion/optimistic-send";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { tasksKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/**
 * Data layer for a ticket's discussion channel — the task-side twin of
 * `components/projects/discussion-hooks.ts`.
 *
 * Messages poll while the channel is open: an agent's reply arrives
 * out-of-band (its run finishes on the runtime, minutes later), so the stream
 * can't be purely mutation-driven. The interval tightens while a run is in
 * flight — a mention's run, or the ticket's own scheduled run, which writes its
 * status lines into the same stream — and relaxes once things are quiet. A
 * ticket on the turn engine (`live`) has its own stream for agent replies
 * (`useConversationLive`), so only its own run tightens the poll there.
 */

const ACTIVE_POLL_MS = 4_000;
const IDLE_POLL_MS = 20_000;

/**
 * Top-level messages per page. History loads a page at a time ("Load older"),
 * so a ticket that has run daily for a year doesn't ship its whole past — and
 * every poll re-ships — just to show the newest run.
 */
const PAGE_SIZE = 50;

type TicketCommentsPage = {
  comments?: TaskComment[];
  pending?: PendingAgentReply[];
  has_more?: boolean;
  next_before?: string | null;
  /** The ticket is on the turn engine: follow its live stream. */
  live?: boolean;  /** The caller is an agent computer owner or admin, so may stop anyone's reply. */
  can_stop_turns?: boolean;
};

export function useTicketMessages(
  ticketId: string,
  /** True while the ticket's own run is going, so its status lines land promptly. */
  ticketRunning: boolean,
): {
  messages: TaskComment[];
  pending: PendingAgentReply[];
  loading: boolean;
  /** Older history exists past what's loaded. */
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  /** On the turn engine: replies arrive as live cards on the ticket's stream. */
  live: boolean;
  /** Whether Stop shows on every card, not only the caller's own. */
  canStopAnyTurn: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useInfiniteQuery({
    queryKey: tasksKeys.comments(ticketId),
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      fetchJson<TicketCommentsPage>(
        `/api/tasks/${encodeURIComponent(ticketId)}/comments?limit=${PAGE_SIZE}${
          pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""
        }`,
        { signal },
      ),
    getNextPageParam: (last) => (last.has_more ? last.next_before ?? null : null),
    // The poll refetches every loaded page sequentially with fresh cursors
    // (react-query's infinite-query refetch), so an edit or a new reply deep in
    // loaded history still lands — cost stays bounded by what the reader has
    // actually opened, one page unless they walked back.
    refetchInterval: (query) =>
      ticketRunning ||
      (!query.state.data?.pages[0]?.live && (query.state.data?.pages[0]?.pending?.length ?? 0) > 0)
        ? ACTIVE_POLL_MS
        : IDLE_POLL_MS,
  });
  // Pages arrive newest-first; the stream contract is oldest-first.
  const messages = React.useMemo(
    () => [...(query.data?.pages ?? [])].reverse().flatMap((page) => page.comments ?? []),
    [query.data],
  );
  const { fetchNextPage } = query;
  const loadOlder = React.useCallback(() => void fetchNextPage(), [fetchNextPage]);
  return {
    messages,
    // Pending runs ride the newest page only.
    pending: query.data?.pages[0]?.pending ?? [],
    loading: query.isLoading,
    hasOlder: query.hasNextPage,
    loadingOlder: query.isFetchingNextPage,
    loadOlder,
    live: query.data?.pages[0]?.live === true,
    canStopAnyTurn: query.data?.pages[0]?.can_stop_turns === true,
  };
}

export function useTicketMentionables(ticketId: string): {
  mentionables: MentionDirectory;
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: tasksKeys.mentionables(ticketId),
    queryFn: ({ signal }) =>
      fetchJson<MentionDirectory>(`/api/tasks/${encodeURIComponent(ticketId)}/mentionables`, {
        signal,
      }),
    // Membership and the agent roster change rarely; the composer opens
    // instantly on a warm cache.
    staleTime: 60_000,
  });
  return { mentionables: query.data ?? { people: [], agents: [] }, loading: query.isLoading };
}

export function useTicketMessageMutations(
  ticketId: string,
  /** The sender, so a sent message can render before the server answers. */
  callerUserId?: string | null,
): {
  send: (input: { body: string; parentId?: string | null; clientId?: string }) => Promise<void>;
  edit: (input: { commentId: string; body: string }) => Promise<void>;
  remove: (commentId: string) => Promise<void>;
  react: (input: { commentId: string; emoji: string }) => Promise<void>;
  sending: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const base = `/api/tasks/${encodeURIComponent(ticketId)}/comments`;
  const messagesKey = tasksKeys.comments(ticketId);

  const invalidate = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: tasksKeys.comments(ticketId) });
    // The board and the ticket header show a message count.
    void queryClient.invalidateQueries({ queryKey: tasksKeys.all });
  }, [queryClient, ticketId]);

  const send = useMutation({
    mutationFn: async ({ body, parentId, clientId }: { body: string; parentId?: string | null; clientId: string }) => {
      const res = await apiFetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `id` is the message's id, minted once per send: a retried POST is
        // the same message, not a second one.
        body: JSON.stringify({ id: clientId, body, ...(parentId ? { parent_id: parentId } : {}) }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `send failed ${res.status}`);
    },
    /**
     * Show the message immediately, then let the refetch replace it — see
     * `appendToNewestPage` for why the POST is slow enough to need this.
     */
    onMutate: async ({ body, parentId, clientId }) => {
      if (!callerUserId) return { previous: undefined };
      await queryClient.cancelQueries({ queryKey: messagesKey });
      const previous = queryClient.getQueryData<InfiniteData<TicketCommentsPage>>(messagesKey);
      const optimistic: TaskComment = {
        ...optimisticMessageBase({ body, parentId, callerUserId, clientId }),
        tenant_id: "",
        ticket_id: ticketId,
      };
      queryClient.setQueryData<InfiniteData<TicketCommentsPage>>(messagesKey, (prev) =>
        appendToNewestPage(prev, (newest) => ({
          ...newest,
          comments: [...(newest.comments ?? []), optimistic],
        })),
      );
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(messagesKey, context.previous);
    },
    onSettled: invalidate,
  });

  const edit = useMutation({
    mutationFn: async ({ commentId, body }: { commentId: string; body: string }) => {
      const res = await apiFetch(base, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment_id: commentId, body }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `edit failed ${res.status}`);
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (commentId: string) => {
      const res = await apiFetch(`${base}?comment_id=${encodeURIComponent(commentId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `delete failed ${res.status}`);
      }
    },
    onSuccess: invalidate,
  });

  const react = useMutation({
    mutationFn: async ({ commentId, emoji }: { commentId: string; emoji: string }) => {
      const res = await apiFetch(`${base}/reaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment_id: commentId, emoji }),
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `react failed ${res.status}`);
      }
      return (await res.json()) as { reactions?: Record<string, string[]> };
    },
    // Patch the cache with the server's authoritative map — one round-trip of
    // latency, no rollback bookkeeping, and the poll can't resurrect stale
    // state afterwards. The comment lives in whichever loaded page holds it.
    onSuccess: ({ reactions }, { commentId }) => {
      queryClient.setQueryData<InfiniteData<TicketCommentsPage>>(
        tasksKeys.comments(ticketId),
        (current) =>
          current
            ? {
                ...current,
                pages: current.pages.map((page) => ({
                  ...page,
                  comments: (page.comments ?? []).map((comment) =>
                    comment.id === commentId
                      ? { ...comment, reactions: reactions ?? {} }
                      : comment,
                  ),
                })),
              }
            : current,
      );
    },
  });

  return {
    send: async (input) => {
      await send.mutateAsync({ ...input, clientId: input.clientId ?? crypto.randomUUID() });
    },
    edit: edit.mutateAsync,
    remove: remove.mutateAsync,
    react: async (input: { commentId: string; emoji: string }) => {
      await react.mutateAsync(input);
    },
    sending: send.isPending,
  };
}
