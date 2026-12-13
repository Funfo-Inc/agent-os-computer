import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  DISPLAY_STATUS_MAX_AGE_MS,
  loadTenantRuntime,
  probeRuntimeStatus,
  runtimeAnswersHealth,
  runtimeMeantToBeAwake,
} from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import { runtimeIdleMinutes } from "@/lib/runtime/idle";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Live sleep-state read for the current workspace's runtime — backs the
 * top-level "your runtime is asleep" dialog. Derives `sleeping` from the REAL
 * instance count the provider reports (0 instances = asleep), not a DB flag,
 * so the dialog is correct no matter how the runtime scaled to zero (idle
 * cron, active-run guard, or a manual scale on the provider's dashboard).
 *
 * Every visible tab polls this once a minute (every 15 s during transitions), and a
 * provider read costs one call against the cloud host's TEAM-WIDE budget of
 * 1000 an hour — about 16 open tabs used to spend all of it alone, after which the
 * Status page and every other management-API call failed with "API rate limit
 * exceeded for this team." So the provider is asked only when it must be: a
 * runtime meant to be up answers for itself, and provider reads are throttled
 * per tenant and shared with the other display routes.
 */
const HEALTH_TIMEOUT_MS = 3_000;
const PROBE_TTL_MS = 10_000;
const probeCache = new Map<string, { at: number; sleeping: boolean; status: string }>();

export async function GET(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const scaleToZeroEnabled = runtimeIdleMinutes() > 0;
  // The gate only renders when scale-to-zero is enabled, so skip the probe
  // entirely otherwise — an always-on runtime is never "asleep".
  if (!scaleToZeroEnabled) {
    return NextResponse.json(
      { sleeping: false, status: "active", scaleToZeroEnabled: false },
      { headers: NO_STORE },
    );
  }

  const cached = probeCache.get(tenant.tenantId);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) {
    return NextResponse.json(
      { sleeping: cached.sleeping, status: cached.status, scaleToZeroEnabled: true },
      { headers: NO_STORE },
    );
  }

  let sleeping = false;
  let status = "absent";
  try {
    const record = await loadTenantRuntime(tenant.tenantId);
    // Always-on, or inside working hours: the idle sweep holds this runtime
    // up, so "is it serving?" is a free /health read — and hitting its URL
    // can't defeat a scale-to-zero that isn't meant to happen. Only when it
    // doesn't answer (restarting, updating, crashed) do we ask the provider,
    // whose rollout status drives the "starting" indicator.
    if (runtimeMeantToBeAwake(record) && (await runtimeAnswersHealth(record, HEALTH_TIMEOUT_MS))) {
      status = "completed";
    } else {
      const probe = await probeRuntimeStatus(record, { maxAgeMs: DISPLAY_STATUS_MAX_AGE_MS });
      status = probe.status;
      // Only a provider that sleeps reports a real instance count; 0 instances = scaled to zero.
      sleeping = runtimeProviderCan(record.provider, "sleep") && probe.instances === 0;
    }
  } catch {
    // No runtime provisioned (or provider unreachable) — treat as not sleeping
    // so we never wedge the chat behind a wake dialog it can't clear.
    sleeping = false;
  }

  probeCache.set(tenant.tenantId, { at: Date.now(), sleeping, status });
  return NextResponse.json(
    { sleeping, status, scaleToZeroEnabled: true },
    { headers: NO_STORE },
  );
}
