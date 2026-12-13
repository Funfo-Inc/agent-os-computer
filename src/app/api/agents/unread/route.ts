import { NextResponse } from "next/server";

import {
  ACTIVE_RUN_STATUSES,
  type ActiveRunRow,
  reconcileActiveRunsAgainstRuntime,
} from "@/lib/api/background-runs-reconcile";
import { currentTenant } from "@/lib/api/current-tenant";
import { THREAD_SUMMARY_BATCH } from "@/lib/chat/thread-summary";
import { unreadThreadsByAgent } from "@/lib/chat/unread";
import { supabaseAdmin, supabaseRequestViewer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Newest-reply-first ceiling on the threads considered. An unread thread is
 * by definition one whose reply landed after the reader last looked, so the
 * unread ones cluster at the top of this order; a reader with more replied
 * threads than this has long since stopped reading the tail.
 */
const MAX_SESSIONS = 500;

/**
 * GET /api/agents/unread
 *
 * How many of the caller's chat threads with each agent carry an unread
 * reply: agent slug → count. Powers the badge on the sidebar's Agent Members
 * rows — the same fact the thread rows show one at a time, rolled up per
 * agent so a reply from an agent whose panel isn't open is still visible.
 *
 * Same scope as `GET /api/chat/sessions` (owned + shared-with-me, never
 * channel-mirror threads) and the same rule (`hasUnreadReply`), so a count
 * here is exactly the number of dotted rows there. Active runs are checked
 * only for threads that would otherwise count, and reconciled against the
 * runtime like the sessions list does, so a stale "running" row can neither
 * hide a reply nor a finished run keep one hidden.
 *
 * Returns totals and their matching IDs per agent. Titles load only when requested.
 */
export async function GET(request: Request) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const viewer = await supabaseRequestViewer(request);
  const { data, error } = await viewer.from("chat_sessions")
    .select("id, last_reply_at, channel_platform, agents!inner(slug), chat_session_shares(), chat_session_read_state(last_read_at)")
    .eq("tenant_id", tenant.tenantId)
    .eq("agents.tenant_id", tenant.tenantId)
    .eq("chat_session_shares.user_id", tenant.userId)
    .or(`user_id.eq.${tenant.userId},chat_session_shares.not.is.null`)
    .eq("chat_session_read_state.user_id", tenant.userId)
    .eq("chat_session_read_state.tenant_id", tenant.tenantId)
    .is("channel_platform", null)
    .not("user_id", "is", null)
    .not("last_reply_at", "is", null)
    .order("last_reply_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(MAX_SESSIONS);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  // RLS admits owned and explicitly shared chats; the left embed supplies
  // only this reader's stamp and keeps never-read threads in the window.
  const lastReadBySession = new Map<string, string>();
  const sessions = (data ?? []).map((row) => {
    const stamp = row.chat_session_read_state[0]?.last_read_at;
    if (stamp) lastReadBySession.set(row.id, stamp);
    const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
    return {
      id: row.id,
      agentSlug: agent?.slug ?? null,
      lastReplyAt: row.last_reply_at,
      channelPlatform: row.channel_platform,
    };
  });
  if (sessions.length === 0) {
    return NextResponse.json({ agents: {}, threads: {} }, { headers: NO_STORE });
  }

  // Only the threads that would count need the (runtime round-trip) active
  // check — usually a handful, not the whole page.
  const candidateIds = sessions
    .filter((session) => {
      const lastRead = lastReadBySession.get(session.id);
      return !lastRead || (session.lastReplyAt ?? "") > lastRead;
    })
    .map((session) => session.id);
  const activeRunStatusBySession = new Map<string, string>();
  // Bound each PostgREST URL even when all 500 threads have unread replies.
  for (let offset = 0; offset < candidateIds.length; offset += THREAD_SUMMARY_BATCH) {
    const ids = candidateIds.slice(offset, offset + THREAD_SUMMARY_BATCH);
    const { data: runRows, error: runError } = await supabaseAdmin()
      .from("background_agent_runs")
      .select("id, tenant_id, session_id, runtime_run_id, status, created_at, updated_at")
      .eq("tenant_id", tenant.tenantId)
      .in("session_id", ids)
      .in("status", [...ACTIVE_RUN_STATUSES]);
    if (runError) return NextResponse.json({ error: runError.message }, { status: 500, headers: NO_STORE });
    const rows = ((runRows ?? []) as ActiveRunRow[]).filter(
      (row) => typeof row.session_id === "string",
    );
    for (const row of await reconcileActiveRunsAgainstRuntime(rows)) {
      if (typeof row.session_id === "string" && row.status) {
        activeRunStatusBySession.set(row.session_id, row.status);
      }
    }
  }

  const threads = unreadThreadsByAgent(sessions, lastReadBySession, activeRunStatusBySession);
  const agents = Object.fromEntries(Object.entries(threads).map(([slug, ids]) => [slug, ids.length]));
  return NextResponse.json(
    { agents, threads },
    { headers: NO_STORE },
  );
}
