import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import {
  loadTenantRuntime,
  probeRuntimeStartStuck,
  probeRuntimeStatus,
  runtimeAnswersHealth,
  setRuntimeScale,
} from "@/lib/runtime/client";
import { runtimeProviderCan } from "@/lib/runtime/driver-registry";
import {
  findAlwaysOnRuntimes,
  findIdleSleepCandidates,
  hasActiveRuntimeWork,
  isRuntimeRecentlyActive,
  isWorkspaceAlwaysOn,
  markRuntimeAwake,
  markRuntimeSleeping,
  probeRuntimeBusy,
} from "@/lib/runtime/idle";
import type { RuntimeRecord } from "@/lib/runtime/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const KEEP_AWAKE_HEALTH_TIMEOUT_MS = 5_000;

function timingSafeBearerMatch(secret: string, header: string | null): boolean {
  const token = typeof header === "string" ? header.replace(/^Bearer\s+/i, "").trim() : "";
  try {
    const a = Buffer.from(secret, "utf8");
    const b = Buffer.from(token, "utf8");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function isAuthorized(request: NextRequest): boolean {
  const env = serverEnv();
  const authHeader = request.headers.get("authorization");
  const cronSecret = env.cronSecret;
  if (cronSecret && cronSecret.length >= 16 && timingSafeBearerMatch(cronSecret, authHeader)) {
    return true;
  }
  const gateway = env.runtimeGatewaySecret;
  if (gateway && gateway.length >= 16 && timingSafeBearerMatch(gateway, authHeader)) {
    return true;
  }
  return false;
}

/**
 * Idle sweep: scale agent computers that can sleep, and have sat idle past
 * the driver's idle minutes, to zero (storage-only cost). Invoked by the
 * scheduler with `Authorization: Bearer ${CRON_SECRET}`.
 *
 * Safety: findIdleSleepCandidates() excludes any tenant with an in-flight
 * background run or a running scheduled task, so we never drop active work.
 * Scheduled tasks that come due later auto-wake the runtime via the task
 * runner's tenantRuntimeFetch → ensureTenantRuntimeReady path.
 *
 * Reconciliation: candidacy ignores the DB `sleeping` flag, so this also catches
 * runtimes that drifted to running-but-flagged-asleep after an out-of-band scale
 * up (manual dashboard resume, admin restart/redeploy). For each candidate we
 * read the provider's real instance count: already at zero → heal the flag and
 * skip; running → apply the busy guard and scale to zero.
 *
 * Stuck starts: a provider can hold a service at one instance without ever
 * starting a container (stuck-start.ts). A wake then asks for an instance it
 * already "has" and nothing happens, for days. Both loops below catch it on a
 * runtime that doesn't answer and scale it to zero, which clears it: a sleep
 * candidate stays asleep until its next wake, and a runtime meant to be up is
 * started again by the next sweep, like any other that sits at zero.
 */
async function runSweep(): Promise<Response> {
  const plan = await findIdleSleepCandidates();
  if (!plan.enabled) {
    return NextResponse.json(
      { ok: true, enabled: false, reason: "idle minutes <= 0 (always-on)" },
      { headers: NO_STORE },
    );
  }

  const slept: string[] = [];
  const reconciled: string[] = [];
  const unstuck: string[] = [];
  const resetStuckStart = async (tenantId: string, record: RuntimeRecord) => {
    console.warn(
      `[runtime-idle-sweep] tenant ${tenantId}: held at one instance with no container started; scaling to zero to clear it`,
    );
    await setRuntimeScale(record, 0);
    await markRuntimeSleeping(tenantId);
    unstuck.push(tenantId);
  };
  let skippedRace = 0;
  let skippedFresh = 0;
  let skippedProbe = 0;
  let alreadyAsleep = 0;
  const errors: { tenantId: string; error: string }[] = [];
  for (const { tenantId, sleeping } of plan.sleepCandidates) {
    try {
      // Guard 0 (freshness): re-read the shared idle clock. The bulk candidate
      // query snapshots last_active_at once, but each earlier candidate costs
      // provider round-trips (status read + 8s-timeout probe), so activity that
      // lands mid-sweep must re-block the scale-down here.
      if (await isRuntimeRecentlyActive(tenantId)) {
        skippedFresh += 1;
        continue;
      }
      // Guard 1 (DB): re-verify no run/task started since the bulk check above.
      if (await hasActiveRuntimeWork(tenantId)) {
        skippedRace += 1;
        continue;
      }
      const record = await loadTenantRuntime(tenantId);
      if (!runtimeProviderCan(record.provider, "sleep")) continue;

      // Guard 2 (reconcile): trust the provider, not the DB `sleeping` flag. Read
      // the actual instance count so an out-of-band scale up (dashboard resume,
      // admin restart/redeploy — none of which clear the flag) can't strand a
      // runtime running-but-flagged-asleep forever.
      const status = await probeRuntimeStatus(record);
      if (status.status === "not_found") continue;
      if (status.instances === 0) {
        // Already at zero at the provider — nothing to scale, and a runtime that
        // isn't serving has nothing to be busy with, so skip the probe. Heal the
        // flag if it drifted (e.g. an out-of-band scale down left it sleeping=false).
        if (!sleeping) {
          await markRuntimeSleeping(tenantId);
          reconciled.push(tenantId);
        } else {
          alreadyAsleep += 1;
        }
        continue;
      }

      // instances >= 1 (or unknown) → the pod is running. Guard 3 (authoritative):
      // ask the runtime itself. Blocks on busy OR any unconfirmed probe; a 404
      // (older image) defers to the DB guard above.
      const probe = await probeRuntimeBusy(record);
      if (probe.block) {
        // No answer may be a stuck start rather than a busy runtime. With no
        // container nothing can be busy, so finish the sleep; that also clears
        // what would stop the next wake. A runtime that answered "busy" is up.
        if (!probe.reason.startsWith("active-") && (await probeRuntimeStartStuck(record))) {
          await resetStuckStart(tenantId, record);
          continue;
        }
        skippedProbe += 1;
        continue;
      }
      // The schedule may have started (or been edited) during provider probes.
      if (await isWorkspaceAlwaysOn(tenantId)) {
        skippedFresh += 1;
        continue;
      }
      await setRuntimeScale(record, 0);
      await markRuntimeSleeping(tenantId);
      slept.push(tenantId);
    } catch (err) {
      errors.push({ tenantId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  // Keep-awake: always-on and scheduled working hours must
  // never sit at zero — a persistent listener (e.g. a messaging channel) needs
  // a live process. The sweep already excludes them from sleep candidacy; here
  // we reconcile the other direction, scaling any that drifted to zero (crash,
  // redeploy, manual scale) back up to one instance.
  const keptAwake: string[] = [];
  try {
    for (const tenantId of await findAlwaysOnRuntimes()) {
      try {
        const record = await loadTenantRuntime(tenantId);
        if (!runtimeProviderCan(record.provider, "sleep")) continue;
        // Serving is the normal case, and the runtime can say so itself for
        // free; this tick used to spend one call of the host's team-wide
        // hourly budget per always-on runtime, every 5 minutes, to learn it.
        if (await runtimeAnswersHealth(record, KEEP_AWAKE_HEALTH_TIMEOUT_MS)) continue;
        const status = await probeRuntimeStatus(record);
        if (status.status === "not_found") continue;
        if (status.instances === 0 && await isWorkspaceAlwaysOn(tenantId)) {
          await setRuntimeScale(record, 1);
          await markRuntimeAwake(tenantId);
          keptAwake.push(tenantId);
        } else if ((status.instances ?? 0) > 0 && (await probeRuntimeStartStuck(record))) {
          // Asking for one instance again would do nothing. At zero, the next
          // sweep starts it through the branch above.
          await resetStuckStart(tenantId, record);
        }
      } catch (err) {
        errors.push({ tenantId, error: err instanceof Error ? err.message : String(err) });
      }
    }
  } catch (err) {
    errors.push({
      tenantId: "(always-on scan)",
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return NextResponse.json(
    {
      ok: true,
      enabled: true,
      idleMinutes: plan.idleMinutes,
      candidates: plan.candidateCount,
      slept: slept.length,
      sleptTenants: slept,
      reconciled: reconciled.length,
      reconciledTenants: reconciled,
      alreadyAsleep,
      keptAwake: keptAwake.length,
      keptAwakeTenants: keptAwake,
      unstuck: unstuck.length,
      unstuckTenants: unstuck,
      skippedBusy: plan.busyTenantIds.length,
      skippedRace,
      skippedFresh,
      skippedProbe,
      errors,
    },
    { headers: NO_STORE },
  );
}

export async function GET(request: NextRequest): Promise<Response> {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  return runSweep();
}

export async function POST(request: NextRequest): Promise<Response> {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  return runSweep();
}
