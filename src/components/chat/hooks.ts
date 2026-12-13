"use client";

import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as React from "react";

import { localRangeInstants } from "@/components/audit/date-range";
import { applyAgentRowPatch } from "@/components/chat/agent-row-patch";
import { formatChatRelative } from "@/components/chat/chat-relative-time";
import { carryLiveSlugs } from "@/components/chat/runtime-live-slugs";
import { mergeRuntimeConversations } from "@/components/chat/runtime-conversations";
import { RUNTIME_SLEEP_CHANGED_EVENT } from "@/components/chat/runtime-sleep-context";
import { drainApprovalStream } from "@/components/chat/stream-parsers";
import { resolveSidebarUnread } from "@/lib/chat/unread";
import { isNoAgentComputerError } from "@/lib/api/no-agent-computer";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import {
  approvalsKeys,
  auditKeys,
  chatKeys,
  invitationsKeys,
  notificationsKeys,
} from "@/lib/query/keys";
import { WorkspaceFetchError, useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import type {
  Agent,
  AgentSummariesResponse,
  AuditArchiveRangeResponse,
  AuditArchiveTracesResponse,
  AuditTraceDetailResponse,
  AuditTracesResponse,
  AuditTraceStatusFilter,
  ApprovalInboxTab,
  ChatConversation,
  InboxMetricsRange,
  InboxNotificationsResponse,
  InboxObservabilityResponse,
  PendingApprovalItem,
  PendingApprovalsResponse,
  PendingWorkspaceInvitationsResponse,
  RuntimeAgentRow,
  RuntimeAgentsResponse,
  RuntimeAgentsState,
  RuntimeChatSessionRow,
  RuntimeChatSessionsResponse,
  WorkspaceUsageResponse,
} from "@/components/shell/types";

export { formatChatRelative };

export function runtimeAgentToFleetAgent(
  row: RuntimeAgentRow,
  runtimeSlugs: Set<string>,
): Agent {
  // `live` = loaded in the runtime right now → drives the "running" status
  // and the detail header's "loaded" badge.
  const live = runtimeSlugs.has(row.slug);
  const publishStatus = row.editor_status === "archived" ? "archived" : "published";
  return {
    id: row.slug,
    name: row.name,
    handle: `@${row.slug}`,
    templateId: row.template_id ?? null,
    status: row.status === "active" && live ? "running" : row.status === "failed" ? "suspended" : "starting",
    description: row.description,
    profileHtml: row.profile_html ?? null,
    instructions: row.instructions,
    communicationRules: row.communicationRules,
    systemPrompt: row.systemPrompt,
    runtimeLive: live,
    publishStatus,
    activeVersionId: row.activeVersionId ?? null,
    publishedVersionId: row.publishedVersionId ?? null,
    activeVersionNumber: row.activeVersionNumber ?? null,
    publishedVersionNumber: row.publishedVersionNumber ?? null,
    activeVersionCreatedAt: row.activeVersionCreatedAt ?? null,
    publishedVersionCreatedAt: row.publishedVersionCreatedAt ?? null,
    toolNames: row.tool_names ?? [],
    mcpClientIds: row.mcp_client_ids ?? [],
    skillNames: row.skill_names ?? [],
    subagentSlugs: row.subagent_slugs ?? [],
    skillsFormat: row.skillsFormat ?? "xml",
    resumeLatencyMs: live ? 200 : 0,
    storageUsedGb: 0,
    storageCapGb: 1,
    burnPerHour: 0,
    costPerRun: 0,
    llmProvider: row.model ?? "unknown",
    channels: ["Runtime API"],
    skills: row.skill_names?.length ?? 0,
    kind: row.kind === "serverless" ? "serverless" : "standard",
    runVisibility: row.run_visibility === "private" ? "private" : "public",
    canRun: row.can_run ?? true,
    isOwner: row.is_owner ?? false,
    // Fail closed: an undecorated row (e.g. a PATCH echo spliced in before the
    // next /api/agents refetch) must not unlock editing.
    canEdit: row.can_edit ?? false,
    canChangeModel: row.can_change_model ?? false,
    canDelete: row.can_delete ?? false,
    ownerUserId: row.owner_user_id ?? null,
    clonedFromAgentId: row.cloned_from_agent_id ?? null,
    cloneable: row.cloneable ?? false,
    chatHistorySharedAt: row.chat_history_shared_at ?? null,
    dbId: row.id ?? null,
  };
}

/**
 * Patch one agent row in the shared `/api/agents` cache, for a caller that has
 * a settled server response and shouldn't have to wait for the next list read
 * to show it (see `applyAgentRowPatch` for why that wait is visible).
 *
 * Deliberately not part of `useRuntimeAgents`: this subscribes to nothing, so a
 * component can correct the cache without also acquiring the query, its window
 * listeners, and a second refetch on every `agent-os:agent-saved`. Both agent
 * hooks read the same query key, so one patch updates every surface at once.
 */
export function useAgentRowPatch(): (slug: string, patch: Partial<RuntimeAgentRow>) => void {
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  return React.useCallback(
    (slug, patch) => {
      queryClient.setQueryData<RuntimeAgentsResponse>(
        chatKeys.runtimeAgents(workspaceSlug),
        (current) => applyAgentRowPatch(current, slug, patch),
      );
    },
    [queryClient, workspaceSlug],
  );
}

/**
 * The slim agent list (`GET /api/agents?view=summary`, Supabase only). The full
 * `/api/agents` waits on the agent computer, which resolves every agent's
 * active version — seconds on a large workspace — so the sidebar's agent rows
 * paint from this one-round-trip list until the full one lands. Never fetched
 * once the full list is cached.
 *
 * Call it BEFORE the full query: within a component, hook order is request
 * order, and behind an HTTP/1.1 server (local dev) the browser's six-socket cap
 * otherwise queues it behind the full list and the rest of the shell's
 * mount-time reads, landing it no sooner than the list it stands in for.
 */
/**
 * The one fetch every subscriber of `chatKeys.runtimeAgents` uses. A read that
 * failed while the agent computer is awake keeps the last known loaded agents
 * for a while (`carryLiveSlugs`) instead of reporting none, which painted
 * every agent "Unavailable" whenever a busy computer missed the 10 s budget.
 */
export function useRuntimeAgentsFetch(): (signal?: AbortSignal) => Promise<RuntimeAgentsResponse> {
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  return React.useCallback(
    async (signal) =>
      carryLiveSlugs(
        await fetchJson<RuntimeAgentsResponse>("/api/agents", { signal }),
        queryClient.getQueryData<RuntimeAgentsResponse>(chatKeys.runtimeAgents(workspaceSlug)),
        Date.now(),
      ),
    [fetchJson, queryClient, workspaceSlug],
  );
}

function useAgentSummaries(): AgentSummariesResponse | undefined {
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  // Read the cache, not the full query's result: that query is declared after
  // this one. Its arrival re-renders the caller, which flips this off.
  const fullListCached =
    queryClient.getQueryData(chatKeys.runtimeAgents(workspaceSlug)) !== undefined;
  const query = useQuery({
    queryKey: chatKeys.agentSummaries(workspaceSlug),
    enabled: Boolean(workspaceSlug) && !fullListCached,
    queryFn: ({ signal }) =>
      fetchJson<AgentSummariesResponse>("/api/agents?view=summary", { signal }),
    refetchOnWindowFocus: false,
  });
  return query.data;
}

export function useRuntimeAgents(): RuntimeAgentsState & {
  fleetAgents: Agent[];
  refreshAgents: (signal?: AbortSignal) => Promise<void>;
  updateAgent: (agent: RuntimeAgentRow) => void;
  removeAgent: (slug: string) => void;
  /** A background /api/agents refetch is in flight over an already-rendered list. */
  refreshing: boolean;
} {
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const fetchRuntimeAgents = useRuntimeAgentsFetch();
  // Not read here — the shell calls this hook first, so subscribing the
  // summary now is what sends its request ahead of the full list below.
  useAgentSummaries();
  const query = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: ({ signal }) => fetchRuntimeAgents(signal),
  });
  // "Settled" = the cached snapshot carries a real runtime verdict: agents
  // listed (ok), the agent computer asleep, or a recent good answer carried
  // over a failed read. ok:false with none of those is the aborted/unreachable
  // case — its all-grey status dots are a lie, so while the refetch is in
  // flight the fleet shows loading skeletons instead of presenting that stale
  // snapshot as final. Once a settled snapshot exists, background refetches
  // don't flash skeletons.
  const runtimeSettled =
    (query.data?.runtime.ok ?? false) ||
    (query.data?.runtime.asleep ?? false) ||
    (query.data?.runtime.slugsCarried ?? false);
  const state: RuntimeAgentsState = React.useMemo(
    () => ({
      loading: query.isLoading || (query.isFetching && !runtimeSettled),
      error: query.error instanceof Error ? query.error.message : null,
      agents: query.data?.agents ?? [],
      runtimeOk: query.data?.runtime.ok ?? false,
      runtimeError: query.data?.runtime.error ?? null,
      runtimeAsleep: query.data?.runtime.asleep ?? false,
      runtimeSlugs: query.data?.runtime.slugs ?? [],
      mountedSlugs: query.data?.runtime.mountedSlugs ?? [],
      mismatches: query.data?.runtime.mismatches ?? { onlyInSupabase: [], onlyInRuntime: [] },
      capabilities: query.data?.capabilities ?? null,
    }),
    [query.data, query.error, query.isLoading, query.isFetching, runtimeSettled],
  );

  const refreshAgents = React.useCallback(async () => {
    if (!workspaceSlug) return;
    await query.refetch();
  }, [query, workspaceSlug]);

  // Imperative single-row update. After a successful PATCH the caller can hand
  // us the updated agent row and we splice it into local state — no /api/agents
  // refetch, no loading flicker, no array-identity churn that would force every
  // descendant of AgentDetail (tabs, sheets, MCP/skill lists) to remount.
  const updateAgent = React.useCallback((updated: RuntimeAgentRow) => {
    queryClient.setQueryData<RuntimeAgentsResponse>(chatKeys.runtimeAgents(workspaceSlug), (current) => {
      if (!current) return current;
      const idx = current.agents.findIndex(
        (row) => row.id === updated.id || row.slug === updated.slug,
      );
      const next = current.agents.slice();
      if (idx < 0) next.push(updated);
      else next[idx] = { ...next[idx], ...updated };
      return { ...current, agents: next };
    });
  }, [queryClient, workspaceSlug]);

  // Imperative single-row removal, the mirror of updateAgent. A DELETE that has
  // already returned 200 is settled truth, so the row leaves the list on the
  // spot instead of lingering for the length of an /api/agents round-trip (which
  // also probes the runtime, and can take seconds on a cold start) — that lag is
  // what made a deleted agent look like it was still there. The refetch that
  // follows only confirms it; if it somehow still lists the agent, the row comes
  // back rather than us pretending it's gone.
  const removeAgent = React.useCallback((slug: string) => {
    queryClient.setQueryData<RuntimeAgentsResponse>(
      chatKeys.runtimeAgents(workspaceSlug),
      (current) =>
        current
          ? { ...current, agents: current.agents.filter((row) => row.slug !== slug) }
          : current,
    );
  }, [queryClient, workspaceSlug]);

  React.useEffect(() => {
    const onAgentsChanged = () => void refreshAgents();
    // Deletes carry the slug, so drop the row before the refetch lands and let
    // the refetch merely confirm it. Fires from both delete call sites (fleet
    // row menu and the agent-detail actions menu).
    const onAgentDeleted = (event: Event) => {
      const slug = (event as CustomEvent<{ slug?: string }>).detail?.slug;
      if (slug) removeAgent(slug);
      void refreshAgents();
    };
    window.addEventListener("agent-os:runtime-created", onAgentsChanged);
    window.addEventListener("agent-os:agent-saved", onAgentsChanged);
    window.addEventListener("agent-os:agent-deleted", onAgentDeleted);
    // Re-read live slugs when the runtime's sleep state flips — the green
    // "running" dots depend on the runtime being reachable at fetch time.
    window.addEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onAgentsChanged);
    return () => {
      window.removeEventListener("agent-os:runtime-created", onAgentsChanged);
      window.removeEventListener("agent-os:agent-saved", onAgentsChanged);
      window.removeEventListener("agent-os:agent-deleted", onAgentDeleted);
      window.removeEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onAgentsChanged);
    };
  }, [refreshAgents, removeAgent]);

  const runtimeSlugs = React.useMemo(() => new Set(state.runtimeSlugs), [state.runtimeSlugs]);

  const fleetAgents = React.useMemo(
    () => state.agents.map((agent) => runtimeAgentToFleetAgent(agent, runtimeSlugs)),
    [state.agents, runtimeSlugs],
  );

  return {
    ...state,
    fleetAgents,
    refreshAgents,
    updateAgent,
    removeAgent,
    refreshing: query.isFetching && !state.loading,
  };
}

