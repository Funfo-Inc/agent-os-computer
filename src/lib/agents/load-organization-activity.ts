import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { latestActivityTime, type AgentActivitySummary } from "./organization-activity";

const PAGE_SIZE = 200;

/**
 * Coarse presence metadata for the Organization roster, like active-runs and
 * recent-users: no message text, participants, connection secrets or errors.
 * Each embedded relation returns its latest timestamp per agent, so a busy
 * agent cannot push a quieter one's history beyond a global row limit.
 * Start and completion are separate: overlapping runs can finish out of order.
 */
export async function loadOrganizationActivity(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<Record<string, AgentActivitySummary>> {
  const agents: Record<string, AgentActivitySummary> = {};
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin.from("agents").select(`
      slug,
      chats:chat_sessions(last_message_at),
      run_starts:background_agent_runs(started_at),
      run_ends:background_agent_runs(completed_at),
      turn_starts:agent_turns(first_frame_at),
      turn_ends:agent_turns(completed_at)
    `)
      .eq("tenant_id", tenantId)
      .eq("chats.tenant_id", tenantId)
      .eq("run_starts.tenant_id", tenantId)
      .eq("run_ends.tenant_id", tenantId)
      .eq("turn_starts.tenant_id", tenantId)
      .eq("turn_ends.tenant_id", tenantId)
      .order("id")
      .order("last_message_at", { referencedTable: "chats", ascending: false, nullsFirst: false })
      .order("started_at", { referencedTable: "run_starts", ascending: false, nullsFirst: false })
      .order("completed_at", { referencedTable: "run_ends", ascending: false, nullsFirst: false })
      .order("first_frame_at", { referencedTable: "turn_starts", ascending: false, nullsFirst: false })
      .order("completed_at", { referencedTable: "turn_ends", ascending: false, nullsFirst: false })
      .limit(1, { referencedTable: "chats" })
      .limit(1, { referencedTable: "run_starts" })
      .limit(1, { referencedTable: "run_ends" })
      .limit(1, { referencedTable: "turn_starts" })
      .limit(1, { referencedTable: "turn_ends" })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      agents[row.slug] = {
        lastActiveAt: latestActivityTime([
          row.chats[0]?.last_message_at,
          row.run_starts[0]?.started_at,
          row.run_ends[0]?.completed_at,
          row.turn_starts[0]?.first_frame_at,
          row.turn_ends[0]?.completed_at,
        ]),
        connectionIssue: false,
      };
    }
    if ((data?.length ?? 0) < PAGE_SIZE) break;
  }
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin.from("channel_connections")
      .select("agent_slug")
      .eq("tenant_id", tenantId)
      .eq("status", "error")
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      if (Object.hasOwn(agents, row.agent_slug)) agents[row.agent_slug].connectionIssue = true;
    }
    if ((data?.length ?? 0) < PAGE_SIZE) break;
  }
  return agents;
}
