import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { NO_STORE_HEADERS } from "@/lib/api/tenant-route-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function POST() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE_HEADERS },
    );
  }

  const { error } = await supabaseAdmin()
    .from("inbox_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("tenant_id", tenant.tenantId)
    .eq("user_id", tenant.userId)
    .is("read_at", null)
    .is("dismissed_at", null);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