export function useChatRuntimeAgents(
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>,
): RuntimeAgentsState & {
  /** Agent rows are on screen — from the full list or, until it lands, the summary. */
  listReady: boolean;
} {
  const workspaceSlug = useWorkspaceSlug();
  const fetchRuntimeAgents = useRuntimeAgentsFetch();
  const summaries = useAgentSummaries();
  const query = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: ({ signal }) => fetchRuntimeAgents(signal),
  });
  // Agent rows paint from the summary until the full list lands.
  const listAgents = query.data?.agents ?? summaries?.agents;
  const state: RuntimeAgentsState = React.useMemo(
    () => ({
      loading: query.isLoading,
      error: query.error instanceof Error ? query.error.message : null,
      agents: query.data?.agents ?? [],
      runtimeOk: query.data?.runtime.ok ?? false,
      runtimeError: query.data?.runtime.error ?? null,
      runtimeAsleep: query.data?.runtime.asleep ?? false,
      runtimeSlugs: query.data?.runtime.slugs ?? [],
      mountedSlugs: query.data?.runtime.mountedSlugs ?? [],
      mismatches: query.data?.runtime.mismatches ?? { onlyInSupabase: [], onlyInRuntime: [] },
      capabilities: query.data?.capabilities ?? null,
    }),
    [query.data, query.error, query.isLoading],
  );

  const refreshAgents = React.useCallback(async () => {
    if (!workspaceSlug) return;
    await query.refetch();
  }, [query, workspaceSlug]);

  React.useEffect(() => {
    if (listAgents) {
      setConversations((prev) => mergeRuntimeConversations(prev, listAgents));
    }
  }, [listAgents, setConversations]);

  React.useEffect(() => {
    const onAgentsChanged = () => void refreshAgents();
    window.addEventListener("agent-os:runtime-created", onAgentsChanged);
    window.addEventListener("agent-os:agent-saved", onAgentsChanged);
    window.addEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onAgentsChanged);
    return () => {
      window.removeEventListener("agent-os:runtime-created", onAgentsChanged);
      window.removeEventListener("agent-os:agent-saved", onAgentsChanged);
      window.removeEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onAgentsChanged);
    };
  }, [refreshAgents]);

  return { ...state, listReady: Boolean(listAgents) };
}

