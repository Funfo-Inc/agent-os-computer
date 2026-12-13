import "server-only";

import { acquireRuntimeActivity } from "@/lib/runtime/active-run-guard";
import type {
  ImagePullCheck,
  RuntimeDriver,
  RuntimeExecOptions,
  RuntimeNetwork,
  RuntimeStatus,
} from "@/lib/runtime/driver";
import {
  anyRuntimeProviderBusy,
  defaultRuntimeProvider,
  runtimeDriverFor,
} from "@/lib/runtime/driver-registry";
import { markRuntimeAwake, touchRuntimeActivity } from "@/lib/runtime/idle";
import { DISPLAY_READ_MAX_AGE_MS } from "@/lib/runtime/recent-reads";
import { waitForRuntimeHealth } from "@/lib/runtime/runtime-health-wait";
import { shouldKeepRuntimeAwake } from "@/lib/runtime/sleep-schedule";
import { RUNTIME_RECORD_SELECT } from "@/lib/supabase/critical-lookups";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { RuntimeExecResult, RuntimeProvider, RuntimeRecord, RuntimeTransport } from "@/lib/runtime/types";

function normalizeProvider(value: string | null | undefined): RuntimeProvider {
  // A row with no provider routes to this build's default one. A row naming a
  // provider this build has no driver for keeps it, and is refused below.
  return value && value.length > 0 ? value : defaultRuntimeProvider();
}

/**
 * Each provider is reached through its driver (`driver.ts`); the drivers this
 * build has are listed in `installed-drivers.ts`. A row whose provider has no
 * driver (a retired one) is refused with this.
 */
function retiredProviderError(record: RuntimeRecord): Error {
  return new Error(`The ${record.provider} runtime is no longer supported for tenant ${record.tenantId}.`);
}

const TRANSIENT_FETCH_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);
const FETCH_MAX_ATTEMPTS = 4;

export class RuntimeHttpError extends Error {
  status: number;
  bodyText: string;

  constructor(status: number, bodyText: string, message: string) {
    super(message);
    this.name = "RuntimeHttpError";
    this.status = status;
    this.bodyText = bodyText;
  }
}

type RuntimeRow = {
  tenant_id: string;
  runtime_provider?: string | null;
  provider_runtime_id?: string | null;
  runtime_url?: string | null;
  runtime_auth_secret?: string | null;
  provider_metadata?: RuntimeRecord["providerMetadata"] | null;
  status: string;
  auto_sleep_enabled?: boolean | null;
  auto_sleep_schedule?: RuntimeRecord["autoSleepSchedule"];
  /** The owning tenant, embedded through the `tenant_id` foreign key. */
  tenants?: { slug: string | null } | { slug: string | null }[] | null;
};

type RuntimeSecretRow = {
  runtime_auth_secret: string | null;
};

// Short-TTL memo for the tenant runtime record. A single chat send resolves
// the record 3x (memory-thread ensure, enqueue, stream) and each resolve is
// two Supabase round-trips — but the URL/secret can't change mid-request.
// 15s is long enough to collapse one user action into one lookup and short
// enough that re-provision / runtime-update self-heals without coordination;
// writers call `invalidateTenantRuntimeCache` for an immediate cut-over.
const RUNTIME_RECORD_TTL_MS = 15_000;
const runtimeRecordCache = new Map<string, { record: RuntimeRecord; at: number }>();

export function invalidateTenantRuntimeCache(tenantId: string): void {
  runtimeRecordCache.delete(tenantId);
}

