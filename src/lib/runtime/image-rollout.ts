import "server-only";

import {
  getLatestRuntimeImage,
  imageRowToInput,
  markWorkspaceRuntimeImageDeployed,
} from "@/lib/api/runtime-images";
import { imageRefsMatch, isRuntimeImageDowngrade } from "@/lib/api/runtime-images-shared";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { RuntimeImageRow } from "@/lib/supabase/types";

import { runtimeProvidersThatCan } from "./driver-registry";
import { hasActiveRuntimeWork, probeRuntimeBusy } from "./idle";
import { isMissingUpdateWindowColumn, mayRestartForUpdate } from "./update-window";
import {
  invalidateTenantRuntimeCache,
  isRuntimeStillStartingError,
  loadTenantRuntime,
  probeImagePullable,
  probeRuntimeBootedSince,
  probeRuntimeContainerStarted,
  probeRuntimeStatus,
  redeployRuntimeToImage,
} from "./client";

/**
 * Fleet image rollout (docs/plans/fleet-auto-update.md) — the sweep behind
 * /api/internal/cron/runtime-image-rollout. Converges every unpinned agent
 * computer that can be updated from here (`runtimeProviderCan(provider,
 * "update")`) onto the `is_latest` image without user action, without
 * interrupting work, and without fleet-wide blast radius:
 *
 * - **Waves**: a freshly registered image starts at `rollout_stage='canary'`
 *   and only reaches `fleet_canary` tenants. Once the whole canary cohort is
 *   on it, healthy, and the soak window has passed, the stage auto-promotes
 *   to 'fleet'. A canary update failure halts the wave ('halted') — nothing
 *   else updates until a new image is registered or the stage is fixed by
 *   hand. No canary tenants configured ⇒ promote immediately (small
 *   deployments keep working without the cohort).
 * - **Sleeping tenants are staged, not woken**: an image swap on a
 *   scaled-to-zero service is config-only (`redeployRuntimeToImage`'s idle
 *   guard) — the new image boots on the next wake, where the wake path's
 *   own health wait is the safety net. This is what makes "update-on-wake"
 *   free: no wake-path code, no compute spent updating an idle tenant.
 * - **Awake tenants update in idle windows**: skipped while any run/task is
 *   active (DB check + the authoritative `/admin/active-runs` probe, both
 *   fail-safe toward skipping), at most `FLEET_MAX_LIVE_REDEPLOYS` live
 *   redeploys per tick so a release never thundering-herds the provider.
 *   An owner can also choose update hours (`auto_update_window`,
 *   update-window.ts): outside them an awake computer isn't restarted at all.
 * - **Pinned canaries don't count**: a canary with automatic updates off
 *   never takes the release, so it is left out of the cohort.
 * - **Health gate + rollback**: a live redeploy that doesn't come back
 *   healthy is rolled back to the ref the tenant ran before
 *   (`runtime_image_prev_ref`), the tenant is pinned (never auto-retried),
 *   and — during canary — the wave halts.
 * - **The provider's start time isn't the image's**: the gate waits on past
 *   its deadline while the provider still hasn't started the new container
 *   (runtime-health-wait.ts), as long as the tick can afford it. If the tick
 *   runs out first, nothing is rolled back (a rollback waits on the same slow
 *   start, 2026-11-18) and the claim stays; a later tick confirms
 *   the update once the new version answers, and only rolls back if it
 *   started and never came online, or still hasn't started after
 *   `PENDING_CAP_MS` (`inFlightVerdict`).
 * - **Registry preflight**: before any of that, one check that the provider's
 *   stored pull credential can actually fetch the target image. A dead
 *   credential otherwise costs a failed redeploy AND a failed rollback AND a
 *   pinned tenant AND a halted wave — all of it predictable from one HTTP
 *   call, and none of it the tenant's fault. Aborts the tick untouched instead
 *   (`preflightFailed`); fail-open, so only a definitive auth rejection stops
 *   the sweep.
 *
 * The whole lane is disarmed unless FLEET_AUTO_UPDATE=1; the manual
 * Settings → Runtime → "Update to latest" path is unchanged and ignores
 * waves (an explicit human action outranks the rollout).
 */

