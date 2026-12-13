import "server-only";
import { currentTenant } from "@/lib/api/current-tenant";
import { jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { audioInputHandlers } from "./handlers";

export const audioInputApi = audioInputHandlers({
  authorize: async () => {
    const tenant = await currentTenant();
    if (!tenant.ok) return jsonError(tenant.error, tenant.status);
    const guard = await requireTenantMember(tenant.tenantId);
    if (!guard.ok) return guard.response;
    return { tenantId: tenant.tenantId, userId: guard.userId,
      role: guard.role, isEmbedViewer: guard.isEmbedViewer };
  },
  request: async (tenantId, path, init) => (await tenantRuntimeFetch(tenantId, path, {
    ...init,
    signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(55_000)]),
  })).response,
});