export async function loadTenantRuntime(tenantId: string): Promise<RuntimeRecord> {
  const cached = runtimeRecordCache.get(tenantId);
  if (cached && Date.now() - cached.at < RUNTIME_RECORD_TTL_MS) return cached.record;
  const admin = supabaseAdmin();
  const [{ data, error }, secret] = await Promise.all([
    admin
      .from("workspace_runtimes")
      .select(RUNTIME_RECORD_SELECT)
      .eq("tenant_id", tenantId)
      .single<RuntimeRow>(),
    loadRuntimeAuthSecret(admin, tenantId),
  ]);
  if (error || !data) {
    throw new Error(
      `Tenant ${tenantId} runtime not found: ${error?.message ?? "no row"}`,
    );
  }
  const provider = normalizeProvider(data.runtime_provider);
  const tenantRow = Array.isArray(data.tenants) ? data.tenants[0] : data.tenants;
  const record: RuntimeRecord = {
    tenantId: data.tenant_id,
    tenantSlug: tenantRow?.slug ?? null,
    provider,
    providerRuntimeId: data.provider_runtime_id ?? null,
    runtimeUrl: data.runtime_url ?? null,
    runtimeAuthSecret: secret ?? data.runtime_auth_secret ?? null,
    providerMetadata: data.provider_metadata ?? {},
    status: data.status,
    // Absent column → default to auto-sleep allowed.
    autoSleepEnabled: data.auto_sleep_enabled !== false,
    autoSleepSchedule: data.auto_sleep_schedule ?? null,
  };
  runtimeRecordCache.set(tenantId, { record, at: Date.now() });
  return record;
}

async function loadRuntimeAuthSecret(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("workspace_runtime_secrets")
    .select("runtime_auth_secret")
    .eq("tenant_id", tenantId)
    .maybeSingle<RuntimeSecretRow>();
  if (error) {
    // Local databases may not have run the cleanup migration yet. The caller
    // falls back to the legacy column until the migration lands.
    if (/workspace_runtime_secrets/i.test(error.message)) return null;
    throw new Error(`Tenant ${tenantId} runtime secret lookup failed: ${error.message}`);
  }
  return data?.runtime_auth_secret ?? null;
}

export async function ensureTenantRuntimeReady(
  tenantIdOrRecord: string | RuntimeRecord,
  opts?: { wake?: boolean },
): Promise<RuntimeTransport> {
  const record =
    typeof tenantIdOrRecord === "string" ? await loadTenantRuntime(tenantIdOrRecord) : tenantIdOrRecord;
  const driver = runtimeDriverFor(record.provider);
  if (!driver) throw retiredProviderError(record);
  // `wake: false` (passive reads) only changes a sleeping computer: the driver
  // reports `asleep` rather than waking it.
  const transport = await driver.ensureReady(record, opts);
  // Woke from scale-to-zero → clear the sleeping marker AND refresh
  // last_active_at so the sleep/wake UI and the idle sweep both see the runtime
  // as live again. AWAIT (not fire-and-forget): on Vercel a serverless function
  // is frozen the moment its response flushes, dropping any dangling promise —
  // and the wake route (/api/runtime/wake) returns immediately after this. A
  // dropped write left last_active_at ancient, so the very next idle-sweep tick
  // re-slept the runtime minutes after the user woke it. The await only costs a
  // single DB write, and only on an actual cold start (woke === true), which is
  // already a multi-second boot — negligible.
  if (transport.woke) await markRuntimeAwake(record.tenantId);
  return transport;
}

export type RuntimeFetchInit = RequestInit & {
  /**
   * Marks a passive read/poll (sidebar refresh, run-status reconcile, agent /
   * observability / audit list fetch). Passive calls do NOT count as user
   * activity: they don't refresh the idle clock (`touchRuntimeActivity`) and
   * don't hold the in-flight keep-alive lease (`acquireRuntimeActivity`). Without
   * this, an open dashboard's background polling pins the runtime awake forever —
   * its idle clock never goes stale, so the idle sweep never reclaims it.
   *
   * Defaults to `true` for plain GETs; run streams (`/stream`) stay active so
   * they keep the runtime warm for the stream's lifetime. Set explicitly to
   * override (e.g. a GET that must keep the runtime warm, or a non-GET that
   * shouldn't).
   *
   * NOTE: passive affects waking too. A passive read against a scaled-to-zero
   * runtime does NOT cold-start it (`wake: !passive` below) — it gets the
   * synthetic `asleep` 503 to degrade on, because otherwise an open tab's
   * background polling would re-wake the runtime on every poll and defeat
   * scale-to-zero entirely.
   */
  passive?: boolean;
};

