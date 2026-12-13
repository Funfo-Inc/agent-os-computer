import { NextResponse } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { loadAgentStorage } from "@/lib/api/workspace-storage";
import { RuntimeAsleepError } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok)
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers },
    );
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "Only owners and admins can view storage totals." },
      { status: 403, headers },
    );
  }
  try {
    return NextResponse.json(await loadAgentStorage(tenant.tenantId), {
      headers,
    });
  } catch (error) {
    const asleep = error instanceof RuntimeAsleepError;
    return NextResponse.json(
      {
        error: asleep
          ? "The agent computer is asleep."
          : "Storage totals are unavailable.",
        asleep,
      },
      { status: asleep ? 503 : 502, headers },
    );
  }
}
