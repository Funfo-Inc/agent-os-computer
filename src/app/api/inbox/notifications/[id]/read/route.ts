import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { NO_STORE_HEADERS } from "@/lib/api/tenant-route-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function POST(
  _request: Request,
  {
    params,
  }: {
    params: Promise<{ id: string }>;
  },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE_HEADERS },
    );
  }

  const { id } = await params;
  const notificationId = id.trim();
  if (!notificationId) {
    return NextResponse.json(
      { error: "notification id is required" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { data, error } = await supabaseAdmin()
    .from("inbox_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("tenant_id", tenant.tenantId)
    .eq("user_id", tenant.userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: "notification not found" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