const NOOP_ACTIVITY_RELEASE = async (): Promise<void> => {};

/**
 * Synthetic response for a passive read against a scaled-to-zero runtime we
 * declined to wake. 503 + an `asleep` marker so callers can tell "runtime
 * sleeping" apart from a real upstream error and degrade to empty/cached
 * instead of surfacing an error or cold-starting the runtime.
 *
 * `providerUnavailable` marks the variant where the sleeping verdict came from
 * a FAILED provider-API probe (the host's API degraded) rather than a real
 * instances=0 read — the body keeps `asleep: true` so every existing degrade
 * path behaves identically, and routes that want to can report the difference.
 */
function asleepRuntimeResponse(providerUnavailable: boolean): Response {
  return new Response(
    JSON.stringify(
      providerUnavailable
        ? { error: "runtime status unavailable", asleep: true, providerUnavailable: true }
        : { error: "agent computer asleep", asleep: true },
    ),
    {
      status: 503,
      headers: { "Content-Type": "application/json", "X-Runtime-Asleep": "1" },
    },
  );
}

/** True for the synthetic 503 above — the runtime is scaled to zero and this
 * passive read declined to wake it, as opposed to a real upstream failure. */
export function isRuntimeAsleepResponse(response: Response): boolean {
  return response.headers.get("X-Runtime-Asleep") === "1";
}

/**
 * Thrown by a route that proxies the runtime when it hits the synthetic
 * "asleep" response. Distinct from a real upstream failure: no amount of
 * retrying makes a scaled-to-zero runtime answer, so callers surface the wake
 * prompt rather than retrying through a cold-boot window that never opens.
 */
export class RuntimeAsleepError extends Error {
  constructor(message = "the agent computer is asleep") {
    super(message);
    this.name = "RuntimeAsleepError";
  }
}

/**
 * The status a route that proxies the runtime answers a failed call with.
 *
 * The browser reads 502/503 as "the agent computer isn't up yet" and retries
 * up to eight times through the boot window (`runtimeBootRetry`). That is right
 * when the runtime didn't answer: unreachable, or the ingress's own 502/503/504
 * while it boots. It is wrong when the runtime answered with an error of its
 * own. A DuckDB out-of-memory 500 retried eight times re-runs the query that
 * just failed eight more times, on a box that is already short of memory
 * (one agent computer's Audit page, 2026-10-13). Those come back as 500, which
 * the browser shows instead of retrying.
 */
export function runtimeProxyFailureStatus(error: unknown): 500 | 502 {
  if (error instanceof RuntimeHttpError && ![502, 503, 504].includes(error.status)) return 500;
  return 502;
}

