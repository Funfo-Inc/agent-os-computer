import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { removeWorkspaceSkill } from "@/lib/api/workspace-skills";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `AGENT_PLUGIN_NAME_PATTERN` in
// `apps/mastra-runtime/src/agent-plugins.ts` (Agent Plugins spec name rule).
const PLUGIN_NAME_PATTERN = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

/**
 * Uninstall an Agent Plugin: the runtime removes its skills (detaching them
 * from agents), its MCP client, and the on-volume plugin directory; we prune
 * the workspace_skills provenance rows for the removed skills.
 */
export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ pluginName: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { pluginName } = await params;
  if (!pluginName || pluginName.length > 64 || !PLUGIN_NAME_PATTERN.test(pluginName)) {
    return NextResponse.json(
      { error: "invalid plugin name" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await tenantRuntimeApi<{ removedSkills?: unknown }>(
      tenant.tenantId,
      `/admin/plugins/${encodeURIComponent(pluginName)}`,
      { method: "DELETE" },
    );
    const removedSkills = Array.isArray(result.removedSkills)
      ? result.removedSkills.filter((id): id is string => typeof id === "string")
      : [];
    for (const skillId of removedSkills) {
      await removeWorkspaceSkill(tenant.tenantId, skillId);
    }
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError) {
      if (err.status === 404) {
        return NextResponse.json(
          { error: "plugin is not installed" },
          { status: 404, headers: NO_STORE },
        );
      }
      let payload: unknown;
      try {
        payload = err.bodyText ? JSON.parse(err.bodyText) : { error: err.message };
      } catch {
        payload = { error: err.bodyText || err.message };
      }
      return NextResponse.json(payload, { status: err.status, headers: NO_STORE });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
