import { NextResponse } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { NO_STORE } from "@/lib/api/projects";
import { currentSetup, readSetupChecklistProgress, resolveDashboardSetup } from "@/lib/api/specialist-setup";
import { latestSurfaceSession } from "@/lib/chat/latest-surface-session";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const tenant = await currentTenant();
  if (!tenant.ok)
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  const params = new URL(request.url).searchParams;
  const slug = params.get("agent") ?? "";
  const specialist = await resolveDashboardSetup(tenant.tenantId, tenant.userId, tenant.role, slug);
  if (!specialist) return NextResponse.json({ error: "Specialist unavailable" }, { status: 404, headers: NO_STORE });
  const setup = await currentSetup(tenant.tenantId, tenant.userId, specialist.agentId, slug);
  const { page, dashboard } = specialist;
  if (setup) return NextResponse.json({ started: true, projectId: setup.projectId, page }, { headers: NO_STORE });

  const { data, error } = await latestSurfaceSession(supabaseAdmin(), tenant, specialist.agentId, "specialist-setup");
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  const sessionId = data?.session_id;
  const status = { started: Boolean(sessionId), projectId: null, page };
  if (!sessionId || !dashboard.steps?.length || params.get("steps") !== "1")
    return NextResponse.json(status, { headers: NO_STORE });
  try {
    const steps = await readSetupChecklistProgress(tenant, slug, sessionId, dashboard.steps);
    return NextResponse.json({ ...status, steps }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ ...status, stepsUnavailable: true }, { headers: NO_STORE });
  }
}