export async function tenantRuntimeFetch(
  tenantId: string,
  path: string,
  init?: RuntimeFetchInit,
): Promise<{ response: Response; transport: RuntimeTransport }> {
  const record = await loadTenantRuntime(tenantId);
  const { passive: passiveOverride, ...requestInit } = init ?? {};
  const method = (requestInit.method ?? "GET").toUpperCase();
  // Reads/polls are passive by default; run streams stay active so they keep the
  // runtime warm while the stream is open. Callers can override either way.
  const passive = passiveOverride ?? (method === "GET" && !path.includes("/stream"));

  // Passive reads must not cold-start a sleeping runtime (`wake: !passive`) —
  // otherwise an open tab's background polls re-wake an idle runtime on every
  // poll, restarting the idle window and defeating scale-to-zero.
  const transport = await ensureTenantRuntimeReady(record, { wake: !passive });
  if (transport.asleep) {
    // Scaled to zero and we declined to wake it: serve a synthetic "asleep"
    // response. Callers degrade to empty/cached; RuntimeSleepGate (which asks
    // the provider directly, not via this path) drives the explicit user wake.
    return { response: asleepRuntimeResponse(transport.providerUnavailable === true), transport };
  }
  if (!passive) await touchRuntimeActivity(record);
  const releaseActivity = passive
    ? NOOP_ACTIVITY_RELEASE
    : await acquireRuntimeActivity(record, `${method} ${path}`);
  const headers = new Headers(requestInit.headers);
  const hasBody = requestInit.body !== undefined && requestInit.body !== null;
  if (hasBody && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set("X-Mastra-Auth", transport.gatewaySecret);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${transport.gatewaySecret}`);
  }
  const url = runtimeUrl(transport, path);
  try {
    const response = await fetchWithRetry(url, { ...requestInit, headers, cache: "no-store" });
    // Passive reads hold no lease, so there is nothing to release on body drain.
    if (passive) return { response, transport };
    return { response: withActivityRelease(response, releaseActivity, record), transport };
  } catch (err) {
    await releaseActivity();
    throw err;
  }
}

export async function tenantRuntimeApi<T = unknown>(
  tenantId: string,
  path: string,
  init?: RuntimeFetchInit,
): Promise<T> {
  const { response } = await tenantRuntimeFetch(tenantId, path, init);
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new RuntimeHttpError(
      response.status,
      text,
      `Tenant ${tenantId} ${init?.method ?? "GET"} ${path} failed: ${response.status}`,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function runtimeExec(
  tenantIdOrRecord: string | RuntimeRecord,
  script: string,
  options: RuntimeExecOptions = {},
): Promise<RuntimeExecResult> {
  const record =
    typeof tenantIdOrRecord === "string" ? await loadTenantRuntime(tenantIdOrRecord) : tenantIdOrRecord;
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.exec) throw retiredProviderError(record);
  // A computer that never sleeps has no idle clock or lease to keep.
  if (!driver.canSleep) return driver.exec(record, script, options);
  await touchRuntimeActivity(record);
  const releaseActivity = await acquireRuntimeActivity(record, "exec");
  try {
    return await driver.exec(record, script, options);
  } finally {
    await releaseActivity();
  }
}

/**
 * Run `argv` on the tenant's agent computer with `input` as its stdin — the way
 * to hand it a secret, since `runtimeExec`'s script and env both become command
 * lines any process in the container can read.
 */
export async function runtimeExecWithInput(
  tenantIdOrRecord: string | RuntimeRecord,
  argv: string[],
  input: string,
): Promise<RuntimeExecResult> {
  const record =
    typeof tenantIdOrRecord === "string" ? await loadTenantRuntime(tenantIdOrRecord) : tenantIdOrRecord;
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.execWithInput) {
    throw new Error(`Exec with input isn't available for tenant ${record.tenantId} on ${record.provider}.`);
  }
  if (!driver.canSleep) return driver.execWithInput(record, argv, input);
  await touchRuntimeActivity(record);
  const releaseActivity = await acquireRuntimeActivity(record, "exec");
  try {
    return await driver.execWithInput(record, argv, input);
  } finally {
    await releaseActivity();
  }
}

export async function destroyTenantRuntime(tenantId: string): Promise<void> {
  const record = await loadTenantRuntime(tenantId).catch(() => null);
  if (!record) return;
  // A provider without `destroy` (local, retired) has nothing to tear down here.
  const driver = runtimeDriverFor(record.provider);
  if (driver?.destroy) return driver.destroy(record);
}

export async function restartTenantRuntime(tenantId: string): Promise<RuntimeTransport> {
  const record = await loadTenantRuntime(tenantId);
  const driver = runtimeDriverFor(record.provider);
  if (driver?.restart) return driver.restart(record);
  if (driver?.restartRefusal) throw new Error(driver.restartRefusal);
  throw retiredProviderError(record);
}

