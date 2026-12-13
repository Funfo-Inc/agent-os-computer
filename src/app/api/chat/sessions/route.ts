import { NextResponse, type NextRequest } from "next/server";

import { visibleChatRunStatuses } from "@/lib/api/visible-chat-run-statuses";
import { AGENT_SLUG_RE } from "@/lib/agents/ownership-stamp";
import { visibleProcessWaits } from "@/lib/api/process-follow-up-sessions";
import { currentTenant } from "@/lib/api/current-tenant";
import { hasUnreadReply } from "@/lib/chat/unread";
import {
  loadSharedSessionIds,
  loadViewerSessionIds,
} from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Page sizing for the sidebar list. The sidebar polls this endpoint every
 * 10s, so each refresh transfers the top page plus a secondary query into
 * `background_agent_runs` (joined via `IN (sessionIds)`). Capping the
 * default page keeps both bandwidth and the secondary join's IN-list size
 * bounded regardless of how many threads a user has accumulated. Older
 * pages are loaded on demand via `?before=` cursor pagination.
 */
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 200;

type ViewerShareInfo = {
  sharedByUserId: string | null;
  sharedByEmail: string | null;
  sharedByName: string | null;
  sharedAt: string | null;
};

export async function GET(req: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  // Page size + cursor parsing. `before` is the cursor on
  // `last_message_at` from the oldest row the client already has.
  const url = new URL(req.url);
  const limit = parsePageSize(url.searchParams.get("limit"));
  const before = parseCursor(url.searchParams.get("before"));
  // Optional `agent=<slug>`: one agent's threads only. The sidebar's top page
  // spans every agent, so "is there more?" for the agent on screen has to be
  // asked of that agent's threads, not of the whole list.
  const agentSlug = url.searchParams.get("agent");
  if (agentSlug !== null && !AGENT_SLUG_RE.test(agentSlug)) {
    return NextResponse.json(
      { error: "invalid agent" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  let agentId: string | null = null;
  if (agentSlug !== null) {
    const { data: agent, error: agentError } = await admin
      .from("agents")
      .select("id")
      .eq("tenant_id", tenant.tenantId)
      .eq("slug", agentSlug)
      .maybeSingle();
    if (agentError) {
      return NextResponse.json(
        { error: agentError.message },
        { status: 500, headers: NO_STORE },
      );
    }
    if (!agent) {
      return NextResponse.json(
        { sessions: [], hasMore: false },
        { headers: NO_STORE },
      );
    }
    agentId = agent.id;
  }
  // Pre-resolve every session this user is a viewer on. We union the
  // resulting id set with the owner filter via a single `.or(...)` so
  // ordering / pagination stay on one query (and Postgres can use the
  // existing pinned/last_message_at indexes).
  const viewerSessionIds = await loadViewerSessionIds(admin, {
    userId: tenant.userId,
  });

  const baseSelect =
    "id, title, last_message_at, last_reply_at, pinned_at, created_at, agent_id, user_id, delegation, channel_platform, agents ( id, slug, name, model )";
  let query = admin
    .from("chat_sessions")
    .select(baseSelect)
    .eq("tenant_id", tenant.tenantId);
  if (agentId) query = query.eq("agent_id", agentId);

  // PostgREST `or()` takes a comma-separated filter list; each branch
  // is evaluated independently and unioned. We quote the session-id
  // list with parentheses so the IN list is parsed as a single
  // expression. UUIDs from Supabase don't contain commas so we don't
  // need extra escaping, but keep the join explicit to make that
  // assumption obvious.
  //
  // Channel-mirror threads (Lark etc., `channel_platform` non-null) are
  // intentionally excluded here: they used to land in this main chat sidebar
  // alongside web conversations, which was confusing. They now surface only
  // on the agent's "Logs" tab (`GET /api/agents/<id>/channel-threads`), so
  // platform transcripts don't mix with a member's own chats.
  const orBranches = [
    `user_id.eq.${tenant.userId}`,
  ];
  if (viewerSessionIds.length > 0) {
    orBranches.push(`id.in.(${viewerSessionIds.join(",")})`);
  }
  query = query.or(orBranches.join(","));

  if (before) {
    // Keyset pagination on `last_message_at`. Pinned threads always
    // surface in the top page (no cursor); subsequent pages drop them
    // by virtue of the `lt` filter, which is fine because the client
    // already has them. NULL `last_message_at` rows (sessions that
    // never received a message) live at the bottom of the un-cursored
    // sort and are intentionally excluded from cursor pagination —
    // they're typically abandoned drafts the user won't paginate to.
    query = query.lt("last_message_at", before);
  }

  const { data, error } = await query
    // Pinned threads always sort to the top of the sidebar, newest pin
    // first; everything else falls back to most-recent-activity.
    .order("pinned_at", { ascending: false, nullsFirst: false })
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const sessions = data ?? [];

  // Pure-Mastra: chat-transcript content lives in Mastra memory on the
  // tenant's agent computer, but RUN lifecycle (queued/running/waiting_approval/...)
  // stays on the control plane in `background_agent_runs`. The sidebar
  // dot is driven from that table so it correctly reflects streams
  // started in another tab/device, not just this browser session's
  // `streamingConversationIds` registry.
  const includeThreadActivity = !before && !agentSlug && url.searchParams.has("includeWaits");
  const [{ statusBySession, activeSessions }, waitingSessions] = await Promise.all([
    visibleChatRunStatuses(
      admin, tenant.tenantId, sessions.map((session) => session.id),
      includeThreadActivity ? orBranches.join(",") : undefined,
    ),
    includeThreadActivity && sessions.length
      ? visibleProcessWaits(admin, tenant.tenantId, orBranches.join(","))
      : undefined,
  ]);
  // The caller's read stamps for this page, for the unread dot: a thread is
  // unread when a run finished (`last_reply_at`) after they last viewed it.
  const lastReadBySession = await loadLastReadBySession(admin, {
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    sessionIds: sessions.map((session) => session.id),
  });

  // Owner-owned threads in this page that have at least one share row
  // get marked with `is_shared` so the sidebar can render a "shared
  // out" badge for the creator. Skip the lookup if there are no
  // owner-owned rows to avoid a useless query.
  const ownerSessionIds = sessions
    .filter((session) => session.user_id === tenant.userId)
    .map((session) => session.id);
  const sharedSessionIdSet = await loadSharedSessionIds(admin, ownerSessionIds);
  const viewerShareInfoBySession = await loadViewerShareInfo(admin, {
    userId: tenant.userId,
    sessionIds: sessions.map((session) => session.id),
  });
  // Owner emails for shared-with-me rows. The runtime keys a thread's
  // workspace folder off the owner's email, so a viewer needs it to build
  // the right `users/<owner-segment>/workspace/<threadId>/...` path when
  // previewing the thread's files (see workspace-file-ref-context). Owned
  // rows reuse the caller's own email and skip the lookup.
  const sharedOwnerIds = Array.from(
    new Set(
      sessions
        .filter((session) => session.user_id !== tenant.userId)
        .map((session) => session.user_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  );
  const ownerUsersById = await hydrateAuthUsers(admin, sharedOwnerIds);

  const sessionsWithStatus = sessions.map((session) => {
    const isOwner = session.user_id === tenant.userId;
    const shareInfo = isOwner
      ? null
      : viewerShareInfoBySession.get(session.id) ?? null;
    const activeRunStatus = statusBySession.get(session.id) ?? null;
    return {
      ...session,
      owner_user_id: session.user_id,
      owner_email: isOwner
        ? tenant.userEmail
        : (session.user_id
            ? ownerUsersById.get(session.user_id)?.email ?? null
            : null),
      is_owner: isOwner,
      // `is_shared` is only meaningful for owner rows (it answers
      // "have I shared this thread out?"). For shared-with-me rows
      // we don't bother with a second lookup — the UI already knows
      // it's a shared thread because `is_owner === false`.
      is_shared: isOwner && sharedSessionIdSet.has(session.id),
      shared_by_user_id: shareInfo?.sharedByUserId ?? null,
      shared_by_email: shareInfo?.sharedByEmail ?? null,
      shared_by_name: shareInfo?.sharedByName ?? null,
      shared_at: shareInfo?.sharedAt ?? null,
      active_run_status: activeRunStatus,
      has_unread: hasUnreadReply({
        lastReplyAt: session.last_reply_at,
        lastReadAt: lastReadBySession.get(session.id) ?? null,
        activeRunStatus,
        channelPlatform: session.channel_platform,
      }),
    };
  });

  // `hasMore` is a probabilistic indicator: when the page is full we
  // assume there's at least one more row. False positives are harmless
  // (the next page just comes back empty), false negatives are
  // impossible.
  const hasMore = sessions.length === limit;

  return NextResponse.json(
    {
      sessions: sessionsWithStatus, hasMore, waitingSessions,
      activeSessions: includeThreadActivity ? activeSessions : undefined,
    },
    { headers: NO_STORE },
  );
}

function parsePageSize(raw: string | null): number {
  if (!raw) return DEFAULT_PAGE_SIZE;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, parsed);
}

/**
 * The caller's `chat_session_read_state.last_read_at` per session, for the
 * page being listed. One query keyed on the (tenant, user) index; sessions
 * the caller never opened simply have no row.
 */
async function loadLastReadBySession(
  admin: ReturnType<typeof supabaseAdmin>,
  input: { tenantId: string; userId: string; sessionIds: string[] },
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (input.sessionIds.length === 0) return out;
  const { data, error } = await admin
    .from("chat_session_read_state")
    .select("session_id, last_read_at")
    .eq("tenant_id", input.tenantId)
    .eq("user_id", input.userId)
    .in("session_id", input.sessionIds);
  if (error || !data) return out;
  for (const row of data) {
    out.set(row.session_id, row.last_read_at);
  }
  return out;
}

async function loadViewerShareInfo(
  admin: ReturnType<typeof supabaseAdmin>,
  input: { userId: string; sessionIds: string[] },
): Promise<Map<string, ViewerShareInfo>> {
  const out = new Map<string, ViewerShareInfo>();
  if (input.sessionIds.length === 0) return out;
  const { data, error } = await admin
    .from("chat_session_shares")
    .select("session_id, shared_by, shared_at")
    .eq("user_id", input.userId)
    .in("session_id", input.sessionIds);
  if (error || !data) return out;

  const sharedByIds = Array.from(
    new Set(
      data
        .map((row) => (row as { shared_by?: string | null }).shared_by)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  );
  const usersById = await hydrateAuthUsers(admin, sharedByIds);

  for (const row of data) {
    const sessionId = (row as { session_id?: string | null }).session_id;
    if (typeof sessionId !== "string") continue;
    const sharedByUserId = (row as { shared_by?: string | null }).shared_by ?? null;
    const user = sharedByUserId ? usersById.get(sharedByUserId) ?? null : null;
    out.set(sessionId, {
      sharedByUserId,
      sharedByEmail: user?.email ?? null,
      sharedByName: user?.name ?? null,
      sharedAt: (row as { shared_at?: string | null }).shared_at ?? null,
    });
  }
  return out;
}

async function hydrateAuthUsers(
  admin: ReturnType<typeof supabaseAdmin>,
  userIds: string[],
): Promise<Map<string, { email: string | null; name: string | null }>> {
  const out = new Map<string, { email: string | null; name: string | null }>();
  await Promise.all(
    userIds.map(async (userId) => {
      const { data, error } = await admin.auth.admin.getUserById(userId);
      const user = data?.user;
      if (error || !user) return;
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      out.set(userId, {
        email: user.email ?? null,
        name:
          stringMeta(meta.username) ??
          stringMeta(meta.full_name) ??
          stringMeta(meta.name) ??
          null,
      });
    }),
  );
  return out;
}

function stringMeta(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function parseCursor(raw: string | null): string | null {
  if (!raw) return null;
  // Validate the cursor is an ISO timestamp Supabase will accept. A
  // malformed value would otherwise propagate as a 500 from PostgREST.
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}
