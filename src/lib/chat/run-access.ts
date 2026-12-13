import { canCancelChatRun } from "@/lib/chat/run-cancel-access";
import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";

export type ChatRunRow = {
  id: string;
  tenant_id: string;
  owner_user_id: string | null;
  /** Who pressed send — the owner, or a member the thread is shared with. */
  created_by: string | null;
  runtime_run_id: string | null;
  status: string;
  agent_id: string | null;
  session_id: string | null;
};

export type ChatRunAccess =
  | {
      ok: true;
      run: ChatRunRow;
      /**
       * Whose approvals these are. A run is owned by the thread CREATOR, so
       * `pending_approvals` rows stay owner-scoped even when a shared-thread
       * viewer is the one watching (a viewer must not fork them).
       */
      approvalUserId: string;
      /**
       * May this caller stop the run: the thread owner, or whoever started
       * it. Watching is wider than stopping — see `canCancelChatRun`.
       */
      canCancel: boolean;
    }
  | { ok: false; status: number; error: string };

/**
 * Resolve a background run for a viewer of its thread.
 *
 * Shared by the reconnect stream and the snapshot route: both need the same
 * answer to "may this caller watch this run, and against whom do approvals
 * get recorded?". Allow the owner, plus any member the thread is shared with
 * — a shared-thread viewer needs this to watch the agent reply live.
 */
export async function resolveChatRunForViewer(input: {
  runId: string;
  tenantId: string;
  userId: string;
}): Promise<ChatRunAccess> {
  const { data: run, error } = await supabaseAdmin()
    .from("background_agent_runs")
    .select("id, tenant_id, owner_user_id, created_by, runtime_run_id, status, agent_id, session_id")
    .eq("id", input.runId)
    .eq("tenant_id", input.tenantId)
    .maybeSingle();
  if (error || !run) {
    return { ok: false, status: 404, error: "run not found" };
  }
  const row = run as ChatRunRow;
  if (row.owner_user_id && row.owner_user_id !== input.userId) {
    const access = row.session_id
      ? await getSessionAccess(supabaseAdmin(), {
          sessionId: row.session_id,
          tenantId: input.tenantId,
          userId: input.userId,
        })
      : null;
    if (!access?.ok) {
      return { ok: false, status: 404, error: "run not found" };
    }
  }
  return {
    ok: true,
    run: row,
    approvalUserId: row.owner_user_id ?? input.userId,
    canCancel: canCancelChatRun(row, input.userId),
  };
}
