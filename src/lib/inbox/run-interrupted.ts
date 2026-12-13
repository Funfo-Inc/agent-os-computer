import "server-only";

import { createInboxNotifications } from "@/lib/inbox/notify";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export const RUN_INTERRUPTED_KIND = "agent_run_interrupted";

/**
 * The stable fragment of the error the runtime's boot crash-recovery stamps
 * onto every run still in flight when the server process restarted — see
 * `recoverOrphanedRuns` in `apps/mastra-runtime/src/background-runs.ts`, which
 * writes "runtime restarted before run completed (fail-fast crash recovery)".
 *
 * Matching on it is what separates "the model or a tool errored" (the agent is
 * alive and already said so in the thread) from "the box died underneath this
 * run" (nothing was written anywhere, the turn is simply gone). Only the second
 * is worth interrupting a human for, so only the second gets a notification.
 *
 * Matched as a prefix fragment, not the whole string: the parenthetical is an
 * explanation for log readers and may be reworded, while the leading clause is
 * the actual contract between the runtime and this module.
 */
export const RUNTIME_CRASH_ERROR_FRAGMENT = "runtime restarted before run";

export function isRuntimeCrashError(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  return text.toLowerCase().includes(RUNTIME_CRASH_ERROR_FRAGMENT);
}

type InterruptedRunRow = {
  id: string;
  tenant_id: string;
  owner_user_id: string | null;
  created_by: string | null;
  agent_id: string | null;
  session_id: string | null;
  task_ticket_id: string | null;
};

/**
 * Tell the run's owner that their turn died with the agent computer.
 *
 * Best-effort by design, like every other notification helper here: this runs
 * inside a status-reconcile path whose actual job is to keep
 * `background_agent_runs` truthful, and a Supabase hiccup while composing a
 * courtesy notification must never abort that or bubble a 500 into a UI read.
 *
 * Deduped on `payload->>runId`. The conditional status transition in the two
 * callers already makes a double-notify unlikely (only the writer that actually
 * flips the row out of an active status calls this), but the two paths — the
 * UI-triggered fast reconcile and the runtime's 5-minute sweeper — race by
 * design, and a duplicate here would be an email, not just a stray row.
 */
export async function notifyRunInterrupted(
  admin: SupabaseAdmin,
  run: InterruptedRunRow,
): Promise<void> {
  try {
    // A ticket run has no human sitting in front of it; the task surfaces its
    // own failure through the ticket's run status and retry comments
    // (src/lib/tasks/background-run-reconcile.ts). Notifying here as well would
    // double-report the same incident.
    if (run.task_ticket_id) return;

    const recipient = run.owner_user_id ?? run.created_by;
    if (!recipient) return;

    const { data: existing } = await admin
      .from("inbox_notifications")
      .select("id")
      .eq("tenant_id", run.tenant_id)
      .eq("kind", RUN_INTERRUPTED_KIND)
      .eq("payload->>runId", run.id)
      .limit(1);
    if (existing && existing.length > 0) return;

    let agentName: string | null = null;
    let agentSlug: string | null = null;
    if (run.agent_id) {
      const { data: agent } = await admin
        .from("agents")
        .select("name, slug")
        .eq("id", run.agent_id)
        .maybeSingle();
      agentName = agent?.name ?? null;
      agentSlug = agent?.slug ?? null;
    }

    let threadTitle: string | null = null;
    if (run.session_id) {
      const { data: session } = await admin
        .from("chat_sessions")
        .select("title")
        .eq("id", run.session_id)
        .maybeSingle();
      threadTitle = session?.title ?? null;
    }

    const payload: Json = {
      runId: run.id,
      sessionId: run.session_id,
      agentId: run.agent_id,
      agentName,
      agentSlug,
      threadTitle,
    };

    await createInboxNotifications(admin, {
      tenant_id: run.tenant_id,
      user_id: recipient,
      kind: RUN_INTERRUPTED_KIND,
      payload,
    });
  } catch {
    // Swallowed on purpose — see the doc comment above.
  }
}