// Foreground poll cadence for `/api/chat/sessions`. Drives the sidebar's
// `serverRunStatus` dot so streams started in another tab/device are
// reflected here within ~10s. The poll suspends while the tab is hidden
// and resumes on `visibilitychange` so background tabs don't hammer the
// API. Cheap query (two indexed selects on Supabase), but no point doing
// it when no one's looking.
const CHAT_SESSIONS_POLL_INTERVAL_MS = 10_000;
// Page size for the sidebar list. The server caps this at 200 — see
// `src/app/api/chat/sessions/route.ts`. 100 is the sweet spot: comfortably
// covers most users' active set without paging, and keeps the secondary
// `IN (sessionIds)` join into `background_agent_runs` bounded.
const CHAT_SESSIONS_PAGE_SIZE = 100;

export type ChatSessionsPagination = {
  activeSessions?: Record<string, string>;
  waitingSessions?: Record<string, string>;
  /**
   * Where older threads begin: the oldest `last_message_at` in the first
   * page, set once that page comes back full. Null means the first page
   * already holds every thread, so no agent has older ones to show. The
   * first page spans every agent, so whether the agent on screen has older
   * threads is its own question: `useAgentOlderSessions` asks it.
   */
  olderCursor: string | null;
  /**
   * True while the FIRST session-index fetch is in flight (no cached data
   * yet). Deep links materialize a local placeholder row before this
   * resolves, so this is the only signal that an apparently-empty thread
   * may actually be a persisted session we haven't heard about yet.
   */
  initialLoading: boolean;
};