export async function probeTenantRuntime(tenantId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { response } = await tenantRuntimeFetch(tenantId, "/health", {
      signal: AbortSignal.timeout(30_000),
    });
    if (response.ok) return { ok: true };
    const text = await response.text().catch(() => "");
    return { ok: false, error: `HTTP ${response.status}: ${text.slice(0, 500)}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Apply an idle-sweep scale decision without waiting for a full cold start. */
export async function setRuntimeScale(record: RuntimeRecord, instances: 0 | 1): Promise<void> {
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.setScale) throw new Error("Scheduled sleep is not supported for this agent computer.");
  await driver.setScale(record, instances);
}

/**
 * Pass as `maxAgeMs` from read-only display surfaces (Settings → Status, the
 * sleep poll) so one page load's parallel routes share one provider read.
 */
export const DISPLAY_STATUS_MAX_AGE_MS = DISPLAY_READ_MAX_AGE_MS;

/**
 * Did the provider refuse the call because its shared request budget is
 * spent? Nothing was done, and nothing is wrong with the runtime — routes
 * answer with the `provider-busy.ts` copy instead of the provider's text.
 */
export function isRuntimeProviderBusy(err: unknown): boolean {
  return anyRuntimeProviderBusy(err);
}

/**
 * Is this runtime supposed to be running right now — pinned always-on, or
 * inside its working hours? Such a runtime is kept up by the idle sweep, so
 * its state can be read from the runtime itself instead of the provider API.
 */
export function runtimeMeantToBeAwake(record: RuntimeRecord, now = new Date()): boolean {
  return shouldKeepRuntimeAwake(record.autoSleepEnabled, record.autoSleepSchedule ?? null, now);
}

/**
 * Does the runtime answer `/health`? Free against the provider's API budget,
 * but on a provider that sleeps the request itself wakes a sleeping one — so
 * only ask about a runtime `runtimeMeantToBeAwake` says should be up. A retired
 * provider reports false, and the caller falls back to `probeRuntimeStatus`.
 */
export async function runtimeAnswersHealth(record: RuntimeRecord, timeoutMs: number): Promise<boolean> {
  const driver = runtimeDriverFor(record.provider);
  if (!driver) return false;
  return driver.answersHealth(record, timeoutMs);
}

/**
 * Provider-agnostic live status probe for admin surfaces. Leave `maxAgeMs`
 * unset (always fresh) for anything that acts on the answer.
 */
export async function probeRuntimeStatus(
  record: RuntimeRecord,
  opts?: { maxAgeMs?: number },
): Promise<RuntimeStatus> {
  const driver = runtimeDriverFor(record.provider);
  if (driver) return driver.status(record, opts);
  return { status: record.status, region: null, instances: null, imageRef: null };
}

/**
 * Provider-agnostic runtime update: repoint the tenant's service at `imageRef`
 * and wait for the redeploy to come back healthy. Only a provider whose driver
 * redeploys supports it (`runtimeProviderCan(provider, "update")`).
 */
export async function redeployRuntimeToImage(
  record: RuntimeRecord,
  imageRef: string,
  opts?: { healthTimeoutMs?: number; maxHealthWaitMs?: number },
): Promise<void> {
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.redeployToImage) {
    throw new Error(
      `Image-based runtime update isn't available for tenant ${record.tenantId} (provider ${record.provider}).`,
    );
  }
  await driver.redeployToImage(record, imageRef, opts);
}

/** The redeploy wait ran out before the new container had a fair start. */
export { isRuntimeStillStartingError } from "@/lib/runtime/runtime-health-wait";

/**
 * Is the provider holding the runtime at one instance without ever starting
 * it? A wake asks for an instance the provider already "has", so only scaling
 * to zero first gets it going. False when the provider can't say, and for
 * providers without instances. Costs provider API calls: ask only about a
 * runtime that should be serving and doesn't answer.
 */
export async function probeRuntimeStartStuck(record: RuntimeRecord): Promise<boolean> {
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.startStuck) return false;
  return driver.startStuck(record);
}

/**
 * Has the provider started the container for a change requested at
 * `requestedAt`? Null when it can't tell (or for a provider that doesn't say).
 */
