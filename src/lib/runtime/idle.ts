import "server-only";

import {
  runtimeIdleMinutesSetting,
  runtimeProviderCan,
  runtimeProvidersThatCan,
} from "@/lib/runtime/driver-registry";
import { shouldKeepRuntimeAwake } from "@/lib/runtime/sleep-schedule";
import type { RuntimeRecord } from "@/lib/runtime/types";
import { supabaseAdmin } from "@/lib/supabase/server";

// Mirrors ACTIVE_RUN_STATUSES in background-runs-reconcile.ts. Inlined to keep
// this module a dependency-light leaf that the request hot path (touch) and the
// cron can both import without dragging in the runtime client.
const ACTIVE_RUN_STATUSES = ["queued", "running", "waiting_approval"] as const;
// A turn the agent computer has and is working on (src/lib/feed/turns/types.ts).
const RUNNING_TURN_STATUSES = ["delivered", "working"] as const;

const BUMP_THROTTLE_MS = 60_000;
const lastBumpMs = new Map<string, number>();

/** Idle window (minutes) before an agent computer that can sleep is eligible to. 0 = off. */
export function runtimeIdleMinutes(): number {
  return runtimeIdleMinutesSetting();
}

/**
 * Stamp `last_active_at` on a runtime request so the idle sweep knows it's in
 * use. Throttled per-tenant (at most one write per BUMP_THROTTLE_MS) and
 * error-swallowing — a transient Supabase blip warns but never throws into the
 * runtime request. No-op for a provider that never sleeps.
 *
 * Deliberately NOT gated on runtimeIdleMinutes(): the stamp is shared truth in
 * workspace_runtimes, and the control plane enforcing the idle policy is not
 * always the one serving the request — a localhost dev server with
 * scale-to-zero off (an idle setting of 0)
 * shares the row with a deployed idle-sweep cron that has it on. Skipping the
 * stamp there left last_active_at frozen at the last wake, so the deployed
 * cron slept a runtime minutes after a localhost user's latest chat turn. One
 * throttled indexed UPDATE per minute per tenant is cheap enough to pay
 * unconditionally.
 *
 * AWAITED, not fire-and-forget: on Vercel a serverless function is frozen the
 * instant its response flushes, so a dangling `void` promise can be dropped
 * before the write lands — leaving last_active_at stale and the idle sweep
 * reclaiming a runtime that was actively in use. The throttle caps this to one
 * cheap, indexed UPDATE per minute per tenant, so awaiting it costs effectively
 * nothing on the request path. Callers must `await`.
 */
export async function touchRuntimeActivity(record: RuntimeRecord): Promise<void> {
  if (!runtimeProviderCan(record.provider, "sleep")) return;
  const now = Date.now();
  if (now - (lastBumpMs.get(record.tenantId) ?? 0) < BUMP_THROTTLE_MS) return;
  lastBumpMs.set(record.tenantId, now);
  const { error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ last_active_at: new Date().toISOString() })
    .eq("tenant_id", record.tenantId);
  if (error) {
    console.warn(`[runtime-idle] activity bump failed for ${record.tenantId}`, error.message);
  }
}

/** Clear the sleeping marker + refresh activity. Called when a runtime wakes. */
export async function markRuntimeAwake(tenantId: string): Promise<void> {
  lastBumpMs.set(tenantId, Date.now());
  const { error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ sleeping: false, last_active_at: new Date().toISOString() })
    .eq("tenant_id", tenantId);
  if (error) console.warn(`[runtime-idle] mark-awake failed for ${tenantId}`, error.message);
}

/** Set the sleeping marker after the cron has scaled a runtime to zero. */
export async function markRuntimeSleeping(tenantId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ sleeping: true })
    .eq("tenant_id", tenantId);
  if (error) console.warn(`[runtime-idle] mark-sleeping failed for ${tenantId}`, error.message);
}

/**
 * Fresh per-tenant guard used immediately before scaling a runtime to zero, to
 * close the check→scale race in the sweep: returns true if the tenant has any
 * in-flight background run (queued/running/waiting_approval) or a running
 * scheduled task. The bulk check in findIdleSleepCandidates() can go stale while
 * the sweep scales candidates one by one, so we re-verify right before pulling
 * the plug — a run that started in that window keeps the runtime alive.
 */
export async function hasActiveRuntimeWork(tenantId: string): Promise<boolean> {
  const { runs, tasks } = await countActiveRuntimeWork(tenantId);
  return runs > 0 || tasks > 0;
}

/**
 * The same question as `hasActiveRuntimeWork`, answered with numbers — for a
 * surface that has to tell a person WHAT a restart would end, not merely that
 * it would end something. Same two tables, same status sets, so the manual
 * update, the auto-rollout and the idle sweep never disagree about "busy".
 */
