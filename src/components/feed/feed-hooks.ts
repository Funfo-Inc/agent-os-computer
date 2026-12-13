"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import * as React from "react";

import type {
  FeedChannel,
  FeedChannelMember,
  FeedMentionables,
  FeedMessage,
  PendingAgentReply,
} from "@/components/shell/types";
import {
  appendToNewestPage,
  optimisticMessageBase,
} from "@/components/discussion/optimistic-send";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { feedKeys } from "@/lib/query/keys";
import { WorkspaceFetchError, useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

/**
 * Data layer for the HQ feed: the channel list, one channel's messages, and
 * the workspace-wide `@`-mention directory. Twin of the project discussion's
 * `discussion-hooks.ts` — same polling contract, workspace-scoped endpoints.
 *
 * Messages poll while a channel is open — an agent's reply arrives out-of-band
 * (its run finishes on the runtime, minutes later), so the stream can't be
 * purely mutation-driven. The interval tightens while a run is in flight so
 * "thinking…" resolves promptly, and relaxes once the channel is quiet.
 */

/**
 * The message out of a failed feed response. Every route answers `{ error }`,
 * so raising the raw body put a literal `{"error":"…"}` on screen — JSON the
 * reader has to parse with their eyes. Falls back to the body, then the
 * status, so a proxy's HTML error page still says something.
 */
export type AgentNeedingGroupSharing = {
  id: string;
  slug: string;
  name: string;
  missingUserIds: string[];
};

export class FeedAgentSharingError extends Error {
  constructor(message: string, readonly agentsNeedingSharing: AgentNeedingGroupSharing[]) {
    super(message);
    this.name = "FeedAgentSharingError";
  }
}

async function feedError(res: Response, fallback: string): Promise<Error> {
  const body = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(body) as { error?: unknown; agentsNeedingSharing?: unknown };
    if (res.status === 409 && Array.isArray(parsed.agentsNeedingSharing)) {
      const agents = parsed.agentsNeedingSharing.filter((value): value is AgentNeedingGroupSharing =>
        !!value && typeof value === "object" && typeof value.id === "string" &&
        typeof value.slug === "string" && typeof value.name === "string" &&
        Array.isArray(value.missingUserIds) && value.missingUserIds.every((id: unknown) => typeof id === "string"),
      );
      if (agents.length) return new FeedAgentSharingError(typeof parsed.error === "string" ? parsed.error : fallback, agents);
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return new Error(parsed.error);
    }
  } catch {
    // Not JSON — fall through to the raw body.
  }
  return new Error(body.trim() || fallback);
}

const ACTIVE_POLL_MS = 4_000;
const IDLE_POLL_MS = 20_000;
/** Channel-list poll: keeps unread dots honest while the feed is open. */
const CHANNELS_POLL_MS = 30_000;

export function useFeedChannels(archived = false): {
  channels: FeedChannel[];
  loading: boolean;
  error: Error | null;
  refresh: () => void;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: archived ? [...feedKeys.channels(workspaceSlug), "archived"] : feedKeys.channels(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<{ channels?: FeedChannel[] }>(`/api/feed/channels${archived ? "?archived=1" : ""}`, { signal }),
    refetchInterval: CHANNELS_POLL_MS,
  });
  return { channels: query.data?.channels ?? [], loading: query.isLoading, error: query.error, refresh: () => void query.refetch() };
}

/**
 * Top-level messages per page. History loads a page at a time ("Load older"),
 * so a long-running channel doesn't ship its whole past — and every poll
 * re-ships — just to show the newest messages.
 */
const PAGE_SIZE = 50;

type FeedMessagesPage = {
  messages?: FeedMessage[];
  pending?: PendingAgentReply[];
  has_more?: boolean;
  next_before?: string | null;
};

/** What `useInfiniteQuery` stores under the channel's messages key. */
type FeedMessagesInfiniteData = InfiniteData<FeedMessagesPage>;

