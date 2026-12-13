import "server-only";

import { effectiveObservabilityRetentionDays } from "@/lib/observability/retention";
import { planDays, withinRollupGrace } from "@/lib/observability/sweep-plan";
import { presignPut } from "@/lib/r2/client";
import { isSweepDue, shouldStampSwept } from "@/lib/retention-sweep-window";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DailyUsageTableMissingError, rollUpHotDay } from "@/lib/usage/daily-usage-store";

/** The shapes a plan entry may have before it becomes part of a storage key. */
const ARCHIVE_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ARCHIVE_DOMAIN_RE = /^[a-z][a-z0-9_]{0,40}$/;

/**
 * Daily observability retention sweep (docs/plans/observability-history.md).
 *
 * For every awake tenant runtime: ask which UTC days of observability events
 * are older than the retention window, export each as a Parquet partition to
 * R2 (runtime-side, via a presigned PUT — the runtime never holds R2
 * credentials), and record it in the `observability_archive_partitions`
 * manifest. The runtime deletes a day's rows only after its upload succeeds,
 * and the plan is derived from what's still in the hot store — so a crash at
 * any point leaves a day that simply gets re-exported (same key, overwrite)
 * on the next run. Sleeping tenants are still skipped — the fetch is passive
 * and must never cold-start a box just to do housekeeping.
 *
 * What changed on 2026-08-23: this used to run once a day at a fixed instant,
 * and a skipped-because-asleep tenant simply lost its turn until the next day,
 * when it was reliably asleep again. Eight of ten workspaces had therefore
 * never been swept even once. The cron now ticks every 20 minutes and each
 * tenant is paced by its own `last_observability_sweep_at` cooldown, so being
 * awake for any short window in a day is enough. See
 * `lib/retention-sweep-window.ts` for why the stamp is withheld on an asleep or
 * capped pass — that withholding is the actual fix.
 */

/** Cap per (tenant, run) so one backlogged tenant can't eat the cron budget. */
const MAX_EXPORTS_PER_TENANT = 45;

/**
 * Wall-clock budget for one tick. The cron is frequent now, so a tick that
 * overruns is worse than a tick that leaves work for its successor — the
 * successor is 20 minutes away, not a day. Mirrors the log lane's budget.
 */
const SWEEP_BUDGET_MS = 240_000;

type PlanResponse = {
  ok?: boolean;
  domains?: Record<string, { day: string; rows: number }[]>;
};

type ExportResponse = { ok?: boolean; rows?: number; bytes?: number; error?: string };

export type SweepTally = {
  tenants: number;
  skippedAsleep: number;
  /** In cooldown — swept recently enough that this tick has nothing to do. */
  skippedRecent: number;
  skippedOutOfTime: number;
  exported: number;
  errors: string[];
};

