"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import * as React from "react";

import type { PendingAgentReply, ProjectComment } from "@/components/shell/types";

import { useRefreshOnAgentReply } from "./project-live-refresh";
import {
  appendToNewestPage,
  optimisticMessageBase,
} from "@/components/discussion/optimistic-send";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { projectsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/**
 * Data layer for an *anchored* discussion channel — a table, one of its rows,
 * a page, an app, or (on the Overview) the project's default topic. The twin
 * of `discussion-hooks.ts`'s topic hooks with the anchor as a parameter; the
 * message stream, threading and mutations are the same `project_comments`
 * lane.
 *
 * Messages poll while the channel is open — an agent's reply arrives
 * out-of-band (its run finishes on the runtime, minutes later), so the stream
 * can't be purely mutation-driven. The interval tightens while a run is in
 * flight and relaxes once the channel is quiet. A project on the turn engine
 * (`live`) has its own stream for that instead (`useConversationLive`), so
 * a pending reply doesn't tighten the poll there.
 */

const ACTIVE_POLL_MS = 4_000;
const IDLE_POLL_MS = 20_000;
const EMPTY_PENDING: PendingAgentReply[] = [];
const PAGE_SIZE = 50;

type AnchorMessagesPage = {
  comments?: ProjectComment[];
  pending?: PendingAgentReply[];
  has_more?: boolean;
  next_before?: string | null;
  /** The project is on the turn engine: follow its live stream. */
  live?: boolean;  /** The caller is an agent computer owner or admin, so may stop anyone's reply. */
  can_stop_turns?: boolean;
};

export function useAnchorMessages(
  projectId: string | null,
  anchorKind: string,
  anchorRef: string | null,
  enabled = true,
): {
  messages: ProjectComment[];
  pending: PendingAgentReply[];
  loading: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  /** On the turn engine: replies arrive as live cards on the project's stream. */
  live: boolean;
  /** Whether Stop shows on every card, not only the caller's own. */
  canStopAnyTurn: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useInfiniteQuery({
    queryKey: projectsKeys.anchorMessages(projectId ?? "", anchorKind, anchorRef ?? ""),
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      fetchJson<AnchorMessagesPage>(
        `/api/projects/${projectId}/comments?anchor_kind=${encodeURIComponent(anchorKind)}&anchor_ref=${encodeURIComponent(anchorRef ?? "")}&limit=${PAGE_SIZE}${
          pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""
        }`,
        { signal },
      ),
    getNextPageParam: (last) => (last.has_more ? last.next_before ?? null : null),
    enabled: enabled && Boolean(projectId) && Boolean(anchorRef),
    refetchInterval: (query) =>
      !query.state.data?.pages[0]?.live && (query.state.data?.pages[0]?.pending?.length ?? 0) > 0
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
  // Pending runs ride the newest page only.
  const pending = query.data?.pages[0]?.pending ?? EMPTY_PENDING;
  // An agent finishing here means the thing this dock is pinned to changed —
  // refetch it now, not at the next poll or a reload.
  useRefreshOnAgentReply(projectId, messages, pending);
  return {
    messages,
    pending,
    loading: query.isLoading,
    hasOlder: query.hasNextPage,
    loadingOlder: query.isFetchingNextPage,
    loadOlder,
    live: query.data?.pages[0]?.live === true,
    canStopAnyTurn: query.data?.pages[0]?.can_stop_turns === true,
  };
}

export function useAnchorMutations(
  projectId: string,
  anchorKind: string,
  anchorRef: string | null,
  /** Display label sent with new messages (table title, page title, app name). */
  anchorLabel?: string | null,
  /** The sender, so a sent message can render before the server answers. */
  callerUserId?: string | null,
): {
  send: (input: { body: string; parentId?: string | null }) => Promise<void>;
  edit: (input: { commentId: string; body: string }) => Promise<void>;
  remove: (commentId: string) => Promise<void>;
  react: (input: { commentId: string; emoji: string }) => Promise<void>;
  sending: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const messagesKey = projectsKeys.anchorMessages(projectId, anchorKind, anchorRef ?? "");

  const invalidate = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: messagesKey });
  }, [queryClient, messagesKey]);

  const send = useMutation({
    mutationFn: async ({ body, parentId, clientId }: { body: string; parentId?: string | null; clientId: string }) => {
      const res = await apiFetch(`/api/projects/${projectId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // The message's id, minted once per send: a retried POST is the
          // same message, not a second one.
          id: clientId,
          body,
          anchor_kind: anchorKind,
          anchor_ref: anchorRef,
          ...(anchorLabel ? { anchor_label: anchorLabel } : {}),
          ...(parentId ? { parent_id: parentId } : {}),
        }),
      });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `send failed ${res.status}`);
    },
    /**
     * Show the message immediately, then let the refetch replace it — see
     * `appendToNewestPage` for why the POST is slow enough to need this.
     */
    onMutate: async ({ body, parentId, clientId }) => {
      if (!anchorRef || !callerUserId) return { previous: undefined };
      await queryClient.cancelQueries({ queryKey: messagesKey });
      const previous = queryClient.getQueryData<InfiniteData<AnchorMessagesPage>>(messagesKey);
      const optimistic: ProjectComment = {
        ...optimisticMessageBase({ body, parentId, callerUserId, clientId }),
        tenant_id: "",
        project_id: projectId,
        anchor_kind: anchorKind,
        anchor_ref: anchorRef,
      };
      queryClient.setQueryData<InfiniteData<AnchorMessagesPage>>(messagesKey, (prev) =>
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
      const res = await apiFetch(`/api/projects/${projectId}/comments`, {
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
      const res = await apiFetch(
        `/api/projects/${projectId}/comments?comment_id=${encodeURIComponent(commentId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `delete failed ${res.status}`);
    },
    onSuccess: invalidate,
  });

  const react = useMutation({
    mutationFn: async ({ commentId, emoji }: { commentId: string; emoji: string }) => {
      const res = await apiFetch(`/api/projects/${projectId}/comments/reaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment_id: commentId, emoji }),
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || `react failed ${res.status}`);
      }
      return (await res.json()) as { reactions?: Record<string, string[]> };
    },
    // Patch with the server's authoritative map — no rollback bookkeeping, and
    // the poll can't resurrect stale state afterwards.
    onSuccess: ({ reactions }, { commentId }) => {
      queryClient.setQueryData<InfiniteData<AnchorMessagesPage>>(messagesKey, (current) =>
        current
          ? {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                comments: (page.comments ?? []).map((comment) =>
                  comment.id === commentId ? { ...comment, reactions: reactions ?? {} } : comment,
                ),
              })),
            }
          : current,
      );
    },
  });

  return {
    send: async (input) => {
      await send.mutateAsync({ ...input, clientId: crypto.randomUUID() });
    },
    edit: edit.mutateAsync,
    remove: remove.mutateAsync,
    react: async (input: { commentId: string; emoji: string }) => {
      await react.mutateAsync(input);
    },
    sending: send.isPending,
  };
}