export function useFeedMessages(
  channelId: string | null,
  options: {
    /**
     * A turn-engine group: its own topic delivers replies and card frames
     * (group-turn-live.ts), so a pending reply doesn't tighten the poll.
     */
    live?: boolean;
  } = {},
): {
  messages: FeedMessage[];
  pending: PendingAgentReply[];
  loading: boolean;
  refresh: () => void;
  error: Error | null;
  /** Older history exists past what's loaded. */
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useInfiniteQuery({
    queryKey: feedKeys.channelMessages(channelId ?? ""),
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      fetchJson<FeedMessagesPage>(
        `/api/feed/channels/${encodeURIComponent(channelId ?? "")}/messages?limit=${PAGE_SIZE}${
          pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""
        }`,
        { signal },
      ),
    getNextPageParam: (last) => (last.has_more ? last.next_before ?? null : null),
    enabled: Boolean(channelId),
    retry: (count, error) => !(error instanceof WorkspaceFetchError && [401, 403, 404].includes(error.status)) && count < 2,
    refetchInterval: (query) =>
      !options.live && (query.state.data?.pages[0]?.pending?.length ?? 0) > 0 ? ACTIVE_POLL_MS : IDLE_POLL_MS,
  });
  // Pages arrive newest-first; the stream contract is oldest-first.
  const messages = React.useMemo(
    () => {
      const byId = new Map<string, FeedMessage>();
      for (const page of [...(query.data?.pages ?? [])].reverse()) {
        for (const message of page.messages ?? []) byId.set(message.id, message);
      }
      return [...byId.values()];
    },
    [query.data],
  );
  const { refetch, fetchNextPage } = query;
  const refresh = React.useCallback(() => void refetch(), [refetch]);
  const loadOlder = React.useCallback(() => void fetchNextPage(), [fetchNextPage]);
  return {
    messages,
    // Pending runs ride the newest page only.
    pending: query.data?.pages[0]?.pending ?? [],
    loading: query.isLoading,
    error: query.error,
    refresh,
    hasOlder: query.hasNextPage,
    loadingOlder: query.isFetchingNextPage,
    loadOlder,
  };
}

/**
 * The `@`-mention directory. Channel-independent by default (every public
 * channel shares the workspace-wide audience); pass a members channel's id to
 * scope it to that channel's member set — public channels should pass null so
 * they keep sharing one cache entry.
 */
export function useFeedMentionables(channelId: string | null = null): {
  mentionables: FeedMentionables;
  loading: boolean;
} {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: feedKeys.mentionables(workspaceSlug, channelId),
    queryFn: ({ signal }) =>
      fetchJson<FeedMentionables>(
        `/api/feed/mentionables${channelId ? `?channel=${encodeURIComponent(channelId)}` : ""}`,
        { signal },
      ),
    // The roster changes rarely; the composer opens instantly on a warm cache.
    staleTime: 60_000,
  });
  return {
    mentionables: query.data ?? { people: [], agents: [] },
    loading: query.isLoading,
  };
}

/**
 * A group's roster — people (members-only groups) and the agents added to it
 * (any group) — plus mutations to change it (managers/admins).
 */
export function useFeedChannelMembers(
  channelId: string | null,
  enabled: boolean,
): {
  members: FeedChannelMember[];
  canManage: boolean;
  loading: boolean;
  addMembers: (input: {
    role: "manager" | "member";
    userIds?: string[];
    agentSlugs?: string[];
  }) => Promise<void>;
  removeMember: (member: FeedChannelMember) => Promise<void>;
  mutating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const membersKey = feedKeys.channelMembers(channelId ?? "");
  const base = `/api/feed/channels/${encodeURIComponent(channelId ?? "")}/members`;

  const query = useQuery({
    queryKey: membersKey,
    queryFn: ({ signal }) =>
      fetchJson<{ members?: FeedChannelMember[]; can_manage?: boolean }>(base, { signal }),
    enabled: Boolean(channelId) && enabled,
  });
  // The group's composer offers exactly its roster, so a change to who is in
  // the group changes who can be `@`-mentioned there too.
  const invalidate = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: membersKey });
    void queryClient.invalidateQueries({
      queryKey: feedKeys.mentionables(workspaceSlug, channelId),
    });
  }, [queryClient, membersKey, workspaceSlug, channelId]);

  const add = useMutation({
    mutationFn: async (input: {
      role: "manager" | "member";
      userIds?: string[];
      agentSlugs?: string[];
    }) => {
      const res = await apiFetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: input.role,
          user_ids: input.userIds ?? [],
          agent_slugs: input.agentSlugs ?? [],
        }),
      });
      if (!res.ok) {
        throw await feedError(res, `update failed ${res.status}`);
      }
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (member: FeedChannelMember) => {
      const res = await apiFetch(base, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          member.kind === "user"
            ? { user_ids: [member.user_id] }
            : { agent_slugs: [member.agent_slug] },
        ),
      });
      if (!res.ok) {
        throw await feedError(res, `remove failed ${res.status}`);
      }
    },
    onSuccess: invalidate,
  });

  return {
    members: query.data?.members ?? [],
    canManage: query.data?.can_manage === true,
    loading: query.isLoading,
    addMembers: add.mutateAsync,
    removeMember: remove.mutateAsync,
    mutating: add.isPending || remove.isPending,
  };
}

