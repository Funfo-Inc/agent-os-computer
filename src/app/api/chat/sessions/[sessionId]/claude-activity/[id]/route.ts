import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store, no-transform" };

export async function GET(request: Request, { params }: { params: Promise<{ sessionId: string; id: string }> }) {
  const tenant = await currentTenant();
  if (!tenant.ok) return new Response(null, { status: tenant.status, headers });
  const { sessionId, id } = await params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return new Response(null, { status: 404, headers });
  const access = await getSessionAccess(supabaseAdmin(), {
    sessionId, tenantId: tenant.tenantId, userId: tenant.userId, tenantRole: tenant.role,
  });
  if (!access.ok) return new Response(null, { status: access.status, headers });
  const { response, transport } = await tenantRuntimeFetch(
    tenant.tenantId, `/admin/claude-activity/${encodeURIComponent(sessionId)}/${id}`,
    { signal: request.signal, passive: true },
  );
  if (!response.ok) {
    await response.body?.cancel();
    return new Response(null, { status: transport.asleep && !transport.providerUnavailable ? 410 : response.status, headers });
  }
  return new Response(response.body, { headers: { ...headers, "Content-Type": "application/x-ndjson" } });
}
