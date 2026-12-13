import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { runDueAgentTickets } from "@/lib/tasks/run-due-agent-tickets";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    body = text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const limitRaw = body.limit;
  const limit = typeof limitRaw === "number" && Number.isFinite(limitRaw) ? limitRaw : undefined;
  try {
    // This agent computer's tasks only. Without the id the scan covered every
    // agent computer: an owner or admin of one started the due tasks of all
    // the others and was handed their ticket, run and conversation ids.
    const { results } = await runDueAgentTickets({ limit, tenantId: tenant.tenantId });
    return NextResponse.json({ ok: true, results }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { ok: false, error: message.slice(0, 600) },
      { status: 500, headers: NO_STORE },
    );
  }
}
