import { NextResponse, type NextRequest } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  const projectId = request.nextUrl.searchParams.get("project");
  if (projectId && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(projectId)) return NextResponse.json({ error: "Invalid project" }, { status: 400, headers: NO_STORE });
  if (projectId) {
    const access = await resolveProjectAccess(projectId, "read");
    if (!access.ok) return access.response;
  }
  const rawOffset = Number(request.nextUrl.searchParams.get("offset") ?? 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  const { data, error } = await supabaseAdmin().rpc("list_project_chats", {
    p_tenant_id: tenant.tenantId, p_user_id: tenant.userId,
    p_search: request.nextUrl.searchParams.get("search")?.slice(0, 200) || undefined,
    p_project_id: projectId ?? undefined, p_limit: 51, p_offset: offset,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  return NextResponse.json({ chats: (data ?? []).slice(0, 50), has_more: (data?.length ?? 0) > 50 }, { headers: NO_STORE });
}