export function useChatSessions(
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>,
): ChatSessionsPagination {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  // Fixed at the first full page of this agent computer: later polls move
  // the top page forward, and the threads they push off its end are already
  // in `conversations` (merging never drops a row).
  const [older, setOlder] = React.useState<{
    workspaceSlug: string;
    cursor: string;
  } | null>(null);

  const queryClient = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: chatKeys.sessions(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: async ({ signal, queryKey }) => {
      const body = await fetchJson<RuntimeChatSessionsResponse>(
        `/api/chat/sessions?limit=${CHAT_SESSIONS_PAGE_SIZE}&includeWaits=1`, { signal },
      );
      if (body.waitingSessions === null) {
        // A transient runtime failure cannot declare a watched process finished.
        // Reuse only entries the session list still authorizes on this poll.
        const prior = queryClient.getQueryData<RuntimeChatSessionsResponse>(queryKey)?.waitingSessions;
        const visible = new Set(body.sessions.map((s) => s.id));
        body.waitingSessions = Object.fromEntries(Object.entries(prior ?? {}).filter(([id]) => visible.has(id)));
      }
      return body;
    },
    refetchInterval: CHAT_SESSIONS_POLL_INTERVAL_MS,
  });

  React.useEffect(() => {
    const body = sessionsQuery.data;
    if (!body) return;
    setConversations((prev) => mergePersistedChatSessions(prev, body.sessions));
    if (!body.hasMore || !workspaceSlug) return;
    const oldest = oldestLastMessageAt(body.sessions);
    if (!oldest) return;
    setOlder((prev) =>
      prev?.workspaceSlug === workspaceSlug ? prev : { workspaceSlug, cursor: oldest },
    );
  }, [sessionsQuery.data, setConversations, workspaceSlug]);

  return {
    waitingSessions: sessionsQuery.data?.waitingSessions ?? undefined,
    activeSessions: sessionsQuery.data?.activeSessions,
    olderCursor: older?.workspaceSlug === workspaceSlug ? older.cursor : null,
    initialLoading: sessionsQuery.isLoading,
  };
}

export type AgentOlderSessions = {
  /** True when this agent has threads older than the ones loaded. */
  hasMore: boolean;
  /** True while a `loadOlder()` fetch is in flight. */
  loadingOlder: boolean;
  /**
   * Fetch this agent's next page of older threads. Calls during an
   * in-flight request, or when `hasMore` is false, are no-ops.
   */
  loadOlder: () => void;
};

/**
 * "Show older threads" for one agent's thread list. The sidebar's first
 * page spans every agent, so a full first page says nothing about the agent
 * on screen: a person with 100 chats elsewhere and one with this agent would
 * be offered older threads that don't exist. One row past `olderCursor` for
 * this agent answers it; each press then pages through this agent's threads
 * only.
 */