export async function probeRuntimeContainerStarted(
  record: RuntimeRecord,
  requestedAt: number,
): Promise<boolean | null> {
  const driver = runtimeDriverFor(record.provider);
  if (!driver?.containerStartedSince) return null;
  return driver.containerStartedSince(record, requestedAt);
}

/**
 * Does a process that started after `bootedAfter` answer `/health` right now?
 * One short look (no waiting for a boot), for confirming an update a previous
 * rollout tick left in progress.
 */
export async function probeRuntimeBootedSince(
  record: RuntimeRecord,
  bootedAfter: number,
): Promise<boolean> {
  const url = record.runtimeUrl?.replace(/\/+$/, "");
  if (!url || !record.runtimeAuthSecret) return false;
  return waitForRuntimeHealth(`${url}/health`, record.runtimeAuthSecret, 8_000, { bootedAfter }).then(
    () => true,
    () => false,
  );
}

/**
 * Check the provider can actually pull `imageRef` before anything is redeployed
 * to it. Provider-agnostic front door for the registry preflight; a provider
 * without a separately-stored pull credential to go stale passes.
 *
 * Fail-open by design — see the driver's `imagePullable`.
 */
export async function probeImagePullable(
  imageRef: string,
  provider: RuntimeProvider = defaultRuntimeProvider(),
): Promise<ImagePullCheck> {
  const driver = runtimeDriverFor(provider);
  if (!driver?.imagePullable) return { ok: true, detail: "not applicable" };
  return driver.imagePullable(imageRef);
}

export type TenantRuntimeSize = {
  provider: RuntimeProvider;
  /** Current compute plan id (live provider truth). */
  deploymentPlan: string;
  /** Current persistent-volume size in GB (null when unknown). */
  volumeGb: number | null;
};

/**
 * Read the tenant's current compute plan + volume size. Only a provider whose
 * driver has sizes has a resizable tier (`runtimeProviderCan(provider,
 * "resize")`), so callers should hide
 * the sizing UI for the others (we throw rather than guess).
 */
export async function getTenantRuntimeSize(
  tenantId: string,
  opts?: { maxAgeMs?: number },
): Promise<TenantRuntimeSize> {
  const record = await loadTenantRuntime(tenantId);
  const sizing = sizingFor(record);
  const size = await sizing.get(record, opts);
  return { provider: record.provider, ...size };
}

function sizingFor(record: RuntimeRecord): NonNullable<RuntimeDriver["size"]> {
  const sizing = runtimeDriverFor(record.provider)?.size;
  if (!sizing) {
    throw new Error(
      `Runtime sizing isn't available for tenant ${record.tenantId} (provider ${record.provider}).`,
    );
  }
  return sizing;
}

/**
 * Apply a compute-plan change and/or a volume expansion to the tenant runtime,
 * then persist the applied tier into `provider_metadata` so a later
 * re-provision recreates the same size and the next resize can short-circuit.
 *
 * Semantics (Agent OS Cloud's driver; another provider's may differ):
 * - A plan change on a RUNNING service is a Recreate rollout — brief downtime,
 *   volume re-attaches, data survives. On a sleeping service it's config-only.
 * - A volume change is online and EXPAND-ONLY; a target at or below the current
 *   size is a no-op (never an error), so retries are safe.
 */
