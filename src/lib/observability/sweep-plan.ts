/**
 * Pure planning helpers for the observability retention sweep
 * (`archive-sweep.ts`), split out so they can be tested without Supabase or a
 * runtime.
 */

/**
 * How long a day may wait for its usage rollup. A day whose rollup fails is
 * normally left in the hot store and retried on the next pass, so the Overview
 * never loses it; once it is this many days past the retention cutoff it is
 * archived anyway, because a store that cannot shed days is the outage this
 * sweep exists to prevent.
 */
export const ROLLUP_GRACE_DAYS = 3;

export type SweepPlanDomains = Record<string, { day: string; rows: number }[]>;

/**
 * The runtime's per-domain plan, regrouped day-first and oldest first. The
 * sweep handles one whole day at a time: its usage is rolled up from the hot
 * store before any of its domains is exported, since each export deletes the
 * rows that rollup reads. Empty entries are dropped.
 */
export function planDays(domains: SweepPlanDomains | undefined): { day: string; domains: string[] }[] {
  const byDay = new Map<string, string[]>();
  for (const [domain, days] of Object.entries(domains ?? {})) {
    for (const { day, rows } of days) {
      if (rows === 0) continue;
      const list = byDay.get(day) ?? [];
      list.push(domain);
      byDay.set(day, list);
    }
  }
  return [...byDay.keys()]
    .sort()
    .map((day) => ({ day, domains: byDay.get(day) ?? [] }));
}

/** True when `day` may still wait for its rollup instead of being archived without one. */
export function withinRollupGrace(day: string, before: string): boolean {
  const cutoff = new Date(`${before}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - ROLLUP_GRACE_DAYS);
  return day >= cutoff.toISOString().slice(0, 10);
}
