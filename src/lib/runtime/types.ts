import type { Json } from "@/lib/supabase/types";

/**
 * Where an agent computer runs: the `provider` of one of the drivers this build
 * has (`installed-drivers.ts`), as stored in
 * `workspace_runtimes.runtime_provider`. `local` is the local edition: the
 * agent computer is a process next to the web app at a fixed address. It has no
 * provider API, never sleeps, and is not resized, redeployed or destroyed from
 * here. Ask what a provider can do with `runtimeProviderCan`
 * (`driver-registry.ts`); don't compare names.
 */
export type RuntimeProvider = string;

export type RuntimeRecord = {
  tenantId: string;
  /**
   * The tenant's slug, read from `tenants` with the row. A provider's driver
   * checks the resources the row names against it before it acts, and refuses
   * when it is missing.
   */
  tenantSlug?: string | null;
  provider: RuntimeProvider;
  providerRuntimeId: string | null;
  runtimeUrl: string | null;
  runtimeAuthSecret: string | null;
  providerMetadata: Json;
  status: string;
  /**
   * Per-workspace always-on posture. `false` pins the runtime up: the idle-sweep
   * cron keeps it awake and the active-run guard must never scale it to zero.
   * Defaults to `true` (auto-sleep allowed) when the column is absent.
   */
  autoSleepEnabled: boolean;
  /**
   * `workspace_runtimes.auto_sleep_schedule` — working hours during which an
   * auto-sleep runtime is kept awake. Raw JSON; read it through
   * `shouldKeepRuntimeAwake`, which validates it and fails safe.
   */
  autoSleepSchedule?: Json | null;
};

export type RuntimeTransport = {
  url: string;
  gatewaySecret: string;
  provider: RuntimeProvider;
  woke: boolean;
  /**
   * True when readiness was requested with `wake: false` (a passive read) and
   * the runtime was found scaled to zero, so we deliberately did NOT cold-start
   * it. The transport's `url`/`gatewaySecret` are still populated, but the
   * runtime is not serving — callers should not issue the request.
   */
  asleep?: boolean;
  /**
   * Set alongside `asleep` when the sleeping verdict is NOT provider truth:
   * the status probe against the provider's management API failed (a cloud
   * host's API can serve 503s for short stretches), so the runtime may well be
   * up — we just couldn't ask. Callers keep the asleep-style degrade, but
   * routes can answer "provider temporarily unavailable" instead of a
   * misleading application error.
   */
  providerUnavailable?: boolean;
};

export type RuntimeExecResult = {
  stdout: string;
  stderr?: string;
  exitCode?: number;
};

export type RuntimeProvisionProvider = RuntimeProvider;
