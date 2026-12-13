import type { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Runs that can own a user row in this session's transcript, oldest first.
 * Include task runs: their kickoff is stored as a user message too. Excluding
 * its run lets that older kickoff claim the first chat run, shifting every
 * later match and making a new send hide the previous, completed answer.
 */
export async function loadRunAnchorTimes(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  sessionId: string,
): Promise<Array<{ id: string; created_at: string }>> {
  const { data } = await admin
    .from("background_agent_runs")
    .select("id, created_at")
    .eq("tenant_id", tenantId)
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true })
    .limit(200);
  return ((data ?? []) as Array<{ id: string; created_at: string | null }>)
    .filter((row): row is { id: string; created_at: string } => Boolean(row.created_at));
}
