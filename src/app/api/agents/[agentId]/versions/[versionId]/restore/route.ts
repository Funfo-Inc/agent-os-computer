import { userVersionEditor } from "@/lib/api/version-editor";
import { NextResponse, type NextRequest } from "next/server";

import { canEditAgentBySlug, notifyAgentEditedBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { mirrorRuntimeAgents, restoreRuntimeAgentVersion } from "@/lib/api/runtime-agents";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ agentId: string; versionId: string }> };

export async function POST(_request: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const { agentId, versionId } = await params;
  // Same per-agent edit rule as PATCH /api/agents/[agentId] — restoring a
  // version rewrites the agent's config.
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const result = await restoreRuntimeAgentVersion(tenant.tenantId, agentId, versionId, await userVersionEditor(tenant.userId));
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE },
    );
  }

  const mirror = await mirrorRuntimeAgents(tenant.tenantId, [result.agent]);
  if (!mirror.ok) {
    return NextResponse.json(
      { error: mirror.error },
      { status: 500, headers: NO_STORE },
    );
  }

  // The owner hears about changes they didn't make (no-op for self-edits).
  await notifyAgentEditedBySlug({
    tenantId: tenant.tenantId,
    agentSlug: agentId,
    actorUserId: tenant.userId,
  });

  return NextResponse.json(
    { agent: result.agent, capabilities: result.capabilities },
    { headers: NO_STORE },
  );
}
