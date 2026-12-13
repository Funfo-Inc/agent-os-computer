import { NextResponse, type NextRequest } from "next/server";

import { canReadAgentConfigBySlug } from "@/lib/agents/read-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { loadRuntimeAgentVersions } from "@/lib/api/runtime-agents";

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
  const result = await loadRuntimeAgentVersions(tenant.tenantId, agentId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      agent: result.agent,
      versions: result.versions,
      capabilities: result.capabilities,
      runtimeOutdated:
        typeof result.capabilities === "object" &&
        result.capabilities !== null &&
        "runtimeOutdated" in result.capabilities,
    },
    { headers: NO_STORE },
  );
}