export async function countActiveRuntimeWork(
  tenantId: string,
): Promise<{ runs: number; tasks: number }> {
  const admin = supabaseAdmin();
  const [runs, tasks, turns] = await Promise.all([
    admin
      .from("background_agent_runs")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .in("status", [...ACTIVE_RUN_STATUSES]),
    admin
      .from("task_tickets")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("run_status", "running"),
    // An agent answering in a group or discussion (src/lib/feed/turns) is a
    // run in flight too, with no background_agent_runs row.
    admin
      .from("agent_turns")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .in("status", [...RUNNING_TURN_STATUSES]),
  ]);
  // Unknown work must never be interpreted as idle.
  for (const result of [runs, tasks, turns]) {
    if (result.error) throw result.error;
  }
  return { runs: (runs.count ?? 0) + (turns.count ?? 0), tasks: tasks.count ?? 0 };
}

/**
 * Fresh `last_active_at` re-check used immediately before scaling a runtime to
 * zero. Both sleep paths need it because both decide from state that can be
 * staler than the shared idle clock:
 *
 * - The active-run guard's idle debounce is a PROCESS-LOCAL timer. A later
 *   request served by a different instance (or by a reloaded dev-server module)
 *   bumps last_active_at but cannot clear this process's pending timer, so a
 *   timer armed by an old turn would otherwise fire 30 minutes later and sleep
 *   a runtime the user chatted with minutes ago.
 * - The sweep's bulk candidate query snapshots last_active_at once, then works
 *   through candidates one by one (provider status reads + an 8s-timeout probe
 *   each) — activity that lands mid-sweep must still block the scale-down.
 *
 * Fail-safe on error: a DB blip blocks the sleep (returns true) — never scale
 * down on unknown state; the next cron pass retries. A missing row or null
 * stamp does NOT block (nothing to keep awake / never touched).
 */
export async function isRuntimeRecentlyActive(tenantId: string): Promise<boolean> {
  const idleMinutes = runtimeIdleMinutes();
  if (idleMinutes <= 0) return true;
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("last_active_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    console.warn(`[runtime-idle] freshness check failed for ${tenantId}`, error.message);
    return true;
  }
  const stamp =
    typeof data?.last_active_at === "string" ? Date.parse(data.last_active_at) : Number.NaN;
  if (Number.isNaN(stamp)) return false;
  return Date.now() - stamp < idleMinutes * 60_000;
}

/**
 * Authoritative final gate before sleeping: ask the runtime itself whether it
 * has any active runs. Uses a DIRECT fetch (not tenantRuntimeFetch) so it does
 * not bump last_active_at — otherwise probing for sleep would reset the idle
 * clock and the runtime could never sleep.
 *
 * Backward-compatible: a 404 means the runtime image predates the
 * /admin/active-runs endpoint, so we defer to the DB guard (block=false). Any
 * other failure blocks the sleep (fail-safe — never sleep an unconfirmed
 * runtime).
 */
export async function probeRuntimeBusy(record: {
  runtimeUrl: string | null;
  runtimeAuthSecret: string | null;
}): Promise<{ block: boolean; reason: string }> {
  const probe = await probeRuntimeActiveRuns(record);
  if (probe.active === null) {
    // Unknown. Only "the image predates the endpoint" is safe to wave
    // through; every other unknown blocks the sleep.
    return { block: probe.reason !== "unsupported", reason: probe.reason };
  }
  return probe.active > 0
    ? { block: true, reason: `active-${probe.active}` }
    : { block: false, reason: "idle" };
}

/**
 * The box's own count of runs in flight (`/admin/active-runs`), or `null`
 * when it cannot say — no endpoint, an image too old to have one, a failed or
 * non-2xx probe. Callers decide what an unknown means for them: the sleep gate
 * above treats it as "don't"; the manual update reports it as "unknown" and
 * gates on the control-plane rows instead. Direct fetch, never
 * `tenantRuntimeFetch`, for the reason given on `probeRuntimeBusy`.
 */
