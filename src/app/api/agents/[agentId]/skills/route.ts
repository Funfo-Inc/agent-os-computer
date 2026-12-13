import { NextResponse, type NextRequest } from "next/server";

import { canReadAgentConfigBySlug } from "@/lib/agents/read-access";
import { canEditAgentBySlug, notifyAgentEditedBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const { agentId } = await params;
  if (!(await canReadAgentConfigBySlug({ tenantId: tenant.tenantId, agentSlug: agentId, userId: tenant.userId, role: tenant.role }))) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  try {
    const body = await tenantRuntimeApi<{ skills?: unknown }>(
      tenant.tenantId,
      `/admin/agents/${encodeURIComponent(agentId)}/skills`,
    );
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { skills: [], runtimeOutdated: true },
        { headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const { agentId } = await params;
  // Same per-agent edit rule as PATCH /api/agents/[agentId] — attaching a
  // skill is a config change.
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const body = await request.json().catch(() => null);
  try {
    const result = await tenantRuntimeApi(
      tenant.tenantId,
      `/admin/agents/${encodeURIComponent(agentId)}/skills`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    // The owner hears about changes they didn't make (no-op for self-edits).
    await notifyAgentEditedBySlug({
      tenantId: tenant.tenantId,
      agentSlug: agentId,
      actorUserId: tenant.userId,
    });
    return NextResponse.json(result, { status: 201, headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        {
          error:
            "Your agent computer doesn't expose skill management yet. Redeploy the agent computer to enable it.",
          runtimeOutdated: true,
        },
        { status: 501, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