export function useFeedMutations(
  channelId: string | null,
  /**
   * The sender, so a sent message can render before the server answers. Absent
   * (the directory hasn't loaded) simply skips the optimistic row.
   */
  callerUserId?: string | null,
): {
  send: (input: { body: string; parentId?: string | null; clientId?: string }) => Promise<void>;
  edit: (input: { messageId: string; body: string }) => Promise<void>;
  remove: (messageId: string) => Promise<void>;
  react: (input: { messageId: string; emoji: string }) => Promise<void>;
  sending: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const messagesKey = feedKeys.channelMessages(channelId ?? "");
  const base = `/api/feed/channels/${encodeURIComponent(channelId ?? "")}`;

  const invalidate = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: messagesKey });
    void queryClient.invalidateQueries({ queryKey: ["feed", "context", channelId] });
    void queryClient.invalidateQueries({ queryKey: ["feed", "threads", workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: feedKeys.channels(workspaceSlug) });
  }, [queryClient, messagesKey, workspaceSlug, channelId]);

  const send = useMutation({
    mutationFn: async ({ body, parentId, clientId }: { body: string; parentId?: string | null; clientId: string }) => {
      const res = await apiFetch(`${base}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, client_id: clientId, ...(parentId ? { parent_id: parentId } : {}) }),
      });
      if (!res.ok) throw await feedError(res, `send failed ${res.status}`);
      return (await res.json()) as { message: FeedMessage };
    },
    /**
     * Show the message immediately, then let the refetch replace it.
     *
     * POSTing a message is not a quick write: the route resolves the channel
     * directory and audience, fans out notifications, and — when the message
     * `@`s an agent — waits for the runtime to accept the run before it
     * answers, which on a scaled-to-zero container means a cold start. Waiting
     * for all of that before the sender sees their own text is what made the
     * composer feel broken.
     *
     * The provisional row uses the POST's client id, so a live confirmation
     * replaces it even before this request returns. Failure removes only that
     * provisional row; a message already confirmed by the live stream stays.
     */
    onMutate: async ({ body, parentId, clientId }) => {
      if (!channelId || !callerUserId) return { optimisticId: undefined };
      await queryClient.cancelQueries({ queryKey: messagesKey });
      const optimistic: FeedMessage = {
        ...optimisticMessageBase({ body, parentId, callerUserId, clientId }),
        tenant_id: "",
        channel_id: channelId,
      };
      queryClient.setQueryData<FeedMessagesInfiniteData>(messagesKey, (prev) =>
        appendToNewestPage(prev, (newest) => ({
          ...newest,
          messages: [...(newest.messages ?? []), optimistic],
        })),
      );
      queryClient.setQueriesData<FeedMessageContext>({ queryKey: ["feed", "context", channelId] }, current => current && current.root_id === parentId ? { ...current, messages: [...current.messages, optimistic] } : current);
      return { optimisticId: optimistic.id };
    },
    onError: (_error, _input, context) => {
      if (!context?.optimisticId) return;
      const drop = (rows: FeedMessage[]) => rows.filter(row => row.id !== context.optimisticId);
      queryClient.setQueryData<FeedMessagesInfiniteData>(messagesKey, current => current ? { ...current, pages: current.pages.map(page => ({ ...page, messages: drop(page.messages ?? []) })) } : current);
      queryClient.setQueriesData<FeedMessageContext>({ queryKey: ["feed", "context", channelId] }, current => current ? { ...current, messages: drop(current.messages) } : current);
    },
    onSuccess: ({ message }, _input, context) => {
      const replace = (rows: FeedMessage[]) => [...rows.filter(row => row.id !== context?.optimisticId && row.id !== message.id), { ...message, can_edit: true, can_delete: true }].sort((a, b) => a.created_at.localeCompare(b.created_at));
      queryClient.setQueryData<FeedMessagesInfiniteData>(messagesKey, current => appendToNewestPage(current, page => ({ ...page, messages: replace(page.messages ?? []) })));
      queryClient.setQueriesData<FeedMessageContext>({ queryKey: ["feed", "context", channelId] }, current => current && current.root_id === message.parent_id ? { ...current, messages: replace(current.messages) } : current);
    },
    onSettled: invalidate,
  });

  const edit = useMutation({
    mutationFn: async ({ messageId, body }: { messageId: string; body: string }) => {
      const res = await apiFetch(`${base}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: messageId, body }),
      });
      if (!res.ok) throw await feedError(res, `edit failed ${res.status}`);
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (messageId: string) => {
      const res = await apiFetch(`${base}/messages?message_id=${encodeURIComponent(messageId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw await feedError(res, `delete failed ${res.status}`);
    },
    onSuccess: invalidate,
  });

  const react = useMutation({
    mutationFn: async ({ messageId, emoji }: { messageId: string; emoji: string }) => {
      const res = await apiFetch(`${base}/messages/reaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: messageId, emoji }),
      });
      if (!res.ok) {
        throw await feedError(res, `react failed ${res.status}`);
      }
      return (await res.json()) as { reactions?: Record<string, string[]> };
    },
    // Patch with the server's authoritative map (same pattern as the other
    // lanes) — no rollback bookkeeping, and the poll can't resurrect stale
    // state afterwards.
    onSuccess: ({ reactions }, { messageId }) => {
      queryClient.setQueriesData<FeedMessageContext>({ queryKey: ["feed", "context", channelId] }, current => current ? { ...current, messages: current.messages.map(row => row.id === messageId ? { ...row, reactions: reactions ?? {} } : row) } : current);
      queryClient.setQueryData<InfiniteData<FeedMessagesPage>>(messagesKey, (current) =>
        current
          ? {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                messages: (page.messages ?? []).map((message) =>
                  message.id === messageId ? { ...message, reactions: reactions ?? {} } : message,
                ),
              })),
            }
          : current,
      );
    },
  });

  return {
    send: async input => { await send.mutateAsync({ ...input, clientId: input.clientId ?? crypto.randomUUID() }); },
    edit: edit.mutateAsync,
    remove: remove.mutateAsync,
    react: async (input: { messageId: string; emoji: string }) => {
      await react.mutateAsync(input);
    },
    sending: send.isPending,
  };
}

