import "server-only";

import { readUsagePages } from "./read-usage-pages";

import { supabaseAdmin } from "@/lib/supabase/server";

import {
  dailyUsageRows,
  dayWindow,
  maxMergeDailyUsage,
  utcDay,
  windowUsesRollups,
  type DailyUsageRow,
  type DailyUsageSource,
} from "./daily-usage";
import {
  loadTokenUsageByAgent,
  loadTraceVolume,
  makeRuntimeClient,
  type DateWindow,
} from "./runtime-usage";

/**
 * Supabase side of `observability_daily_usage` (see `daily-usage.ts`).
 */

const COLUMNS = "day, agent_slug, source, input_tokens, output_tokens, runs, error_runs";

/** Postgres / PostgREST "no such table": the migration has not been applied yet. */
export function isMissingTableError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export class DailyUsageTableMissingError extends Error {
  constructor() {
    super("observability_daily_usage is missing — apply the migration");
  }
}

export type DailyUsageInWindow = {
  rows: DailyUsageRow[];
  /** Newest day the sweep has rolled up from the hot store, if any. */
  lastHotDay: string | null;
};

/**
 * The rollup rows overlapping `window`, plus the newest `hot` day (which marks
 * where the runtime's own numbers take over). Best-effort: on any read failure
 * — including the table not existing yet — it returns nothing, and the
 * Overview falls back to the runtime alone, which is what it showed before.
 * Strict callers paginate and reject missing or incomplete history instead.
 * A window shorter than a day reads nothing (see `windowUsesRollups`).
 */
export async function loadDailyUsage(
  tenantId: string,
  window: DateWindow,
  options: { strict?: boolean } = {},
): Promise<DailyUsageInWindow> {
  if (!windowUsesRollups(window)) return { rows: [], lastHotDay: null };
  const admin = supabaseAdmin();
  const [rowsRes, lastHotRes] = await Promise.all([
    options.strict ? readUsagePages((from, to) => admin
      .from("observability_daily_usage").select(COLUMNS).eq("tenant_id", tenantId)
      .gte("day", utcDay(window.start)).lte("day", utcDay(window.end))
      .order("day").order("agent_slug").order("source").range(from, to)
    ).then((data) => ({ data, error: null })) : admin
      .from("observability_daily_usage")
      .select(COLUMNS)
      .eq("tenant_id", tenantId)
      .gte("day", utcDay(window.start))
      .lte("day", utcDay(window.end))
      .limit(10_000),
    admin
      .from("observability_daily_usage")
      .select("day")
      .eq("tenant_id", tenantId)
      .eq("source", "hot")
      .order("day", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const error = rowsRes.error ?? lastHotRes.error;
  if (error) {
    if (options.strict) throw new Error(`daily usage read failed: ${error.message}`);
    if (!isMissingTableError(error)) {
      console.warn(`[daily-usage] read failed for ${tenantId}: ${error.message}`);
    }
    return { rows: [], lastHotDay: null };
  }
  return {
    rows: (rowsRes.data ?? []) as DailyUsageRow[],
    lastHotDay: (lastHotRes.data as { day: string } | null)?.day ?? null,
  };
}

/**
 * Upsert one day's rows, never lowering a number already stored for the same
 * (day, agent, source) — see `maxMergeDailyUsage`.
 */
export async function writeDailyUsage(
  tenantId: string,
  day: string,
  source: DailyUsageSource,
  rows: DailyUsageRow[],
): Promise<void> {
  const admin = supabaseAdmin();
  const existing = await admin
    .from("observability_daily_usage")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("day", day)
    .eq("source", source);
  if (existing.error) {
    if (isMissingTableError(existing.error)) throw new DailyUsageTableMissingError();
    throw new Error(`daily usage read ${day}: ${existing.error.message}`);
  }
  const merged = maxMergeDailyUsage((existing.data ?? []) as DailyUsageRow[], rows);
  if (merged.length === 0) return;
  const updatedAt = new Date().toISOString();
  const { error } = await admin.from("observability_daily_usage").upsert(
    merged.map((row) => ({ ...row, day, source, tenant_id: tenantId, updated_at: updatedAt })),
    { onConflict: "tenant_id,day,agent_slug,source" },
  );
  if (error) {
    if (isMissingTableError(error)) throw new DailyUsageTableMissingError();
    throw new Error(`daily usage write ${day}: ${error.message}`);
  }
}

/**
 * Record a day from the hot store, just before the sweep archives it: the same
 * per-agent token and run reads the Overview makes, over one UTC day. Passive,
 * like every sweep read. Throws when the runtime can't answer.
 */
export async function rollUpHotDay(tenantId: string, day: string): Promise<number> {
  const runtimeFetch = makeRuntimeClient(tenantId);
  const window = dayWindow(day);
  const [tokens, traces] = await Promise.all([
    loadTokenUsageByAgent(runtimeFetch, window),
    loadTraceVolume(runtimeFetch, window, "agent"),
  ]);
  const rows = dailyUsageRows(day, "hot", tokens, traces.groups);
  await writeDailyUsage(tenantId, day, "hot", rows);
  return rows.length;
}
