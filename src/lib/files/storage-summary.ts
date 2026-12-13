import type { AgentStorageSummary } from "./browser-types";

/** The ops report also includes private filenames and thread statistics.
 * Explicitly allowlist totals: never proxy the raw report to a browser. */
export function storageSummary(
  value: unknown,
  checkedAt = new Date().toISOString(),
): AgentStorageSummary {
  const report = value as { agents?: unknown; truncated?: unknown } | null;
  if (!Array.isArray(report?.agents)) throw new Error("Invalid storage report");
  const bySlug = new Map<string, number>();
  for (const item of report.agents) {
    const row = item as { slug?: unknown; totalBytes?: unknown } | null;
    if (
      typeof row?.slug !== "string" ||
      typeof row.totalBytes !== "number" ||
      !Number.isFinite(row.totalBytes) ||
      row.totalBytes < 0
    )
      continue;
    bySlug.set(row.slug, row.totalBytes);
  }
  return {
    agents: [...bySlug].map(([slug, bytes]) => ({ slug, bytes })),
    checkedAt,
    partial: report.truncated === true,
  };
}
