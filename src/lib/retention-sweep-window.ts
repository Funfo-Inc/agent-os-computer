/**
 * When a tenant is due for a retention sweep.
 *
 * **The bug this exists to fix.** Both retention lanes — observability
 * (`lib/observability/archive-sweep.ts`) and background-run logs
 * (`lib/logs/archive-sweep.ts`) — ran once a day at a fixed instant and skipped
 * any runtime that was scaled to zero, on the stated assumption that "missed
 * days catch up on a later run". They don't. A tenant that auto-sleeps is
 * asleep at 18:30 UTC *every* day, so the later run never finds it awake, and
 * its hot store simply grows forever.
 *
 * Measured across the fleet on 2026-08-23, before this change:
 *
 * ```
 *   tenant                    obs partitions   log archives
 *   computer A                           88             29   <- busy box, usually awake
 *   computer B                            9              0   <- stalled 2026-08-14
 *   the other eight                       0              0   <- never swept. ever.
 * ```
 *
 * Retention was, in practice, a feature that served one workspace.
 *
 * **The fix is scheduling, not mechanism.** Nothing was wrong with the export
 * itself. What was wrong is that eligibility was tied to the wall clock when it
 * should have been tied to the tenant: *has this workspace actually been swept
 * recently?* So the crons now run every 20 minutes and each tenant is gated by
 * its own `last_*_sweep_at`. A workspace awake for any 20-minute window in a
 * day gets swept that day; one that is awake constantly still gets swept only
 * about daily, because the cooldown — not the cron — is what paces the work.
 *
 * The cost of the extra ticks is close to nothing: a sleeping tenant is
 * recognised from its `sleeping` marker and answers a synthetic 503 without a
 * network round trip, and a recently-swept one is filtered out here, before any
 * request is made at all.
 */

/**
 * How long a completed sweep suppresses the next one.
 *
 * Deliberately under 24h. At exactly a day, a tenant swept at 09:05 is
 * ineligible at 09:00 the next morning and slips forward an hour every day
 * until it lands in whatever window it happens to be asleep for — the same
 * fixed-instant fragility this change is removing, just slower. Twenty hours
 * keeps the work daily in practice while letting the eligible moment drift
 * freely across the clock.
 */
export const SWEEP_COOLDOWN_MS = 20 * 60 * 60 * 1000;

/**
 * Is this tenant due?
 *
 * `null`/never-swept is always due — that is the eight workspaces above, and
 * they should go first.
 */
export function isSweepDue(
  lastSweptAt: string | Date | null | undefined,
  now: Date = new Date(),
  cooldownMs: number = SWEEP_COOLDOWN_MS,
): boolean {
  if (lastSweptAt == null) return true;
  const last = lastSweptAt instanceof Date ? lastSweptAt : new Date(lastSweptAt);
  // An unparseable stamp is treated as "never": better a redundant sweep than a
  // workspace silently excluded forever by one bad timestamp.
  if (Number.isNaN(last.getTime())) return true;
  return now.getTime() - last.getTime() >= cooldownMs;
}

/**
 * Whether a finished pass counts as "swept" for cooldown purposes.
 *
 * Only a pass that actually reached the runtime AND drained its backlog does.
 * The two exclusions are the whole point:
 *
 *  - **asleep** — stamping here is what made the old catch-up claim false. An
 *    untouched workspace must stay immediately eligible so the next tick can
 *    catch whatever awake window it has. (The log lane used to stamp on asleep
 *    to keep its least-recently-swept ordering fair; ordering still works,
 *    because a never-stamped tenant sorts first either way.)
 *  - **capped** — a tenant that hit the per-run export cap has more to do right
 *    now, and it is awake right now. Leaving it eligible drains a backlog over
 *    consecutive ticks instead of one batch per day, which for a workspace with
 *    years of unswept days is the difference between converging this afternoon
 *    and converging next quarter.
 */
export function shouldStampSwept(outcome: {
  asleep: boolean;
  hitExportCap: boolean;
}): boolean {
  return !outcome.asleep && !outcome.hitExportCap;
}