const STALE_RUNNING_MS = 15 * 60_000;

/**
 * How long an update left in progress may wait for the provider to start its
 * container before it counts as failed (rolled back, pinned, wave halted).
 */
const PENDING_CAP_MS = 30 * 60_000;

/**
 * What to do with a tenant whose update claim is still `running` and whose
 * provider already has the target image configured: an update this sweep (or
 * someone) started and never confirmed.
 *
 * - `deployed`: asleep (the new image boots on the next wake), or a process
 *   that started after the claim answers — the new version is up.
 * - `wait`: too early to judge. A fresh claim may still be in someone's own
 *   health wait; past that, the provider may still be starting the container
 *   (or can't say), up to `PENDING_CAP_MS`.
 * - `fail`: it started and isn't answering past the fresh window, or it still
 *   hasn't started after the cap. Roll back and pin, like a failed live update.
 */
export function inFlightVerdict(input: {
  serving: boolean;
  bootedFresh: boolean;
  containerStarted: boolean | null;
  claimAgeMs: number;
}): "deployed" | "wait" | "fail" {
  if (!input.serving || input.bootedFresh) return "deployed";
  if (input.claimAgeMs < STALE_RUNNING_MS) return "wait";
  if (input.containerStarted !== true && input.claimAgeMs < PENDING_CAP_MS) return "wait";
  return "fail";
}

function canarySoakMs(): number {
  const hours = Number(process.env.FLEET_CANARY_SOAK_HOURS);
  return (Number.isFinite(hours) && hours >= 0 ? hours : 4) * 3_600_000;
}

function maxLiveRedeploys(): number {
  const n = Number(process.env.FLEET_MAX_LIVE_REDEPLOYS);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 1;
}

/**
 * Health-wait caps for cron-initiated live redeploys. The wait only ends when
 * the NEW container answers (runtime-health-wait.ts), and an awake agent
 * computer took ~160–190s from swap to answering on 2026-11-02, so the update
 * gets about twice that; the rollback, to an image that booted there before,
 * a little less.
 */
const CRON_HEALTH_TIMEOUT_MS = 360_000;
const CRON_ROLLBACK_HEALTH_TIMEOUT_MS = 300_000;

/**
 * What one tick may spend: the cron route's maxDuration (800s) less a margin
 * for the stage transition at the end. A live redeploy only starts when the
 * tick can still afford it AND its rollback — cut off mid-rollback, the tenant
 * would sit half-updated until STALE_RUNNING_MS frees it.
 */
const TICK_BUDGET_MS = 760_000;
const LIVE_REDEPLOY_WORST_MS = CRON_HEALTH_TIMEOUT_MS + CRON_ROLLBACK_HEALTH_TIMEOUT_MS;

export type ImageRolloutTally = {
  stage: "canary" | "fleet" | "halted" | "none";
  target: string | null;
  candidates: number;
  staged: number;
  updated: number;
  alreadyLatest: number;
  skippedBusy: number;
  skippedRunning: number;
  skippedChanged: number;
  skippedNewer: number;
  /** Awake computers left for later: outside their chosen update hours. */
  skippedWindow: number;
  failed: number;
  rolledBack: number;
  /** Updates left in progress: the provider hadn't started the new container yet. */
  pending: number;
  promoted: boolean;
  halted: boolean;
  /** True when the tick aborted because the target image isn't pullable. */
  preflightFailed: boolean;
  errors: string[];
};

type CandidateRow = {
  tenant_id: string;
  runtime_image_ref: string | null;
  runtime_update_status: string;
  runtime_update_started_at: string | null;
  image_pinned: boolean;
  sleeping: boolean;
};

