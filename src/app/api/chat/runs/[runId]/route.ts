import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { resolveChatRunForViewer, type ChatRunAccess } from "@/lib/chat/run-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ runId: string }>;

/**
 * Reading a run mirrors the snapshot and stream routes: anyone who may watch
 * it may read it. Stopping it (DELETE below) is narrower — the thread owner
 * or whoever started the run; see `canCancelChatRun`.
 */
export async function GET(_request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const resolved = await resolveRun(await params);
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: NO_STORE });
  }
  return NextResponse.json({ run: resolved.run }, { headers: NO_STORE });
}

export async function DELETE(_request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const resolved = await resolveRun(await params);
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status, headers: NO_STORE });
  }
  if (!resolved.canCancel) {
    // A member the thread is shared with may watch this run but not end it.
    // 403, not 404: the run exists and they can see it. The thread view greys
    // Stop out from the runs index's `can_cancel`, so this is the backstop for
    // a stale tab, not the normal path.
    return NextResponse.json(
      { error: "only the thread owner or whoever started this reply can stop it" },
      { status: 403, headers: NO_STORE },
    );
  }
  const run = resolved.run;
  if (run.runtime_run_id) {
    await tenantRuntimeFetch(
      run.tenant_id,
      `/admin/background-runs/${encodeURIComponent(run.runtime_run_id)}/cancel`,
      {
        method: "POST",
        body: "{}",
      },
    ).catch(() => undefined);
  }
  const now = new Date().toISOString();
  await supabaseAdmin()
    .from("background_agent_runs")
    .update({ status: "cancelled", completed_at: now, updated_at: now })
    .eq("id", run.id);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

async function resolveRun(params: { runId: string }): Promise<ChatRunAccess> {
  const tenant = await currentTenant();
  if (!tenant.ok) return { ok: false, status: tenant.status, error: tenant.error };
  return resolveChatRunForViewer({
    runId: params.runId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
  });
}
