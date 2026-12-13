import { NextResponse } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { loadOrganizationActivity } from "@/lib/agents/load-organization-activity";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  try {
    const agents = await loadOrganizationActivity(supabaseAdmin(), tenant.tenantId);
    return NextResponse.json({ agents }, { headers: NO_STORE });
  } catch (error) {
    console.warn("[activity-summary] read failed", error);
    return NextResponse.json({ error: "Agent activity is temporarily unavailable." }, { status: 502, headers: NO_STORE });
  }
}