export async function resizeTenantRuntime(
  tenantId: string,
  target: { deploymentPlan?: string; volumeGb?: number },
): Promise<TenantRuntimeSize> {
  const record = await loadTenantRuntime(tenantId);
  const sizing = sizingFor(record);
  // Volume first (online, riskless), then the plan (which may roll the pod) —
  // so a plan rollout that fails health can't strand an unapplied storage grow.
  const appliedVolumeGb =
    typeof target.volumeGb === "number"
      ? await sizing.setVolume(record, target.volumeGb)
      : null;
  const appliedPlan = target.deploymentPlan
    ? await sizing.setPlan(record, target.deploymentPlan)
    : null;

  const metadata = {
    ...(record.providerMetadata && typeof record.providerMetadata === "object"
      ? (record.providerMetadata as Record<string, unknown>)
      : {}),
    ...(appliedPlan ? { deploymentPlan: appliedPlan } : {}),
    ...(appliedVolumeGb ? { volumeSizeGb: appliedVolumeGb } : {}),
  };
  const admin = supabaseAdmin();
  const { error } = await admin
    .from("workspace_runtimes")
    .update({ provider_metadata: metadata, updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId);
  if (error) {
    // The provider change already applied; a failed stamp only costs the next
    // resize its idempotency short-circuit. Surface it — the caller's retry
    // re-applies as no-ops and re-attempts the stamp.
    throw new Error(`Runtime resized but recording the tier failed: ${error.message}`);
  }
  invalidateTenantRuntimeCache(tenantId);
  return getTenantRuntimeSize(tenantId);
}

/**
 * Move the agent computer to compute plan `plan` and return the plan applied.
 * Records nothing: a caller that changes the plan for its own reasons (the
 * Browser tool's bump) stores it with its own provenance.
 */
export async function setRuntimePlan(record: RuntimeRecord, plan: string): Promise<string> {
  return sizingFor(record).setPlan(record, plan);
}

/** Provider-agnostic network/egress inspection (read-only). */
export async function inspectRuntimeNetwork(record: RuntimeRecord): Promise<RuntimeNetwork> {
  const driver = runtimeDriverFor(record.provider);
  if (driver?.inspectNetwork) return driver.inspectNetwork(record);
  return { networkBlockAll: null, networkAllowList: null };
}

function runtimeUrl(transport: RuntimeTransport, path: string): string {
  const base = transport.url.replace(/\/+$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return new URL(`${base}${suffix}`).toString();
}

function withActivityRelease(
  response: Response,
  release: () => Promise<void>,
  record: RuntimeRecord,
): Response {
  // Refresh the idle clock WHILE and AFTER the stream runs, not just when it
  // started. tenantRuntimeFetch bumps last_active_at once, at request start; a
  // long agent turn (the common "send a message, watch it stream" case)
  // generates no foreground heartbeat interaction — the browser keep-alive
  // ([runtime-heartbeat.tsx]) only beats on real input, and a foreground turn is
  // invisible to both the idle-sweep's DB guard and the runtime's
  // /admin/active-runs probe (those count background runs only). So without an
  // in-stream bump a turn that outlasts the idle window (the driver's
  // `idleMinutes`) can be scaled to zero MID-STREAM, killing the turn. We bump on
  // every chunk read (keeping the clock fresh during the turn) and on terminal
  // drain/cancel/error (so the cron counts from chat-end, matching the
  // active-run guard's debounce). Throttled (BUMP_THROTTLE_MS, 60s) so a long
  // stream costs at most one write/minute and a short request that just bumped at
  // start is a cheap no-op, and error-swallowing so it can never break the stream.
  const touch = () => touchRuntimeActivity(record).catch(() => undefined);
  if (!response.body) {
    void release();
    void touch();
    return response;
  }
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          controller.close();
          await touch();
          await release();
          return;
        }
        // Throttled keep-alive so a turn that outlasts the idle window can't be
        // reclaimed while it is still streaming. void: never block the chunk.
        void touch();
        controller.enqueue(value);
      } catch (err) {
        await touch();
        await release();
        controller.error(err);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
      await touch();
      await release();
    },
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= FETCH_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (err) {
      lastError = err;
      if (!isTransientFetchError(err) || attempt === FETCH_MAX_ATTEMPTS) throw err;
      const delay = Math.min(8_000, 750 * 2 ** (attempt - 1));
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

function isTransientFetchError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const cause = (err as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === "string" ? cause.code : undefined;
  if (code && TRANSIENT_FETCH_CODES.has(code)) return true;
  const message = (err as { message?: unknown }).message;
  return typeof message === "string" && message.toLowerCase().includes("fetch failed");
}