export function useAgentOlderSessions(
  agentSlug: string | undefined,
  olderCursor: string | null,
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>,
): AgentOlderSessions {
  const apiFetch = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  // Per agent (and agent computer), where the next page starts once a press
  // has loaded one, and whether the server said there is another.
  const [pages, setPages] = React.useState<
    Record<string, { cursor: string; hasMore: boolean }>
  >({});
  const [loadingKey, setLoadingKey] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);
  const key = workspaceSlug && agentSlug ? `${workspaceSlug}/${agentSlug}` : null;
  const paged = key ? pages[key] : undefined;

  const probe = useQuery({
    queryKey: chatKeys.olderSessionsProbe(
      workspaceSlug ?? "",
      agentSlug ?? "",
      olderCursor ?? "",
    ),
    enabled: Boolean(key && olderCursor) && !paged,
    queryFn: ({ signal }) =>
      fetchJson<RuntimeChatSessionsResponse>(
        `/api/chat/sessions?agent=${encodeURIComponent(agentSlug ?? "")}&before=${encodeURIComponent(olderCursor ?? "")}&limit=1`,
        { signal },
      ),
    staleTime: Infinity,
  });

  const hasMore =
    Boolean(key && olderCursor) &&
    (paged ? paged.hasMore : (probe.data?.sessions.length ?? 0) > 0);

  const loadOlder = React.useCallback(() => {
    if (!key || !agentSlug || !olderCursor || !hasMore) return;
    // The button is disabled while loading too; this keeps a double fire
    // from sending the same page twice.
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const cursor = paged?.cursor ?? olderCursor;
    setLoadingKey(key);
    void (async () => {
      try {
        const url = `/api/chat/sessions?agent=${encodeURIComponent(agentSlug)}&limit=${CHAT_SESSIONS_PAGE_SIZE}&before=${encodeURIComponent(cursor)}`;
        const res = await apiFetch(url, { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as RuntimeChatSessionsResponse;
        setConversations((prevConvs) =>
          mergePersistedChatSessions(prevConvs, body.sessions),
        );
        const oldest = oldestLastMessageAt(body.sessions);
        setPages((prev) => ({
          ...prev,
          [key]: {
            cursor: oldest ?? cursor,
            hasMore: Boolean(body.hasMore) && Boolean(oldest),
          },
        }));
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
      } finally {
        inFlightRef.current = false;
        setLoadingKey(null);
      }
    })();
  }, [agentSlug, apiFetch, hasMore, key, olderCursor, paged, setConversations]);

  return { hasMore, loadingOlder: loadingKey !== null && loadingKey === key, loadOlder };
}

/**
 * Newest-first server response → the smallest (oldest) `last_message_at`
 * is at the tail. Skip rows with a null `last_message_at` (sessions that
 * never received a message) — those sit at the absolute bottom of the
 * order and are not paginated through.
 */
function oldestLastMessageAt(
  sessions: RuntimeChatSessionRow[],
): string | null {
  for (let i = sessions.length - 1; i >= 0; i -= 1) {
    const value = sessions[i].last_message_at;
    if (typeof value === "string" && value) return value;
  }
  return null;
}

export function usePendingApprovals(
  status: ApprovalInboxTab = "all",
  page = 0,
  perPage = 50,
) {
  const apiFetch = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const [decidingId, setDecidingId] = React.useState<string | null>(null);
  const [decisionError, setDecisionError] = React.useState<string | null>(null);
  const queryKey = React.useMemo(
    () => approvalsKeys.pending(status, page, perPage, workspaceSlug),
    [page, perPage, status, workspaceSlug],
  );
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        status,
        page: String(page),
        perPage: String(perPage),
      });
      return fetchJson<PendingApprovalsResponse>(
        `/api/approvals?${params.toString()}`,
        { signal },
      );
    },
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);

  const resolveApproval = React.useCallback(
    async (
      approval: PendingApprovalItem,
      approved: boolean,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (decidingId) return { ok: false };
      setDecidingId(approval.id);
      setDecisionError(null);
      try {
        const res = await apiFetch(
          `/api/approvals/${encodeURIComponent(approval.id)}/resolve`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              approved,
              runId: approval.runId,
              toolCallId: approval.toolCallId,
            }),
          },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: unknown;
            detail?: unknown;
          } | null;
          const message =
            typeof body?.error === "string" && body.error
              ? body.error
              : `approval failed: ${res.status}`;
          const detail =
            typeof body?.detail === "string" && body.detail
              ? ` - ${body.detail}`
              : "";
          throw new Error(`${message}${detail}`);
        }
        await drainApprovalStream(res.body);
        const nextStatus = approved ? "approved" : "denied";
        queryClient.setQueryData<PendingApprovalsResponse>(queryKey, (current) => {
          const nextApprovals = (current?.approvals ?? []).map((item) =>
            item.id === approval.id
              ? {
                  ...item,
                  status: nextStatus,
                  decidedAt: new Date().toISOString(),
                }
              : item,
          );
          return {
            ...current,
            approvals:
              current?.status && current.status !== "all"
                ? nextApprovals.filter((item) => item.status === current.status)
                : nextApprovals,
          };
        });
        await queryClient.invalidateQueries({ queryKey: approvalsKeys.all });
        return { ok: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setDecisionError(message);
        return { ok: false, error: message };
      } finally {
        setDecidingId(null);
      }
    },
    [apiFetch, decidingId, queryClient, queryKey],
  );

  return {
    approvals: query.data?.approvals ?? [],
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    page: query.data?.page ?? page,
    perPage: query.data?.perPage ?? perPage,
    total: query.data?.total ?? 0,
    hasMore: query.data?.hasMore ?? false,
    counts:
      query.data?.counts ??
      ({
        pending: 0,
        approved: 0,
        denied: 0,
        all: 0,
      } satisfies Record<ApprovalInboxTab, number>),
    decidingId,
    decisionError,
    refresh,
    resolveApproval,
  };
}

// The audit overview reads live runtime metrics, so background activity (task
// tickets, channel turns) lands while the page is open — poll so those runs
// surface without a manual refresh. Polling is safe against scale-to-zero:
// every read on this path is passive, so a sleeping runtime answers with the
// synthetic asleep marker instead of being woken or kept awake. Interval polls
// pause automatically while the tab is unfocused (react-query default).
const AUDIT_METRICS_REFETCH_MS = 60_000;

