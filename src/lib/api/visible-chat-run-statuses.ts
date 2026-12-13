import { ACTIVE_RUN_STATUSES, reconcileActiveRunsAgainstRuntime } from "@/lib/api/background-runs-reconcile";
import type { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Active background-run statuses we surface as a per-thread indicator in
 * the sidebar. The priority is "most active wins" — if a thread has both
 * a running and a queued row (rare, but possible when a retry stacks),
 * `running` takes precedence so the dot reflects what the user can
 * meaningfully act on.
 */
const ACTIVE_RUN_PRIORITY: Record<string, number> = {
  running: 3,
  waiting_approval: 2,
  queued: 1,
};

/**
 * The nav poll includes active threads beyond the history page. Scope its join
 * to the same owned/shared sessions as the history query before reconciling.
 * Other callers already have a page of authorized IDs and only need those.
 */
export async function visibleChatRunStatuses(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  pageIds: string[],
  visibilityFilter?: string,
) {
  const statusBySession = new Map<string, string>();
  const activeSessions: Record<string, string> = {};
  if (pageIds.length === 0) return { statusBySession, activeSessions };

  const runs = admin.from("background_agent_runs")
    .select("id, tenant_id, session_id, runtime_run_id, status, created_at, updated_at, chat_sessions!background_agent_runs_session_id_fkey!inner(channel_platform, agents(slug))")
    .eq("tenant_id", tenantId)
    .eq("chat_sessions.tenant_id", tenantId)
    .in("status", [...ACTIVE_RUN_STATUSES]);
  const { data, error } = await (visibilityFilter
    ? runs.or(visibilityFilter, { referencedTable: "chat_sessions" })
    : runs.in("session_id", pageIds));
  if (error) return { statusBySession, activeSessions: undefined };

  for (const run of await reconcileActiveRunsAgainstRuntime(data ?? [])) {
    const id = run.session_id;
    if (!id || !run.status) continue;
    const previous = statusBySession.get(id);
    if (previous && (ACTIVE_RUN_PRIORITY[previous] ?? 0) >= (ACTIVE_RUN_PRIORITY[run.status] ?? 0)) continue;
    statusBySession.set(id, run.status);
    const session = run.chat_sessions;
    const slug = session?.agents?.slug;
    if (slug && !session.channel_platform && (run.status === "running" || run.status === "queued")) {
      activeSessions[id] = slug;
    } else {
      delete activeSessions[id];
    }
  }
  return { statusBySession, activeSessions };
}
