import { NextResponse, type NextRequest } from "next/server";

import {
  ACTIVE_RUN_STATUSES,
  reconcileActiveRunsAgainstRuntime,
  type ActiveRunRow,
} from "@/lib/api/background-runs-reconcile";
import { currentTenant } from "@/lib/api/current-tenant";
import { canCancelChatRun } from "@/lib/chat/run-cancel-access";
import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ sessionId: string }>;

/** The actor columns ride along only to answer `can_cancel`; they never leave the server. */
type ActiveRunRowWithActors = ActiveRunRow & {
  owner_user_id: string | null;
  created_by: string | null;
};

export async function GET(_request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const { sessionId } = await params;
  const admin = supabaseAdmin();
  // Background runs are owned by the thread CREATOR's user id. A shared-thread
  // viewer must be able to see (and reconnect to) the owner's active runs, so
  // resolve access and query by the owner's id — never the caller's. This is
  // what lets a viewer's tab pick up a live run without a manual refresh.
  const access = await getSessionAccess(admin, {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    tenantRole: tenant.role,
  });
  if (!access.ok) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status, headers: NO_STORE },
    );
  }
  const ownerUserId = access.access.ownerUserId;
  // Channel-mirror threads (Lark etc.) have no Agent OS owner and no web runs.
  if (!ownerUserId) {
    return NextResponse.json({ runs: [] }, { headers: NO_STORE });
  }
  const [{ data, error }, latest] = await Promise.all([
    admin
      .from("background_agent_runs")
      .select(
        "id, tenant_id, session_id, runtime_run_id, status, created_at, updated_at, owner_user_id, created_by",
      )
      .eq("tenant_id", tenant.tenantId)
      .eq("session_id", sessionId)
      .eq("owner_user_id", ownerUserId)
      .in("status", [...ACTIVE_RUN_STATUSES])
      .order("created_at", { ascending: false })
      .limit(5),
    admin.from("background_agent_runs")
      .select("id, status, updated_at")
      .eq("tenant_id", tenant.tenantId)
      .eq("session_id", sessionId)
      .eq("owner_user_id", ownerUserId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (error || latest.error) {
    return NextResponse.json(
      { error: (error ?? latest.error)!.message },
      { status: 500, headers: NO_STORE },
    );
  }
  const rows = (data ?? []) as ActiveRunRowWithActors[];
  // Light reconcile against the runtime: project the runtime's view onto
  // Supabase rows so the UI never lies about active state.
  //
  // The runtime is now the source of truth for the full lifecycle (boot-time
  // fail-fast recovery plus runtime-driven approve/decline middleware that
  // updates the background-run record). The 30-second `waiting_approval`
  // idle-grace flip that used to live here is gone — it was only needed
  // because Mastra's approve-tool-call resumed outside the run state
  // machine. Today the runtime itself flips `waiting_approval` -> `running`
  // (or `cancelled` on decline) and writes the terminal status when the
  // resumed stream ends, so this route just needs to mirror.
  const reconciled = await reconcileActiveRunsAgainstRuntime(rows);
  // `can_cancel` is what the thread view greys Stop out from: a member the
  // thread is shared with may watch the owner's run but not end it, while the
  // run they started themselves is theirs to stop (`canCancelChatRun`).
  const runs = reconciled.map(({ owner_user_id, created_by, ...row }) => ({
    ...row,
    can_cancel: canCancelChatRun({ owner_user_id, created_by }, tenant.userId),
  }));
  // A reply can finish between polls; an active-only index would never tell
  // the other participant to refresh their transcript in that case.
  const last = latest.data;
  const revision = last ? `${last.id}:${last.status}:${last.updated_at}` : null;
  return NextResponse.json({ runs, revision }, { headers: NO_STORE });
}