export function useInboxObservability(range: InboxMetricsRange) {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: auditKeys.observability(range, workspaceSlug),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ range });
      return fetchJson<InboxObservabilityResponse>(
        `/api/inbox/observability?${params.toString()}`,
        { signal },
      );
    },
    retry: runtimeBootRetry,
    retryDelay: runtimeBootRetryDelay,
    refetchInterval: AUDIT_METRICS_REFETCH_MS,
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return {
    data: query.data ?? null,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    // Runtime scaled to zero — the read returned the asleep 503, not real data.
    asleep: query.data?.asleep ?? false,
    refresh,
  };
}

/**
 * Per-agent token usage for the audit overview's Usage section. Same refresh
 * behavior as the observability lane above (30s staleness + focus refetch +
 * the shared poll interval), so the run counts and the token breakdown move
 * together instead of drifting apart.
 */
export function useWorkspaceUsage(range: InboxMetricsRange) {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: auditKeys.usage(range, workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<WorkspaceUsageResponse>(`/api/usage?range=${range}`, { signal }),
    retry: runtimeBootRetry,
    retryDelay: runtimeBootRetryDelay,
    refetchInterval: AUDIT_METRICS_REFETCH_MS,
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return {
    data: query.data ?? null,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    // Asleep arrives as data (zeros + the flag), not as an error — the route
    // degrades deliberately since retrying can't make a sleeping box answer.
    asleep: query.data?.runtime.asleep ?? false,
    refresh,
  };
}

export function useWorkspaceInvitations() {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: invitationsKeys.list(),
    queryFn: ({ signal }) =>
      fetchJson<PendingWorkspaceInvitationsResponse>("/api/inbox/invitations", { signal }),
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return {
    invitations: query.data?.invitations ?? [],
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    refresh,
  };
}

export const usePendingWorkspaceInvitations = useWorkspaceInvitations;

const NOTIFICATIONS_PAGE_SIZE = 50;

/**
 * The workspace's inbox, one page at a time.
 *
 * Paged because the list was capped at the newest 50 rows with no way past
 * them: anyone who fell behind simply could not reach their older
 * notifications, while the emails for those same rows had all been delivered.
 *
 * `unreadCount` is the server's exact total, deliberately not derived from the
 * loaded pages — the shell's badge reads it, and counting only what happens to
 * be loaded is how a badge starts under-reporting the moment paging matters.
 */
export function useInboxNotifications() {
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const query = useInfiniteQuery({
    queryKey: notificationsKeys.list(workspaceSlug),
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      fetchJson<InboxNotificationsResponse>(
        `/api/inbox/notifications?limit=${NOTIFICATIONS_PAGE_SIZE}${
          pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""
        }`,
        { signal },
      ),
    getNextPageParam: (last) => (last.has_more ? last.next_before ?? null : null),
    retry: (failureCount, error) => {
      if (error instanceof Error && isNoAgentComputerError(error.message)) return false;
      return failureCount < 1;
    },
  });
  const { refetch, fetchNextPage } = query;
  const refresh = React.useCallback(async () => {
    await refetch();
  }, [refetch]);

  React.useEffect(() => {
    const onInboxChanged = () =>
      void queryClient.invalidateQueries({ queryKey: notificationsKeys.list(workspaceSlug) });
    window.addEventListener("agent-os:inbox-changed", onInboxChanged);
    return () => window.removeEventListener("agent-os:inbox-changed", onInboxChanged);
  }, [queryClient, workspaceSlug]);

  // A fresh invitee has no agent computer yet, but the pending invitation they
  // came here to accept still has to render — so this 409 is an empty list,
  // not an error card that would hide it.
  const noWorkspace =
    query.error instanceof Error && isNoAgentComputerError(query.error.message);
  const notifications = React.useMemo(
    () => (query.data?.pages ?? []).flatMap((page) => page.notifications ?? []),
    [query.data],
  );
  // Only the first page carries the totals — a "load more" doesn't change
  // them. Before anything loads, fall back to what is on screen rather than
  // reporting a confident zero.
  const firstPage = query.data?.pages[0];
  return {
    notifications: noWorkspace ? [] : notifications,
    unreadCount: noWorkspace
      ? 0
      : firstPage?.unread_count ??
        notifications.filter((notification) => !notification.readAt).length,
    loading: query.isLoading,
    error: noWorkspace ? null : query.error instanceof Error ? query.error.message : null,
    refresh,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: React.useCallback(() => void fetchNextPage(), [fetchNextPage]),
  };
}

// Traces live on the runtime, so the route proxies it — and for the seconds a
// scaled-to-zero runtime takes to cold-start, the provider reports the service
// as up while its container isn't listening yet, so the proxy 502s on an
// upstream "connection refused". That window is transient, not a failure: ride
// it out with backoff (~30s, enough for a normal boot) while the query stays
// pending so the table keeps its skeleton, instead of flashing an error card
// carrying raw ingress text. The capabilities page rides out the same window
// the same way.
//
// `asleep` is excluded deliberately: a runtime we declined to wake will never
// answer, so retrying is pure delay before the wake prompt the page shows.
const RUNTIME_BOOT_ATTEMPTS = 8;

function isRuntimeBootError(error: unknown): boolean {
  if (!(error instanceof WorkspaceFetchError) || error.asleep) return false;
  return error.status === 502 || error.status === 503;
}

function runtimeBootRetry(failureCount: number, error: unknown): boolean {
  return failureCount < RUNTIME_BOOT_ATTEMPTS && isRuntimeBootError(error);
}

function runtimeBootRetryDelay(attempt: number): number {
  return Math.min(1_500 * 2 ** attempt, 5_000);
}

export function useAuditTraces(
  range: InboxMetricsRange,
  page: number,
  status: AuditTraceStatusFilter = "all",
  options?: { enabled?: boolean },
) {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: auditKeys.traces(range, page, status, workspaceSlug),
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ range, page: String(page), perPage: "25" });
      if (status !== "all") params.set("status", status);
      return fetchJson<AuditTracesResponse>(`/api/audit/traces?${params.toString()}`, {
        signal,
      });
    },
    retry: runtimeBootRetry,
    retryDelay: runtimeBootRetryDelay,
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  const asleep = query.error instanceof WorkspaceFetchError && query.error.asleep;
  return {
    data: query.data ?? null,
    loading: query.isLoading,
    // The wake prompt replaces the error card when the runtime is asleep, so
    // that case reports no error — otherwise the page would render both.
    error: !asleep && query.error instanceof Error ? query.error.message : null,
    asleep,
    refresh,
  };
}