async function canaryTenantIds(): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin()
    .from("tenants")
    .select("id")
    .eq("fleet_canary", true);
  if (error) throw new Error(`canary cohort query failed: ${error.message}`);
  const ids = (data ?? []).map((t) => t.id as string);
  if (ids.length === 0) return new Set();
  // A pinned canary never takes a release (the sweep skips pins), so it can't
  // vouch for one: counting it would hold every wave at 'canary' forever. With
  // every canary pinned, the cohort is empty and waves go straight to the fleet.
  const { data: pinned, error: pinError } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("tenant_id")
    .in("tenant_id", ids)
    .eq("image_pinned", true);
  if (pinError) throw new Error(`canary pin query failed: ${pinError.message}`);
  const skip = new Set((pinned ?? []).map((r) => r.tenant_id as string));
  return new Set(ids.filter((id) => !skip.has(id)));
}

/**
 * Each candidate's update hours (`auto_update_window`), or "unknown" when they
 * can't be read: then no awake computer is restarted this tick, since one of
 * them may have ruled the hour out. Before the column's migration is applied,
 * nobody has hours yet, so every computer keeps updating at any time.
 */
async function updateWindows(tenantIds: string[]): Promise<Map<string, unknown> | "unknown"> {
  if (tenantIds.length === 0) return new Map();
  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("tenant_id, auto_update_window")
    .in("tenant_id", tenantIds);
  if (isMissingUpdateWindowColumn(error)) return new Map();
  if (error) return "unknown";
  return new Map((data ?? []).map((r) => [r.tenant_id as string, r.auto_update_window ?? null]));
}

