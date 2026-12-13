import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { loadTenantRuntime } from "@/lib/runtime/client";
import { runtimeIdleMinutes, touchRuntimeActivity } from "@/lib/runtime/idle";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Foreground keep-alive. The workspace shell pings this while its tab is
 * visible, so a user actively reading/typing between turns keeps the runtime
 * warm. Background reads/polls deliberately do NOT refresh the idle clock (see
 * `passive` in runtime/client.ts) — that's what lets a backgrounded or
 * abandoned tab still scale to zero — but it also meant an actively-open tab
 * could sleep mid-session once the last turn aged past the idle window.
 * This closes that gap for the visible tab without re-pinning the runtime for
 * idle background tabs.
 *
 * Deliberately does NOT wake a scaled-to-zero runtime: it only stamps
 * `last_active_at` via touchRuntimeActivity (itself a no-op when scale-to-zero
 * is off or the provider never sleeps). Waking stays the sleep gate's job,
 * on an explicit user click. Returns `enabled` so the client stops pinging
 * entirely when scale-to-zero is disabled (always-on runtimes never sleep).
 */
export async function POST(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  // Skip the runtime lookup entirely when scale-to-zero is off — nothing to
  // keep warm — and tell the client to stop pinging.
  if (runtimeIdleMinutes() <= 0) {
    return NextResponse.json({ ok: true, enabled: false }, { headers: NO_STORE });
  }
  try {
    const record = await loadTenantRuntime(tenant.tenantId);
    await touchRuntimeActivity(record);
  } catch {
    // No runtime provisioned (or the row is unreadable) — nothing to keep warm.
    // Still a success from the client's perspective; it keeps pinging while the
    // tab stays visible in case a runtime is provisioned later in the session.
  }
  return NextResponse.json({ ok: true, enabled: true }, { headers: NO_STORE });
}