export function useAuditTraceDetail(traceId: string | null) {
  const fetchJson = useWorkspaceJsonFetcher();
  const query = useQuery({
    queryKey: traceId ? auditKeys.trace(traceId) : [...auditKeys.all, "trace", "none"],
    enabled: Boolean(traceId),
    queryFn: ({ signal }) =>
      fetchJson<AuditTraceDetailResponse>(
        `/api/audit/traces/${encodeURIComponent(traceId ?? "")}`,
        { signal },
      ),
    retry: runtimeBootRetry,
    retryDelay: runtimeBootRetryDelay,
  });
  const asleep = query.error instanceof WorkspaceFetchError && query.error.asleep;
  return {
    data: traceId ? query.data ?? null : null,
    loading: Boolean(traceId) && query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    asleep,
  };
}

/** Manifest bounds of the span archive — cheap (Supabase-only, never wakes). */
export function useAuditArchiveRange() {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: auditKeys.archiveRange(workspaceSlug),
    queryFn: ({ signal }) =>
      fetchJson<AuditArchiveRangeResponse>("/api/audit/traces/archive/range", { signal }),
  });
  return {
    data: query.data ?? null,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
  };
}

/**
 * Archived traces for a UTC-day window. Unlike the live lane there is no
 * asleep special-case: opening the Archive tab is an explicit request, and
 * the archive query is an active read that wakes the runtime if needed.
 */
export function useAuditArchiveTraces(
  startDay: string | null,
  endDay: string | null,
  page: number,
  status: AuditTraceStatusFilter = "all",
) {
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const enabled = Boolean(startDay && endDay);
  const query = useQuery({
    queryKey: auditKeys.archiveTraces(startDay ?? "-", endDay ?? "-", page, status, workspaceSlug),
    enabled,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        start: startDay ?? "",
        end: endDay ?? "",
        page: String(page),
        perPage: "25",
      });
      // The days are the viewer's local days; send the exact instants they
      // cover so the server doesn't read them as UTC days.
      const instants = localRangeInstants(startDay ?? "", endDay ?? "");
      if (instants) {
        params.set("startAt", instants.startAt);
        params.set("endAt", instants.endAt);
      }
      if (status !== "all") params.set("status", status);
      return fetchJson<AuditArchiveTracesResponse>(
        `/api/audit/traces/archive?${params.toString()}`,
        { signal },
      );
    },
    retry: runtimeBootRetry,
    retryDelay: runtimeBootRetryDelay,
  });
  const refresh = React.useCallback(async () => {
    await query.refetch();
  }, [query]);
  return {
    data: query.data ?? null,
    loading: enabled && query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
    refresh,
  };
}

/** Full span tree of one archived trace, resolved over the same day window. */
export function useAuditArchiveTraceDetail(
  traceId: string | null,
  startDay: string | null,
  endDay: string | null,
) {
  const fetchJson = useWorkspaceJsonFetcher();
  const enabled = Boolean(traceId && startDay && endDay);
  const query = useQuery({
    queryKey: enabled
      ? auditKeys.archiveTrace(traceId ?? "", startDay ?? "", endDay ?? "")
      : [...auditKeys.all, "archive-trace", "none"],
    enabled,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ start: startDay ?? "", end: endDay ?? "" });
      const instants = localRangeInstants(startDay ?? "", endDay ?? "");
      if (instants) {
        params.set("startAt", instants.startAt);
        params.set("endAt", instants.endAt);
      }
      return fetchJson<AuditTraceDetailResponse>(
        `/api/audit/traces/archive/${encodeURIComponent(traceId ?? "")}?${params.toString()}`,
        { signal },
      );
    },
    retry: runtimeBootRetry,
    retryDelay: runtimeBootRetryDelay,
  });
  return {
    data: enabled ? query.data ?? null : null,
    loading: enabled && query.isLoading,
    error: query.error instanceof Error ? query.error.message : null,
  };
}

