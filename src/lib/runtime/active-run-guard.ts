import "server-only";

import { runtimeDriverFor } from "@/lib/runtime/driver-registry";
import {
  hasActiveRuntimeWork,
  isRuntimeRecentlyActive,
  isWorkspaceAlwaysOn,
  markRuntimeSleeping,
  probeRuntimeBusy,
} from "@/lib/runtime/idle";
import type { RuntimeRecord } from "@/lib/runtime/types";

type GuardState = {
  count: number;
  restoreTimer: ReturnType<typeof setTimeout> | null;
};

const states = new Map<string, GuardState>();
// The debounce IS the idle window before we scale the service to zero, so it is
// derived from the configured idle minutes, and never shorter than this.
const MIN_RESTORE_DEBOUNCE_MS = 30_000;

// Configured idle minutes for the record's provider. 0 disables the guard
// (always-on baseline) — no scale-down management happens. So does a provider
// that can't sleep a computer (local, retired).
function idleMinutes(record: RuntimeRecord): number {
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.canSleep || !driver.idleMinutes || !driver.setScale) return 0;
  return driver.idleMinutes();
}

export async function acquireRuntimeActivity(
  record: RuntimeRecord,
  reason: string,
): Promise<() => Promise<void>> {
  void reason;
  // Global always-on posture (or a computer that never sleeps): nothing to
  // guard, the runtime never idles down.
  if (idleMinutes(record) <= 0) return async () => {};
  // Per-workspace always-on: this runtime is pinned up, so the guard must never
  // manage idle scale-down for it (the idle-sweep cron also excludes it from
  // sleep candidacy and keeps it awake). Skipping the lease means no scale-to-zero
  // timer is ever armed.
  if (record.autoSleepEnabled === false) return async () => {};

  const key = record.providerRuntimeId ?? record.tenantId;
  const state = states.get(key) ?? { count: 0, restoreTimer: null };
  if (state.restoreTimer) {
    clearTimeout(state.restoreTimer);
    state.restoreTimer = null;
  }
  state.count += 1;
  states.set(key, state);

  // The provider has no idle timer of its own — we scale it ourselves, so the
  // live counter alone keeps it from being scaled to zero on release until the
  // idle window elapses.

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    const current = states.get(key);
    if (!current) return;
    current.count = Math.max(0, current.count - 1);
    if (current.count > 0) return;
    // The debounce is the real idle-to-zero window, never shorter than
    // MIN_RESTORE_DEBOUNCE_MS so cold starts aren't triggered by brief gaps
    // between requests. NOTE: the counter is per-process, so on a
    // multi-instance deploy a different instance could scale down a service
    // this one believes idle — acceptable because the persistent volume means
    // the cost is a cold start, not data loss. Keep the idle window generous.
    const debounceMs = Math.max(idleMinutes(record) * 60_000, MIN_RESTORE_DEBOUNCE_MS);
    current.restoreTimer = setTimeout(() => {
      void applyIdlePolicy(record, key).catch((err) => {
        console.warn(
          "[runtime-active-guard] failed to apply idle policy",
          record.tenantId,
          err instanceof Error ? err.message : err,
        );
      });
    }, debounceMs);
  };
}

async function applyIdlePolicy(record: RuntimeRecord, key: string): Promise<void> {
  const state = states.get(key);
  if (!state || state.count > 0) return;
  state.restoreTimer = null;
  const minutes = idleMinutes(record);
  if (minutes <= 0) return;
  const driver = runtimeDriverFor(record.provider);
  if (driver?.setScale) {
    // Re-check always-on live: the long idle debounce gives the owner time to
    // pin the workspace always-on after the lease was acquired, so the record
    // captured at acquire time can be stale. Never scale an always-on runtime
    // to zero — that would fight the idle-sweep cron's keep-awake reconcile.
    if (await isWorkspaceAlwaysOn(record.tenantId)) return;
    // CRITICAL: this timer and the lease counter are PROCESS-LOCAL, but the
    // idle clock (workspace_runtimes.last_active_at) is shared. Requests served
    // by other instances — or by a reloaded dev-server module whose fresh state
    // map can't clear this process's pending timer — bump the shared clock
    // without touching this debounce, so a timer armed by an old turn's release
    // would otherwise fire ~idle-window later and sleep a runtime the user
    // chatted with minutes ago. Re-read the shared clock and bail if the
    // runtime was active inside the window; the idle-sweep cron remains the
    // backstop once it goes genuinely idle.
    if (await isRuntimeRecentlyActive(record.tenantId)) return;
    // CRITICAL: the lease only tracks the live HTTP stream, but an interactive
    // chat run is a durable BACKGROUND run that keeps executing on the runtime
    // after the browser→server stream drops (function recycle, network blip,
    // backgrounded tab) and releases the lease. Without this gate the debounce
    // would scale a runtime to zero mid-run — killing a long OCR/agent run the
    // user is still waiting on. Apply the SAME guards the idle-sweep cron uses
    // before pulling the plug: the cheap DB active-work check, then the
    // authoritative /admin/active-runs probe. If either says busy, bail and let
    // the cron be the backstop once the run actually finishes (last_active_at
    // goes stale and the cron re-checks these same guards).
    if (await hasActiveRuntimeWork(record.tenantId)) return;
    const probe = await probeRuntimeBusy(record);
    if (probe.block) return;
    // A working-hours window can start while the probe is in flight.
    if (await isWorkspaceAlwaysOn(record.tenantId)) return;
    // Idle window elapsed with no in-flight activity → scale to zero. Storage
    // (the persistent volume) survives; the next request cold-starts it via
    // the driver's ensureReady. Mark sleeping so the idle-sweep cron's
    // candidate view stays consistent with this out-of-band scale-down.
    await driver.setScale(record, 0);
    await markRuntimeSleeping(record.tenantId);
  }
}
