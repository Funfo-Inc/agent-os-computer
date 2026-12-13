import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { tenantRuntimeFetch } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ dispatchId: string }>;

/** Dispatch ids are runtime-minted uuids; anything else never reaches a box. */
const DISPATCH_ID_PATTERN = /^[0-9a-fA-F-]{36}$/;

/**
 * Stop one dispatched teammate — the Stop control on an `agent_run` card.
 *
 * Distinct from `DELETE /api/chat/runs/[runId]`, which cancels a whole run:
 * this aborts ONE sub-task and lets the turn that asked for it carry on and
 * react (the tool returns `cancelled`). There is no run row to look up,
 * because a dispatch never gets one — it lives inside its caller's tool call
 * (see `apps/mastra-runtime/src/tools/agent-run.ts`).
 *
 * Authorization is tenancy: the caller must be signed into the workspace whose
 * runtime holds the dispatch, and the id itself is an unguessable uuid the
 * runtime only ever streamed into that workspace's own thread.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Params },
): Promise<Response> {
  const { dispatchId } = await params;
  if (!DISPATCH_ID_PATTERN.test(dispatchId)) {
    return NextResponse.json({ error: "invalid dispatch id" }, { status: 400, headers: NO_STORE });
  }
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const result = await tenantRuntimeFetch(
    tenant.tenantId,
    `/admin/agent-run/${encodeURIComponent(dispatchId)}/cancel`,
    { method: "POST", body: "{}" },
  ).catch(() => null);

  // A 404 means the teammate already finished (or the box restarted) — the
  // click simply came too late, which is not an error worth showing.
  const response = result?.response;
  if (!response || (!response.ok && response.status !== 404)) {
    return NextResponse.json(
      { error: "could not reach the agent computer" },
      { status: 502, headers: NO_STORE },
    );
  }
  return NextResponse.json({ ok: true, cancelled: response.ok }, { headers: NO_STORE });
}