export async function sweepObservabilityArchives(): Promise<SweepTally> {
  const admin = supabaseAdmin();
  const tally: SweepTally = {
    tenants: 0,
    skippedAsleep: 0,
    skippedRecent: 0,
    skippedOutOfTime: 0,
    exported: 0,
    errors: [],
  };
  const deadline = Date.now() + SWEEP_BUDGET_MS;

  const { data: tenants, error } = await admin
    .from("workspace_runtimes")
    .select(
      "tenant_id, observability_retention_days, last_observability_sweep_at, tenants!inner(slug)",
    )
    .not("runtime_url", "is", null)
    // Least-recently-swept first, never-swept ahead of everyone. On the first
    // run after this ships that is eight workspaces with years of backlog, and
    // they should not queue behind the one box that is already up to date.
    .order("last_observability_sweep_at", { ascending: true, nullsFirst: true });
  if (error) {
    tally.errors.push(`tenant list: ${error.message}`);
    return tally;
  }

  for (const row of tenants ?? []) {
    const tenantId = (row as { tenant_id: string }).tenant_id;
    const slug =
      ((row as { tenants?: { slug?: string } }).tenants?.slug ?? tenantId).toString();
    tally.tenants += 1;

    // Cheapest check first: no request at all for a workspace already done
    // today. This is what keeps a 20-minute cron from doing 72x the work.
    const lastSwept = (row as { last_observability_sweep_at: string | null })
      .last_observability_sweep_at;
    if (!isSweepDue(lastSwept)) {
      tally.skippedRecent += 1;
      continue;
    }
    if (Date.now() >= deadline) {
      tally.skippedOutOfTime += 1;
      continue;
    }

    // Per workspace now: its own window when set, the fleet env default when
    // not. Computed inside the loop because each tenant's cutoff differs.
    const retention = effectiveObservabilityRetentionDays(
      (row as { observability_retention_days: number | null }).observability_retention_days,
    );
    const before = new Date(Date.now() - retention * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    try {
      const swept = await sweepTenant(tenantId, slug, before);
      if (swept === null) tally.skippedAsleep += 1;
      else {
        tally.exported += swept.exported;
        // Surfaced per day rather than swallowed: a workspace that quietly
        // exports nothing every tick is exactly the failure mode that let
        // these stores grow unnoticed in the first place.
        for (const failure of swept.failed) tally.errors.push(`${slug}: ${failure}`);
      }
      if (shouldStampSwept({ asleep: swept === null, hitExportCap: swept?.hitCap ?? false })) {
        await admin
          .from("workspace_runtimes")
          .update({ last_observability_sweep_at: new Date().toISOString() })
          .eq("tenant_id", tenantId);
      }
    } catch (err) {
      // Left unstamped on purpose: a failing workspace keeps its place at the
      // front of the queue rather than being marked done.
      tally.errors.push(`${slug}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return tally;
}

/**
 * Returns what this pass managed, or null when the runtime is asleep.
 *
 * `hitCap` matters to the caller: it means the workspace still has days queued
 * and is awake right now, so it must not be stamped as swept. `failed` carries
 * the days that could not be exported; the pass still counts as complete,
 * because a day that fails deterministically must not pin this workspace to the
 * head of the queue and starve every other one out of the tick's budget.
 */
async function sweepTenant(
  tenantId: string,
  slug: string,
  before: string,
): Promise<{ exported: number; hitCap: boolean; failed: string[] } | null> {
  const admin = supabaseAdmin();

  let plan: PlanResponse;
  try {
    const { response } = await tenantRuntimeFetch(
      tenantId,
      "/admin/observability/archive/plan",
      {
        method: "POST",
        body: JSON.stringify({ before }),
        passive: true,
      },
    );
    // Runtime predates the archive endpoints. Nothing to do and nothing
    // pending, so it counts as swept — otherwise it sits at the head of the
    // queue forever, re-asking every tick.
    if (response.status === 404) return { exported: 0, hitCap: false, failed: [] };
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      // The synthetic asleep 503 is a skip, not an error.
      if (response.status === 503 && text.includes("asleep")) return null;
      throw new Error(`plan ${response.status}: ${text.slice(0, 200)}`);
    }
    plan = (await response.json()) as PlanResponse;
  } catch (err) {
    if (err instanceof Error && /asleep/i.test(err.message)) return null;
    throw err;
  }

  let exported = 0;
  const failed: string[] = [];
  // Until the observability_daily_usage migration is applied, archive as before.
  let rollupAvailable = true;
  for (const { day, domains } of planDays(plan.domains)) {
    if (exported >= MAX_EXPORTS_PER_TENANT) return { exported, hitCap: true, failed };
    // Record the day's per-agent tokens and runs for the Audit Overview before
    // the exports below delete the rows they are read from.
    if (rollupAvailable) {
      try {
        await rollUpHotDay(tenantId, day);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (err instanceof DailyUsageTableMissingError) {
          rollupAvailable = false;
        } else if (withinRollupGrace(day, before)) {
          // Keep the day hot and retry next pass rather than lose its usage.
          failed.push(`usage/${day}: ${reason}`);
          continue;
        } else {
          failed.push(`usage/${day}: ${reason} (archived without usage)`);
        }
      }
    }
    for (const domain of domains) {
      if (exported >= MAX_EXPORTS_PER_TENANT) return { exported, hitCap: true, failed };

      // `day` and `domain` are what the agent computer answered. They go into
      // a storage key under this agent computer's folder, and a key is signed
      // as a URL, where `..` climbs: a domain of `../<another slug>/spans`
      // would have handed out a signed upload over another computer's archive.
      if (!ARCHIVE_DAY_RE.test(day) || !ARCHIVE_DOMAIN_RE.test(domain)) {
        failed.push(`${String(domain).slice(0, 40)}/${String(day).slice(0, 20)}: not a day or a domain name`);
        continue;
      }
      const key = `observability/${slug}/${domain}/day=${day}.parquet`;
      const putUrl = await presignPut(key, {
        expiresIn: 900,
        contentType: "application/octet-stream",
      });
      let body: ExportResponse;
      try {
        const { response } = await tenantRuntimeFetch(
          tenantId,
          "/admin/observability/archive/export",
          {
            method: "POST",
            body: JSON.stringify({ domain, day, putUrl }),
            passive: true,
          },
        );
        body = (await response.json().catch(() => ({}))) as ExportResponse;
        if (!response.ok || !body.ok) {
          throw new Error(`export ${domain}/${day}: ${body.error ?? response.status}`);
        }
      } catch (err) {
        // One day must not condemn the rest. This used to throw straight out of
        // the tenant loop, which made a single un-exportable day a poison pill:
        // one agent computer archived 2026-06-24, died on 2026-06-25, and would have
        // retried that same day every tick forever while two months of later
        // days sat behind it. Record and move on — the failed day is still in
        // the hot store and will be re-planned on the next pass.
        failed.push(`${domain}/${day}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if ((body.rows ?? 0) === 0) continue;

      // Upsert: a re-export after a crashed delete overwrites the same key,
      // so the manifest row just refreshes its counts.
      const { error } = await admin
        .from("observability_archive_partitions")
        .upsert(
          {
            tenant_id: tenantId,
            domain,
            day,
            r2_key: key,
            bytes: body.bytes ?? 0,
            rows: body.rows ?? 0,
          },
          { onConflict: "tenant_id,domain,day" },
        );
      if (error) throw new Error(`manifest ${domain}/${day}: ${error.message}`);
      exported += 1;
    }
  }
  return { exported, hitCap: false, failed };
}