async function setRolloutStage(
  image: RuntimeImageRow,
  stage: "fleet" | "halted",
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("runtime_images")
    .update({
      rollout_stage: stage,
      rollout_stage_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", image.id);
  if (error) throw new Error(`rollout stage update failed: ${error.message}`);
}

async function claimUpdate(row: CandidateRow): Promise<boolean> {
  // The fleet scan may be minutes old by the time this tenant is reached.
  // Claim against the current pin AND update state, so a user can opt out
  // while queued and overlapping ticks cannot both start a deployment.
  let query = supabaseAdmin()
    .from("workspace_runtimes")
    .update({
      runtime_update_status: "running",
      runtime_update_started_at: new Date().toISOString(),
      runtime_update_finished_at: null,
      runtime_update_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", row.tenant_id)
    .in("runtime_provider", runtimeProvidersThatCan("update"))
    .eq("status", "active")
    .eq("image_pinned", false)
    .eq("runtime_update_status", row.runtime_update_status);
  query = row.runtime_update_started_at === null
    ? query.is("runtime_update_started_at", null)
    : query.eq("runtime_update_started_at", row.runtime_update_started_at);
  query = row.runtime_image_ref === null
    ? query.is("runtime_image_ref", null)
    : query.eq("runtime_image_ref", row.runtime_image_ref);
  const { data, error } = await query.select("tenant_id").maybeSingle();
  if (error) throw new Error(`update-running stamp failed: ${error.message}`);
  return data !== null;
}

async function stampUpdateFailed(
  tenantId: string,
  message: string,
  pin: boolean,
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .update({
      runtime_update_status: "failed",
      runtime_update_finished_at: new Date().toISOString(),
      runtime_update_error: message.slice(0, 500),
      ...(pin ? { image_pinned: true } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", tenantId);
  if (error) throw new Error(`update-failed stamp failed: ${error.message}`);
}

/**
 * Roll a tenant back to the ref it ran before, pin it out of future waves
 * either way, and keep the failure on its row for the UI. True when the
 * rollback came back healthy.
 */
async function rollBackAndPin(
  row: CandidateRow,
  record: Awaited<ReturnType<typeof loadTenantRuntime>>,
  latest: RuntimeImageRow,
  reason: string,
  tickStartedAt: number,
): Promise<boolean> {
  const prevRef = row.runtime_image_ref;
  let rolledBack = false;
  let rollbackNote = "no previous ref to roll back to";
  if (prevRef) {
    try {
      invalidateTenantRuntimeCache(row.tenant_id);
      await redeployRuntimeToImage(record, prevRef, {
        healthTimeoutMs: CRON_ROLLBACK_HEALTH_TIMEOUT_MS,
        maxHealthWaitMs: Math.max(
          CRON_ROLLBACK_HEALTH_TIMEOUT_MS,
          TICK_BUDGET_MS - (Date.now() - tickStartedAt),
        ),
      });
      rolledBack = true;
      rollbackNote = `rolled back to ${prevRef}`;
    } catch (rollbackErr) {
      rollbackNote = `rollback failed: ${
        rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)
      }`;
    }
  }
  await stampUpdateFailed(
    row.tenant_id,
    `auto-update to ${latest.version} failed (${reason}); ${rollbackNote}`,
    true,
  );
  return rolledBack;
}

/**
 * One rollout tick. Serial per tenant (redeploys are heavyweight; the tally
 * caps live ones), each tenant in its own try/catch so one broken row never
 * stalls the fleet.
 */
export async function runImageRollout(): Promise<ImageRolloutTally> {
  const tickStartedAt = Date.now();
  const tally: ImageRolloutTally = {
    stage: "none",
    target: null,
    candidates: 0,
    staged: 0,
    updated: 0,
    alreadyLatest: 0,
    skippedBusy: 0,
    skippedRunning: 0,
    skippedChanged: 0,
    skippedNewer: 0,
    skippedWindow: 0,
    failed: 0,
    rolledBack: 0,
    pending: 0,
    promoted: false,
    halted: false,
    preflightFailed: false,
    errors: [],
  };

  const latest = await getLatestRuntimeImage();
  if (!latest) return tally;
  const stage = (latest.rollout_stage ?? "fleet") as "canary" | "fleet" | "halted";
  tally.stage = stage;
  tally.target = latest.version;
  if (stage === "halted") return tally;

  // Preflight before touching any tenant: if the provider can't pull the image,
  // every redeploy this tick would fail, and the failure handler would pin
  // tenants and halt the wave for a cause that has nothing to do with them.
  // Reported as a plain error and left for the next tick, which self-heals once
  // the credential is fixed — no rows mutated, nothing to un-pin by hand.
  const pullable = await probeImagePullable(latest.image_ref);
  if (!pullable.ok) {
    tally.preflightFailed = true;
    tally.errors.push(`registry preflight: ${pullable.detail}`);
    return tally;
  }

  const canaryIds = stage === "canary" ? await canaryTenantIds() : null;
  if (stage === "canary" && canaryIds && canaryIds.size === 0) {
    // No canary cohort configured — waves degrade to a plain fleet rollout.
    await setRolloutStage(latest, "fleet");
    tally.stage = "fleet";
    tally.promoted = true;
  }

  const { data, error } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select(
      "tenant_id, runtime_image_ref, runtime_update_status, runtime_update_started_at, image_pinned, sleeping",
    )
    .in("runtime_provider", runtimeProvidersThatCan("update"))
    .eq("status", "active")
    .eq("image_pinned", false);
  if (error) throw new Error(`rollout fleet query failed: ${error.message}`);

  const inWave = (row: CandidateRow) =>
    tally.stage !== "canary" || (canaryIds?.has(row.tenant_id) ?? false);
  const rows = ((data ?? []) as CandidateRow[]).filter(inWave);
  const windows = await updateWindows(rows.map((row) => row.tenant_id));
  const restartAllowed = (tenantId: string) =>
    windows !== "unknown" && mayRestartForUpdate(windows.get(tenantId) ?? null, new Date());

  let liveBudget = maxLiveRedeploys();
  let sawFailure = false;

  for (const row of rows) {
    if (imageRefsMatch(row.runtime_image_ref, latest.image_ref)) {
      tally.alreadyLatest += 1;
      continue;
    }
    tally.candidates += 1;

    // Another principal (the manual route, or a previous tick) is mid-update,
    // or a previous tick left its update in progress (still starting). Read the
    // provider first: an update to this image gets confirmed or judged below
    // (`inFlightVerdict`); otherwise a fresh claim is respected and a stale one
    // is treated as crashed and re-eligible.
    const claimedAt = row.runtime_update_started_at
      ? new Date(row.runtime_update_started_at).getTime()
      : 0;
    const inFlight = row.runtime_update_status === "running" && claimedAt > 0;
    const claimAgeMs = Date.now() - claimedAt;

    try {
      invalidateTenantRuntimeCache(row.tenant_id);
      const record = await loadTenantRuntime(row.tenant_id);
      const status = await probeRuntimeStatus(record).catch(() => null);
      if (!status || status.status === "not_found") {
        tally.errors.push(`${row.tenant_id}: provider status unavailable`);
        continue;
      }
      // Provider truth beats the stamp: reconcile instead of redeploying a
      // tenant that is already serving the target (e.g. manual update raced
      // this tick). The provider's image is only its configuration, though: an
      // update still in progress is confirmed by the new version answering.
      if (status.imageRef && imageRefsMatch(status.imageRef, latest.image_ref)) {
        if (inFlight) {
          const serving = typeof status.instances === "number" && status.instances > 0;
          const bootedFresh = serving && await probeRuntimeBootedSince(record, claimedAt);
          const containerStarted =
            serving && !bootedFresh && claimAgeMs >= STALE_RUNNING_MS
              ? await probeRuntimeContainerStarted(record, claimedAt)
              : null;
          const verdict = inFlightVerdict({ serving, bootedFresh, containerStarted, claimAgeMs });
          if (verdict === "wait") {
            tally.pending += 1;
            continue;
          }
          if (verdict === "fail") {
            // Same budget as a live redeploy's rollback; next tick otherwise.
            if (
              liveBudget <= 0 ||
              Date.now() - tickStartedAt + CRON_ROLLBACK_HEALTH_TIMEOUT_MS > TICK_BUDGET_MS
            ) {
              tally.skippedBusy += 1;
              continue;
            }
            // Overlapping ticks both see this row: only the one that re-claims
            // it rolls back.
            if (!await claimUpdate(row)) {
              tally.skippedChanged += 1;
              continue;
            }
            liveBudget -= 1;
            sawFailure = true;
            tally.failed += 1;
            const minutes = Math.round(claimAgeMs / 60_000);
            const reason =
              containerStarted === true
                ? `it started but did not come online in ${minutes} minutes`
                : `it had still not started after ${minutes} minutes`;
            if (await rollBackAndPin(row, record, latest, reason, tickStartedAt)) tally.rolledBack += 1;
            tally.errors.push(`${row.tenant_id}: ${reason}`);
            continue;
          }
        }
        await markWorkspaceRuntimeImageDeployed({
          tenantId: row.tenant_id,
          image: imageRowToInput(latest),
        });
        if (inFlight) tally.updated += 1;
        else tally.alreadyLatest += 1;
        continue;
      }

      if (inFlight && claimAgeMs < STALE_RUNNING_MS) {
        tally.skippedRunning += 1;
        continue;
      }

      // A canary can be ahead of the registered image even with automatic
      // updates enabled. Prefer provider truth over a stale deployment stamp.
      if (isRuntimeImageDowngrade(status.imageRef ?? row.runtime_image_ref, latest.image_ref)) {
        tally.skippedNewer += 1;
        continue;
      }

      const serving = typeof status.instances === "number" && status.instances > 0;
      if (!serving) {
        if (!await claimUpdate(row)) {
          tally.skippedChanged += 1;
          continue;
        }
        // Config-only staging: applies on next wake, no health wait needed
        // (the wake path's own health gate covers a bad boot).
        try {
          await redeployRuntimeToImage(record, latest.image_ref);
          await markWorkspaceRuntimeImageDeployed({
            tenantId: row.tenant_id,
            image: imageRowToInput(latest),
          });
          tally.staged += 1;
        } catch (err) {
          await stampUpdateFailed(row.tenant_id, err instanceof Error ? err.message : String(err), false);
          throw err;
        }
        continue;
      }

      // Awake: only inside the owner's update hours (if they chose any), in an
      // idle moment, and within the live budget — redeploys per tick, and the
      // time this tick has left.
      if (!restartAllowed(row.tenant_id)) {
        tally.skippedWindow += 1;
        continue;
      }
      if (liveBudget <= 0 || Date.now() - tickStartedAt + LIVE_REDEPLOY_WORST_MS > TICK_BUDGET_MS) {
        tally.skippedBusy += 1;
        continue;
      }
      if (await hasActiveRuntimeWork(row.tenant_id)) {
        tally.skippedBusy += 1;
        continue;
      }
      const busy = await probeRuntimeBusy({
        runtimeUrl: record.runtimeUrl,
        runtimeAuthSecret: record.runtimeAuthSecret,
      });
      if (busy.block) {
        tally.skippedBusy += 1;
        continue;
      }

      if (!await claimUpdate(row)) {
        tally.skippedChanged += 1;
        continue;
      }
      liveBudget -= 1;
      try {
        await redeployRuntimeToImage(record, latest.image_ref, {
          healthTimeoutMs: CRON_HEALTH_TIMEOUT_MS,
          // Past the deadline only while the provider hasn't started the new
          // container, and never into the time its rollback would need.
          maxHealthWaitMs: Math.max(
            CRON_HEALTH_TIMEOUT_MS,
            TICK_BUDGET_MS - (Date.now() - tickStartedAt) - CRON_ROLLBACK_HEALTH_TIMEOUT_MS,
          ),
        });
        await markWorkspaceRuntimeImageDeployed({
          tenantId: row.tenant_id,
          image: imageRowToInput(latest),
        });
        tally.updated += 1;
      } catch (err) {
        if (isRuntimeStillStartingError(err)) {
          // Not a verdict on the image, and a rollback would wait on the same
          // slow start. The claim stays `running`; a later tick confirms it.
          tally.pending += 1;
          continue;
        }
        sawFailure = true;
        tally.failed += 1;
        const message = err instanceof Error ? err.message : String(err);
        if (await rollBackAndPin(row, record, latest, message, tickStartedAt)) tally.rolledBack += 1;
        tally.errors.push(`${row.tenant_id}: ${message}`);
      }
    } catch (err) {
      tally.errors.push(
        `${row.tenant_id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Wave transitions — evaluated after the pass so this tick's own work
  // counts toward promotion.
  if (tally.stage === "canary" && canaryIds && canaryIds.size > 0) {
    if (sawFailure) {
      await setRolloutStage(latest, "halted");
      tally.halted = true;
      return tally;
    }
    const stagedAt = latest.rollout_stage_at
      ? new Date(latest.rollout_stage_at).getTime()
      : new Date(latest.created_at).getTime();
    const soaked = Date.now() - stagedAt >= canarySoakMs();
    if (soaked) {
      const { data: cohort } = await supabaseAdmin()
        .from("workspace_runtimes")
        .select("tenant_id, runtime_image_ref, runtime_update_status")
        .in("tenant_id", [...canaryIds])
        .in("runtime_provider", runtimeProvidersThatCan("update"))
        .eq("status", "active");
      const allHealthy = (cohort ?? []).every(
        (t) =>
          imageRefsMatch(t.runtime_image_ref, latest.image_ref) &&
          t.runtime_update_status !== "failed",
      );
      if (allHealthy && (cohort ?? []).length > 0) {
        await setRolloutStage(latest, "fleet");
        tally.promoted = true;
      }
    }
  }

  return tally;
}
