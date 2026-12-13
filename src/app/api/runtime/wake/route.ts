import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { ensureTenantRuntimeReady } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Waking from scale-to-zero is a cold start (scale 0→1 + image boot + health).
export const maxDuration = 200;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Wake the current workspace's runtime from scale-to-zero. Idempotent:
 * ensureTenantRuntimeReady fast-paths if it's already serving, else scales 0→1,
 * waits for health, and clears the `sleeping` marker (via markRuntimeAwake).
 */
export async function POST(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  try {
    const transport = await ensureTenantRuntimeReady(tenant.tenantId);
    return NextResponse.json({ ready: true, woke: transport.woke }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { ready: false, error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