export async function probeRuntimeActiveRuns(record: {
  runtimeUrl: string | null;
  runtimeAuthSecret: string | null;
}): Promise<{ active: number | null; reason: string }> {
  const url = record.runtimeUrl?.replace(/\/+$/, "");
  const secret = record.runtimeAuthSecret;
  if (!url || !secret) return { active: null, reason: "no-endpoint" };
  try {
    const res = await fetch(`${url}/admin/active-runs`, {
      headers: { Authorization: `Bearer ${secret}`, "X-Mastra-Auth": secret },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404) return { active: null, reason: "unsupported" };
    if (!res.ok) return { active: null, reason: `probe-http-${res.status}` };
    const data = (await res.json().catch(() => ({}))) as { active?: number };
    const active = typeof data.active === "number" ? data.active : 0;
    return { active, reason: active > 0 ? `active-${active}` : "idle" };
  } catch {
    return { active: null, reason: "probe-failed" };
  }
}

/**
 * Tenants whose agent computer is idle past the window AND safe to sleep.
 * A runtime is NOT a candidate if it has an in-flight background run
 * (background_agent_runs in queued/running/waiting_approval) or a running
 * scheduled task (task_tickets.run_status = 'running') — scaling those to zero
 * would drop the work (boot-time orphan recovery fails non-terminal runs).
 *
 * Candidacy deliberately ignores the DB `sleeping` flag: it drifts whenever a
 * runtime is scaled back up out-of-band (manual dashboard resume, admin
 * restart/redeploy) without going through markRuntimeAwake, leaving the row
 * sleeping=true while the pod runs idle. The sweep reconciles each candidate
 * against the provider's actual instance count, so we carry the flag along (to
 * detect/heal drift) rather than filter on it.
 */
export async function findIdleSleepCandidates(): Promise<{
  enabled: boolean;
  idleMinutes: number;
  candidateCount: number;
  busyTenantIds: string[];
  sleepCandidates: Array<{ tenantId: string; sleeping: boolean }>;
}> {
  const idleMinutes = runtimeIdleMinutes();
  if (idleMinutes <= 0) {
    return { enabled: false, idleMinutes, candidateCount: 0, busyTenantIds: [], sleepCandidates: [] };
  }
  const admin = supabaseAdmin();
  const cutoff = new Date(Date.now() - idleMinutes * 60_000).toISOString();

  const { data: candidates, error } = await admin
    .from("workspace_runtimes")
    .select("tenant_id, sleeping, auto_sleep_schedule")
    .in("runtime_provider", runtimeProvidersThatCan("sleep"))
    .eq("status", "active")
    // Always-on workspaces (auto-sleep disabled) are never sleep candidates —
    // see findAlwaysOnRuntimes() for the reconcile-up side.
    .eq("auto_sleep_enabled", true)
    .lt("last_active_at", cutoff);
  if (error) throw error;

  const now = new Date();
  const eligible = (candidates ?? []).filter((row) =>
    !shouldKeepRuntimeAwake(true, row.auto_sleep_schedule, now),
  );
  const tenantIds = eligible.map((row) => row.tenant_id as string);
  if (tenantIds.length === 0) {
    return { enabled: true, idleMinutes, candidateCount: 0, busyTenantIds: [], sleepCandidates: [] };
  }

  const [activeRuns, runningTasks, runningTurns] = await Promise.all([
    admin
      .from("background_agent_runs")
      .select("tenant_id")
      .in("tenant_id", tenantIds)
      .in("status", [...ACTIVE_RUN_STATUSES]),
    admin
      .from("task_tickets")
      .select("tenant_id")
      .in("tenant_id", tenantIds)
      .eq("run_status", "running"),
    admin
      .from("agent_turns")
      .select("tenant_id")
      .in("tenant_id", tenantIds)
      .in("status", [...RUNNING_TURN_STATUSES]),
  ]);

  for (const result of [activeRuns, runningTasks, runningTurns]) {
    if (result.error) throw result.error;
  }

  const busy = new Set<string>([
    ...(activeRuns.data ?? []).map((row) => row.tenant_id as string),
    ...(runningTasks.data ?? []).map((row) => row.tenant_id as string),
    ...(runningTurns.data ?? []).map((row) => row.tenant_id as string),
  ]);

  return {
    enabled: true,
    idleMinutes,
    candidateCount: tenantIds.length,
    busyTenantIds: tenantIds.filter((id) => busy.has(id)),
    sleepCandidates: eligible
      .filter((row) => !busy.has(row.tenant_id as string))
      .map((row) => ({ tenantId: row.tenant_id as string, sleeping: Boolean(row.sleeping) })),
  };
}

/**
 * Live keep-awake check (always-on OR inside working hours), used immediately
 * before scaling to zero. The policy can change during the guard's long
 * idle debounce, so the record captured when the lease was acquired can be stale.
 * Fail-safe — a DB error returns `true` (treat as always-on) so a transient blip
 * never sleeps a workspace the owner pinned up; the idle-sweep cron remains the
 * backstop for actually sleeping genuinely-idle auto-sleep workspaces.
 */
export async function isWorkspaceAlwaysOn(tenantId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("auto_sleep_enabled, auto_sleep_schedule")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    console.warn(`[runtime-idle] always-on check failed for ${tenantId}`, error.message);
    return true;
  }
  return data ? shouldKeepRuntimeAwake(data.auto_sleep_enabled, data.auto_sleep_schedule) : false;
}

/**
 * Tenants pinned ALWAYS-ON or currently inside their working hours. The sweep keeps
 * these at >= 1 instance: they are excluded from sleep candidacy (above) and
 * reconciled back UP to one instance if they ever drift to zero (crash,
 * redeploy, manual scale). Required so a persistent listener (e.g. a messaging
 * channel) stays connected. Returns active ones that can sleep only.
 */
export async function findAlwaysOnRuntimes(): Promise<string[]> {
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("tenant_id, auto_sleep_enabled, auto_sleep_schedule")
    .in("runtime_provider", runtimeProvidersThatCan("sleep"))
    .eq("status", "active")
    .or("auto_sleep_enabled.eq.false,auto_sleep_schedule.not.is.null");
  if (error) throw error;
  const now = new Date();
  return (data ?? [])
    .filter((row) => shouldKeepRuntimeAwake(row.auto_sleep_enabled, row.auto_sleep_schedule, now))
    .map((row) => row.tenant_id as string);
}
