/**
 * The lookups every signed-in page and every agent turn depends on. When one of
 * them fails, the app fails for everyone, whatever they were doing.
 *
 * The select strings live here, not inline, so `pnpm db:smoke`
 * (scripts/db-smoke.mts) runs the exact queries the app runs. It is the check to
 * run right after a migration is applied: a schema can be valid, pass every test
 * and still break one of these in the API layer (docs/environments.md,
 * "After applying a migration").
 *
 * Every join here names its foreign key (`table!<key name>`). A join that names
 * no key fails with PGRST201 the moment the API layer sees a second route
 * between the two tables, which is what took every /api/w/<slug>/* route down
 * on 2026-12-03: a new table with keys to both tenants and tenant_members read
 * as a many-to-many link between them
 * (supabase/tests/api_join_ambiguity.test.sql keeps that shape out of CI).
 */

/** A member's agent computer by slug: `workspaceMembershipForUser`, behind every /api/w/<slug>/* route. */
export const AGENT_COMPUTER_BY_SLUG_SELECT =
  "tenant_id, role, tenants!tenant_members_tenant_id_fkey!inner (id, slug, name)";

/** The agent computers a person belongs to: GET /api/admin/tenants, which the switcher and the app shell load. */
export const AGENT_COMPUTER_LIST_SELECT = `id, slug, name, created_at, updated_at,
         workspace_runtimes!workspace_runtimes_tenant_id_fkey (
           baseline_checkpoint,
           desired_state, status, sleeping, region, created_at, updated_at
         ),
         tenant_health!tenant_health_tenant_id_fkey (
           runtime_state, gateway_health, last_checked_at,
           last_runtime_heartbeat_at, last_awake_at,
           resume_latency_ms, storage_usage_bytes, last_error
         ),
         tenant_members!tenant_members_tenant_id_fkey!inner (
           role
         )`;

/** Where an agent computer runs: `loadTenantRuntime`, behind every call the control plane makes to one. */
export const RUNTIME_RECORD_SELECT =
  "tenant_id, runtime_provider, provider_runtime_id, runtime_url, runtime_auth_secret, provider_metadata, status, auto_sleep_enabled, auto_sleep_schedule, tenants!workspace_runtimes_tenant_id_fkey ( slug )";

export type CriticalLookup = {
  /** What stops working when this lookup fails, in a few words. */
  name: string;
  table: "tenant_members" | "tenants" | "workspace_runtimes";
  select: string;
};

export const CRITICAL_LOOKUPS: readonly CriticalLookup[] = [
  { name: "agent computer by slug", table: "tenant_members", select: AGENT_COMPUTER_BY_SLUG_SELECT },
  { name: "agent computer list", table: "tenants", select: AGENT_COMPUTER_LIST_SELECT },
  { name: "where an agent computer runs", table: "workspace_runtimes", select: RUNTIME_RECORD_SELECT },
];
