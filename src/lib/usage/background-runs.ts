import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import { isForegroundTriggerKind } from "@/lib/tasks/foreground-trigger-kinds";

import type { DateWindow } from "./runtime-usage";

export type BackgroundRunAgentVolume = {
  name: string;
  slug: string | null;
  /** Every run in the window: chat turns and background runs alike. */
  total: number;
  /** Failed background runs: the ones the agent's Run history lists. */
  failed: number;
  /** Failed chat turns (`FOREGROUND_TRIGGER_KINDS`): Run history leaves them
   *  out, so they are counted apart and opened in their chat instead. */
  failedChats: number;
  /** The viewer's own chat with the newest failed chat turn; null when none
   *  is theirs, so nothing links into someone else's chat. */
  failedChatSessionId: string | null;
};

export type BackgroundRunVolume = {
  total: number;
  failed: number;
  failedChats: number;
  agents: BackgroundRunAgentVolume[];
};

type RunRow = {
  agent_id: string | null;
  status: string | null;
  trigger_kind: string | null;
  session_id: string | null;
  created_at: string;
};

/**
 * Per-agent run counts in the window. Resolve the DB agent ID to its slug so
 * the UI joins it to traces and token usage by the same identity. Row-fetch +
 * group in JS: runs are low-volume, and the generous limit only trims
 * pathological windows.
 *
 * These come from the control-plane DB, NOT the runtime, so they survive the
 * cases the trace lane can't report: an asleep runtime, runs that died
 * abnormally, and days the runtime's store has already let go.
 *
 * Failures are split the way they can be opened: a failed background run is
 * on the agent's Run history; a failed chat turn is only in its chat, which
 * this hands back only to the person whose chat it is (`viewerUserId`).
 */
export async function loadBackgroundRunVolume(
  tenantId: string,
  window: DateWindow,
  viewerUserId: string | null = null,
): Promise<BackgroundRunVolume> {
  const admin = supabaseAdmin();
  const { data: runs, error } = await admin
    .from("background_agent_runs")
    .select("agent_id, status, trigger_kind, session_id, created_at")
    .eq("tenant_id", tenantId)
    .gte("created_at", window.start)
    .lte("created_at", window.end)
    .limit(10_000);
  if (error || !runs || runs.length === 0) return { total: 0, failed: 0, failedChats: 0, agents: [] };

  const byAgent = new Map<string, {
    total: number; failed: number; failedChats: number; failedChatRuns: RunRow[];
  }>();
  for (const run of runs as RunRow[]) {
    const key = run.agent_id ?? "unknown";
    const entry = byAgent.get(key) ?? { total: 0, failed: 0, failedChats: 0, failedChatRuns: [] };
    entry.total += 1;
    if (run.status === "failed") {
      if (!isForegroundTriggerKind(run.trigger_kind)) entry.failed += 1;
      else {
        entry.failedChats += 1;
        entry.failedChatRuns.push(run);
      }
    }
    byAgent.set(key, entry);
  }

  const agentIds = [...byAgent.keys()].filter((id) => id !== "unknown");
  const failedChatSessions = [...new Set([...byAgent.values()]
    .flatMap((entry) => entry.failedChatRuns.map((run) => run.session_id))
    .filter((id): id is string => Boolean(id)))];
  const [{ data: agentRows }, viewerSessions] = await Promise.all([
    agentIds.length
      ? admin.from("agents").select("id, name, slug").eq("tenant_id", tenantId).in("id", agentIds)
      : Promise.resolve({ data: [] as { id: string; name: string; slug: string }[] }),
    viewerChatSessions(tenantId, viewerUserId, failedChatSessions),
  ]);
  const nameById = new Map(
    (agentRows ?? []).map((a) => [a.id as string, { name: a.name as string, slug: a.slug as string }]),
  );

  const agents = [...byAgent.entries()].map(([agentId, counts]) => {
    const newestOwn = counts.failedChatRuns
      .filter((run) => run.session_id && viewerSessions.has(run.session_id))
      .reduce<RunRow | null>((newest, run) => (!newest || run.created_at > newest.created_at ? run : newest), null);
    return {
      name: nameById.get(agentId)?.name ?? "Unknown",
      slug: nameById.get(agentId)?.slug ?? null,
      total: counts.total,
      failed: counts.failed,
      failedChats: counts.failedChats,
      failedChatSessionId: newestOwn?.session_id ?? null,
    };
  });
  agents.sort((a, b) =>
    b.failed + b.failedChats - (a.failed + a.failedChats) || b.total - a.total || a.name.localeCompare(b.name));
  return {
    total: agents.reduce((sum, a) => sum + a.total, 0),
    failed: agents.reduce((sum, a) => sum + a.failed, 0),
    failedChats: agents.reduce((sum, a) => sum + a.failedChats, 0),
    agents,
  };
}

/** The ones among `sessionIds` that are `viewerUserId`'s own chats. */
async function viewerChatSessions(
  tenantId: string,
  viewerUserId: string | null,
  sessionIds: string[],
): Promise<Set<string>> {
  if (!viewerUserId || sessionIds.length === 0) return new Set();
  const { data } = await supabaseAdmin()
    .from("chat_sessions")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("user_id", viewerUserId)
    .in("id", sessionIds);
  return new Set(((data ?? []) as { id: string }[]).map((row) => row.id));
}