/**
 * Create a channel. A members channel carries its first roster on the same
 * call — the creator is seeded as its manager server-side, and everyone
 * picked here joins as a plain member.
 */
export function useCreateFeedChannel(): {
  createChannel: (input: CreateFeedChannelInput) => Promise<FeedChannel>;
  creating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (input: CreateFeedChannelInput) => {
      const res = await apiFetch(`/api/feed/channels`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: input.name,
          purpose: input.purpose ?? null,
          visibility: input.visibility,
          user_ids: input.userIds ?? [],
          agent_slugs: input.agentSlugs ?? [],
        }),
      });
      if (!res.ok) {
        throw await feedError(res, `create failed ${res.status}`);
      }
      const body = (await res.json()) as { channel?: FeedChannel };
      if (!body.channel) throw new Error("missing channel");
      return body.channel;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: feedKeys.channels(workspaceSlug) }),
  });
  return { createChannel: mutation.mutateAsync, creating: mutation.isPending };
}

export type CreateFeedChannelInput = {
  name: string;
  purpose?: string | null;
  visibility?: "public" | "members";
  /** Members-channel only: who else starts in its audience. */
  userIds?: string[];
  agentSlugs?: string[];
};

export function useUpdateFeedChannel(): {
  updateChannel: (input: {
    channelId: string;
    name?: string;
    purpose?: string | null;
    archived?: boolean;
  }) => Promise<void>;
  updating: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async ({
      channelId,
      ...patch
    }: {
      channelId: string;
      name?: string;
      purpose?: string | null;
      archived?: boolean;
    }) => {
      const res = await apiFetch(`/api/feed/channels/${encodeURIComponent(channelId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        throw await feedError(res, `update failed ${res.status}`);
      }
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: feedKeys.channels(workspaceSlug) }),
  });
  return { updateChannel: mutation.mutateAsync, updating: mutation.isPending };
}

/**
 * Delete a channel outright — it and its messages, permanently. The creator's
 * (or a workspace admin's) call; archiving is the reversible one.
 */
export function useDeleteFeedChannel(): {
  deleteChannel: (channelId: string) => Promise<void>;
  deleting: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (channelId: string) => {
      const res = await apiFetch(`/api/feed/channels/${encodeURIComponent(channelId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw await feedError(res, `delete failed ${res.status}`);
      }
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: feedKeys.channels(workspaceSlug) }),
  });
  return { deleteChannel: mutation.mutateAsync, deleting: mutation.isPending };
}

