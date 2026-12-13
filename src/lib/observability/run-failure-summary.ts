/**
 * Pure aggregation for the fleet-wide failed-run monitor: group recent
 * `background_agent_runs` failures by tenant and decide whether the picture
 * looks like one tenant's problem or a platform-wide incident.
 * Kept side-effect-free so the alert decision is unit-testable.
 */

export type FailedRunRow = {
  tenant_id: string;
  agent_id: string | null;
  trigger_kind: string;
  last_error: string | null;
  id: string;
};

export type TenantFailureSummary = {
  tenantId: string;
  failedCount: number;
  /** Up to 3 distinct error messages, truncated for alert payloads. */
  sampleErrors: string[];
};

export type RunFailureSummary = {
  totalFailed: number;
  tenantsAffected: number;
  /** True when failures span at least `multiTenantThreshold` tenants. */
  platformWide: boolean;
  tenants: TenantFailureSummary[];
};

const ERROR_SAMPLE_LIMIT = 3;
const ERROR_SAMPLE_MAX_CHARS = 300;

export const DEFAULT_MULTI_TENANT_THRESHOLD = 3;

export function summarizeFailedRuns(
  rows: FailedRunRow[],
  opts?: { multiTenantThreshold?: number },
): RunFailureSummary {
  const threshold = opts?.multiTenantThreshold ?? DEFAULT_MULTI_TENANT_THRESHOLD;
  const byTenant = new Map<string, { count: number; errors: Set<string> }>();
  for (const row of rows) {
    const entry = byTenant.get(row.tenant_id) ?? { count: 0, errors: new Set() };
    entry.count += 1;
    const message = (row.last_error ?? "").trim();
    if (message.length > 0 && entry.errors.size < ERROR_SAMPLE_LIMIT) {
      entry.errors.add(message.slice(0, ERROR_SAMPLE_MAX_CHARS));
    }
    byTenant.set(row.tenant_id, entry);
  }
  const tenants = [...byTenant.entries()]
    .map(([tenantId, entry]) => ({
      tenantId,
      failedCount: entry.count,
      sampleErrors: [...entry.errors],
    }))
    .sort((a, b) => b.failedCount - a.failedCount || a.tenantId.localeCompare(b.tenantId));
  return {
    totalFailed: rows.length,
    tenantsAffected: tenants.length,
    platformWide: tenants.length >= threshold,
    tenants,
  };
}