function mergePersistedChatSessions(
  prev: ChatConversation[],
  sessions: RuntimeChatSessionRow[],
): ChatConversation[] {
  if (sessions.length === 0) return prev;
  // Both server-loaded sessions and locally-minted threads are keyed by
  // the same UUID (chat_sessions.id == ChatConversation.id). One index
  // by id is all the dedupe we need.
  const byId = new Map(prev.map((c) => [c.id, c] as const));
  const next = [...prev];
  for (const session of sessions) {
    const agent = Array.isArray(session.agents) ? session.agents[0] : session.agents;
    if (!agent?.slug) continue;
    const existing = byId.get(session.id);
    const title = session.title?.trim() || `${agent.name} thread`;
    const isPinned = Boolean(session.pinned_at);
    const delegation = parseSessionDelegation(session.delegation);
    const serverRunStatus = session.active_run_status ?? null;
    // The server defaults `is_owner` to true for pre-share rows
    // returned by older deployments. `is_shared` and `owner_user_id`
    // are only set when the server actually computed them, so fall
    // back to undefined so the UI doesn't render a stale badge.
    const isOwner = session.is_owner ?? true;
    const isShared = session.is_shared === true;
    const ownerUserId = session.owner_user_id ?? null;
    const ownerEmail = session.owner_email ?? null;
    const sharedByUserId = session.shared_by_user_id ?? null;
    const sharedByEmail = session.shared_by_email ?? null;
    const sharedByName = session.shared_by_name ?? null;
    const sharedAt = session.shared_at ?? null;
    const channelPlatform = session.channel_platform ?? null;
    if (existing) {
      const idx = next.findIndex((c) => c.id === existing.id);
      const updated = {
        ...existing,
        title,
        persisted: true,
        // The server listed this session for this caller, so whatever a
        // deep-link access probe concluded earlier is stale — clear both
        // flags. Covers the owner granting access while the "not shared
        // with you" notice is on screen.
        fromDeepLink: false,
        accessDenied: false,
        // Listed here means the caller owns it or it was shared with them —
        // either way they may write in it, so it stops being a chat they
        // only read under "Share chat history".
        historyReader: false,
        historyStartedByName: null,
        runtimeAgentSlug: agent.slug,
        threadAgentSlug: agent.slug,
        runtimeAgentModel: agent.model ?? undefined,
        updatedAt: formatChatRelative(session.last_message_at ?? session.created_at),
        lastMessageAt: session.last_message_at ?? session.created_at,
        createdAt: session.created_at,
        // Viewers can't pin (pinning is owner-only on the server) so
        // we hard-force `saved=false` for non-owner rows even if
        // pinned_at somehow leaked through. Keeps the sidebar invariant
        // "saved => Pinned section" honest.
        saved: isOwner ? isPinned : false,
        delegation,
        serverRunStatus,
        unread: resolveSidebarUnread({
          serverHasUnread: session.has_unread === true,
          lastReplyAt: session.last_reply_at ?? null,
          locallyReadAt: existing.locallyReadAt ?? null,
        }),
        isOwner,
        isShared,
        ownerUserId,
        ownerEmail,
        sharedByUserId,
        sharedByEmail,
        sharedByName,
        sharedAt,
        channelPlatform,
        // Trust `serverRunStatus === "waiting_approval"` as the sole
        // signal here. Do NOT OR with `existing.needsApproval` — that
        // made the badge sticky until a hard refresh even after the
        // user resolved the manual approval.
        needsApproval: serverRunStatus === "waiting_approval",
      };
      if (idx === -1) {
        next.push(updated);
      } else {
        next[idx] = updated;
      }
      continue;
    }
    next.push({
      id: session.id,
      kind: "dm",
      origin: "native",
      title,
      preview: "No messages yet.",
      participants: [agent.name],
      agents: [agent.name],
      runtimeAgentSlug: agent.slug,
      threadAgentSlug: agent.slug,
      runtimeAgentModel: agent.model ?? undefined,
      persisted: true,
      updatedAt: formatChatRelative(session.last_message_at ?? session.created_at),
      lastMessageAt: session.last_message_at ?? session.created_at,
      createdAt: session.created_at,
      unread: session.has_unread === true,
      mention: false,
      needsApproval: serverRunStatus === "waiting_approval",
      saved: isOwner ? isPinned : false,
      priority: "normal",
      delegation,
      messages: [],
      serverRunStatus,
      isOwner,
      isShared,
      ownerUserId,
      ownerEmail,
      sharedByUserId,
      sharedByEmail,
      sharedByName,
      sharedAt,
      channelPlatform,
    });
  }
  return next;
}

const SESSION_DELEGATION_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/**
 * Defensive parser for `chat_sessions.delegation` jsonb on the client.
 * The server already validates before write, but a future schema change
 * or hand-edited row shouldn't blow up the sidebar — anything that
 * doesn't carry the workflow-delegation mode becomes `undefined`.
 */
function parseSessionDelegation(
  input: RuntimeChatSessionRow["delegation"],
): ChatConversation["delegation"] {
  if (!input || typeof input !== "object") return undefined;
  if (input.mode !== "workflow_delegation") return undefined;
  const rawSlugs = Array.isArray(input.target_agent_slugs)
    ? input.target_agent_slugs
    : [];
  const slugs = rawSlugs
    .filter((slug): slug is string => typeof slug === "string")
    .map((slug) => slug.trim().toLowerCase())
    .filter((slug) => SESSION_DELEGATION_SLUG_RE.test(slug));
  return {
    mode: "workflow_delegation",
    target_agent_slugs: Array.from(new Set(slugs)),
  };
}

