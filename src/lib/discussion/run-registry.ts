import "server-only";

import type { DiscussionRunRow } from "@/lib/discussion/agent-runs";
import { feedDiscussionEngine } from "@/lib/feed/feed-agent-runs";
import { artifactDiscussionEngine } from "@/lib/projects/artifact-agent-runs";
import { topicDiscussionEngine } from "@/lib/projects/topic-agent-runs";
import type { supabaseAdmin } from "@/lib/supabase/server";
import { ticketDiscussionEngine } from "@/lib/tasks/ticket-agent-runs";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Every discussion surface whose `@agent` mentions run through the shared
 * engine, keyed by its `background_agent_runs.trigger_kind`. The observers
 * that notice a terminal run (keep-runtime-warm stream drain, the runtime
 * sweeper's reconcile route, the UI-poll `reconcileActiveRunsAgainstRuntime`)
 * dispatch through here instead of calling each surface's reconciler in turn —
 * one row fetch, one reconcile.
 */
const DISCUSSION_ENGINES: ReadonlyArray<{
  triggerKind: string;
  reconcileRun(admin: SupabaseAdmin, run: DiscussionRunRow): Promise<boolean>;
}> = [
  topicDiscussionEngine,
  ticketDiscussionEngine,
  feedDiscussionEngine,
  artifactDiscussionEngine,
];

/**
 * Reconcile a terminal discussion-mention run, whichever surface it belongs
 * to. Returns false for runs that aren't discussion runs (e.g. a ticket's own
 * scheduled run) — those have their own reconcilers.
 */
export async function reconcileDiscussionRunById(
  admin: SupabaseAdmin,
  runId: string,
): Promise<boolean> {
  if (!runId) return false;
  const { data, error } = await admin
    .from("background_agent_runs")
    .select("id, tenant_id, agent_id, status, last_error, metadata, runtime_run_id, trigger_kind")
    .eq("id", runId)
    .maybeSingle();
  if (error || !data) return false;
  const row = data as DiscussionRunRow & { trigger_kind: string | null };
  const engine = DISCUSSION_ENGINES.find((entry) => entry.triggerKind === row.trigger_kind);
  if (!engine) return false;
  return engine.reconcileRun(admin, row);
}
