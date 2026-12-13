import { currentTenant } from "@/lib/api/current-tenant";
import { listActiveRuntimeToolInstalls } from "@/lib/api/runtime-tool-installs";
import { getRuntimeTool, getRuntimeToolStatuses } from "@/lib/api/runtime-tools";
import { fetchLatestCliVersion, type CodingCliVersionStatus } from "@/lib/api/runtime-tool-versions";
import { ensureTenantRuntimeReady } from "@/lib/runtime/client";

export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

/** The same version and installer as Settings → CLI, scoped to the open picker. */
export async function GET(_request: Request, { params }: { params: Promise<{ toolKey: string }> }) {
  const tenant = await currentTenant();
  if (!tenant.ok) return Response.json({ error: tenant.error }, { status: tenant.status, headers });
  const { toolKey } = await params;
  if (toolKey !== "claude-code" && toolKey !== "codex") {
    return Response.json({ error: "Unknown coding CLI" }, { status: 404, headers });
  }
  const canUpdate = tenant.role === "owner" || tenant.role === "admin";
  const reply = (status: CodingCliVersionStatus) => Response.json(status, { headers });
  const pending = await listActiveRuntimeToolInstalls(tenant.tenantId);
  if (pending.some((install) => install.toolKey === toolKey)) {
    return reply({ state: "updating", canUpdate });
  }

  const transport = await ensureTenantRuntimeReady(tenant.tenantId, { wake: false });
  if (transport.asleep) return reply({ state: "asleep", canUpdate });
  const [status] = await getRuntimeToolStatuses(tenant.tenantId, { tenantId: tenant.tenantId, toolKey });
  const source = getRuntimeTool(toolKey)?.version?.latest;
  const latest = status.version && source ? await fetchLatestCliVersion(source) : null;
  return reply({ state: "ready", installed: status.installed, version: status.version, latest, canUpdate });
}
