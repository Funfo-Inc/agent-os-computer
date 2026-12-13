import type { RuntimeState } from "./agents.js";

/**
 * Per-tenant task-schedule dispatcher (projects.md §7.3, bridge step).
 *
 * The tick that used to belong to the control plane's cron lives here: every
 * minute this runtime asks the control plane to lock-and-enqueue ITS OWN due
 * task tickets (`POST /api/internal/cron/tasks-run-due` with `tenant_id`,
 * authenticated by the per-tenant gateway secret). The control plane then
 * enqueues the runs right back to this runtime's `/admin/background-runs` and
 * drains them — that half is unchanged.
 *
 * The platform cron is demoted to a watchdog: each tenant-scoped dispatch
 * stamps `workspace_runtimes.task_dispatcher_at`, and the global sweep skips
 * tenants with a fresh stamp. A sleeping or crashed runtime stops stamping and
 * the watchdog picks its tickets up again (wake-latency late, never dropped).
 *
 * Stateless by design: all schedule state (`task_tickets.start_at`/`cron`)
 * stays in the control plane's store, so this loop needs no persistence and
 * no catch-up logic — every tick re-reads "what is due now". The Phase-3 move
 * (schedules in LibSQL on the volume via Mastra's scheduled workflows) replaces
 * this loop; see docs/architecture/projects.md §7.3.
 */
const TASK_DISPATCH_INTERVAL_MS = (() => {
  const raw = Number.parseInt(process.env.MASTRA_TASK_DISPATCH_MS ?? "", 10);
  return Number.isFinite(raw) && raw >= 5_000 ? raw : 60_000;
})();

/** Log at most one dispatch failure per this window — a control-plane deploy
 * or blip would otherwise emit a warn line every minute. */
const FAILURE_LOG_THROTTLE_MS = 10 * 60_000;

export function startTaskDispatcher(state: RuntimeState): NodeJS.Timeout | null {
  if (!state.env.agentOsApiUrl) return null;
  const url = `${state.env.agentOsApiUrl.replace(/\/+$/, "")}/api/internal/cron/tasks-run-due`;
  let lastFailureLogMs = 0;

  const tick = async () => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.env.gatewaySecret}`,
          "X-Mastra-Auth": state.env.gatewaySecret,
        },
        body: JSON.stringify({ tenant_id: state.env.tenantId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      lastFailureLogMs = 0;
    } catch (error) {
      const now = Date.now();
      if (now - lastFailureLogMs >= FAILURE_LOG_THROTTLE_MS) {
        lastFailureLogMs = now;
        console.warn(
          `[task-dispatcher] dispatch failed (${error instanceof Error ? error.message : String(error)}) — platform watchdog covers until this recovers`,
        );
      }
    }
  };

  // First tick shortly after boot (with jitter so a fleet-wide deploy doesn't
  // synchronize every tenant onto the same second), then steady-state.
  const initial = setTimeout(() => void tick(), 5_000 + Math.floor(Math.random() * 10_000));
  initial.unref?.();
  const timer = setInterval(() => void tick(), TASK_DISPATCH_INTERVAL_MS);
  timer.unref?.();
  console.log(
    `[task-dispatcher] started (interval=${TASK_DISPATCH_INTERVAL_MS}ms, target=${url})`,
  );
  return timer;
}