/**
 * Walk out of a members channel. Not a roster edit anyone else makes for you,
 * so it has its own endpoint — and it's the last thing this reader can do
 * here: afterwards the channel resolves as one that doesn't exist.
 */
export function useLeaveFeedChannel(): {
  leaveChannel: (channelId: string) => Promise<void>;
  leaving: boolean;
} {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (channelId: string) => {
      const res = await apiFetch(
        `/api/feed/channels/${encodeURIComponent(channelId)}/members/me`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        throw await feedError(res, `leave failed ${res.status}`);
      }
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: feedKeys.channels(workspaceSlug) }),
  });
  return { leaveChannel: mutation.mutateAsync, leaving: mutation.isPending };
}

/**
 * Mark the open channel read — once on open, and again whenever a new newest
 * message arrives while the reader is looking at it. Clearing the dot
 * immediately (via the channels-list cache) keeps the sidebar honest without
 * waiting for the next poll.
 */
export function useMarkChannelRead(channelId: string, parentId?: string | null) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const lastAcknowledged = React.useRef<string | null>(null);
  return React.useCallback(async (messageId: string) => {
    if (lastAcknowledged.current === messageId) return;
    const res = await apiFetch(`/api/feed/channels/${encodeURIComponent(channelId)}/read`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_id: messageId, ...(parentId ? { parent_id: parentId } : {}) }),
    });
    if (!res.ok) return; // Preserve unread state on failure; retry on the next visible pass.
    lastAcknowledged.current = messageId;
    void queryClient.invalidateQueries({ queryKey: feedKeys.channels(workspaceSlug) });
    void queryClient.invalidateQueries({ queryKey: ["feed", "threads", workspaceSlug] });
  }, [apiFetch, channelId, parentId, queryClient, workspaceSlug]);
}

export type FeedMessageContext = { messages: FeedMessage[]; root_id: string; last_read_at: string | null };

export function useFeedMessageContext(channelId: string, messageId: string | null) {
  const fetchJson = useWorkspaceJsonFetcher();
  return useQuery({
    queryKey: ["feed", "context", channelId, messageId],
    queryFn: ({ signal }) => fetchJson<FeedMessageContext>(`/api/feed/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId ?? "")}`, { signal }),
    enabled: !!messageId && !messageId.startsWith("pending:"),
    retry: (count, error) => !(error instanceof WorkspaceFetchError && [401, 403, 404].includes(error.status)) && count < 2,
    refetchInterval: IDLE_POLL_MS,
  });
}
