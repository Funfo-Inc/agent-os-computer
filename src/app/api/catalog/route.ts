import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { loadCatalogState } from "@/lib/api/catalog";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  try {
    const state = await loadCatalogState(tenant.tenantId);
    return NextResponse.json(
      {
        items: state.items,
        installs: state.installs,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }
}
