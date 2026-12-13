import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let role: string;
let databaseError: boolean;
/** The app deployed before the auto_update_window migration was applied. */
let windowColumnMissing: boolean;
let instances: number;
let duringProbe: () => void;
let duringDeploy: () => void;
let deployments: string[];
let failDeploy: boolean;
let busy: boolean;
let liveImageRef: string | undefined;
let stillStarting: boolean;
let bootedFresh: boolean;
let containerStarted: boolean | null;
const oldRef = "ghcr.io/example/computer:1.0.0";
const newRef = "ghcr.io/example/computer:1.1.0";
const admin = {
  from(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let patch: Row | undefined;
    let single = false;
    let columns = "";
    const query = {
      select: (selected?: string) => { columns = selected ?? ""; return query; },
      update(value: Row) { patch = value; return query; },
      eq(key: string, value: unknown) { filters.push((r) => r[key] === value); return query; },
      is(key: string, value: unknown) { filters.push((r) => r[key] === value); return query; },
      in(key: string, values: unknown[]) { filters.push((r) => values.includes(r[key])); return query; },
      order: () => query,
      limit: () => query,
      maybeSingle() { single = true; return query; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        if (databaseError) return Promise.resolve({ data: null, error: { message: "DB unavailable" } }).then(resolve, reject);
        if (windowColumnMissing && (columns.includes("auto_update_window") || (patch && "auto_update_window" in patch))) {
          const error = { code: "42703", message: "column workspace_runtimes.auto_update_window does not exist" };
          return Promise.resolve({ data: null, error }).then(resolve, reject);
        }
        const rows = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
        if (patch) rows.forEach((row) => Object.assign(row, patch));
        // Database reads are snapshots, not references to the mutable rows.
        const data = rows.map((row) => ({ ...row }));
        return Promise.resolve({ data: single ? data[0] ?? null : data, error: null }).then(resolve, reject);
      },
    };
    return query;
  },
};
stub("server-only", {});
// A cloud driver that can update its computers. A fake, so the test runs in a
// build without the cloud provider's folder.
stub("./installed-drivers", {
  DEFAULT_RUNTIME_PROVIDER: "cloud",
  INSTALLED_RUNTIME_DRIVERS: [{ provider: "cloud", canSleep: true, redeployToImage: async () => {} }],
});
stub("../supabase/server", { supabaseAdmin: () => admin });
stub("../api/current-tenant", { resolveAuthedUser: async () => role ? { user: { id: "user" } } : null });
stub("../api/tenant-route-guard", {
  NO_STORE_HEADERS: { "Cache-Control": "no-store" },
  jsonError: (error: string, status: number) => Response.json({ error }, { status }),
  requireTenantRuntime: async (tenantId: string, requiredRole: string) => {
    if (!role) return { ok: false, response: new Response(null, { status: 401 }) };
    if (tenantId !== "tenant" || (requiredRole === "admin" && role === "member")) {
      return { ok: false, response: new Response(null, { status: 403 }) };
    }
    return { ok: true };
  },
});
const { RuntimeStillStartingError, isRuntimeStillStartingError } =
  require("./runtime-health-wait") as typeof import("./runtime-health-wait");
stub("./client", {
  invalidateTenantRuntimeCache() {},
  isRuntimeStillStartingError,
  probeRuntimeBootedSince: async () => bootedFresh,
  probeRuntimeContainerStarted: async () => containerStarted,
  probeImagePullable: async () => ({ ok: true }),
  loadTenantRuntime: async (tenantId: string) => ({ tenantId, runtimeUrl: "https://test.invalid", runtimeAuthSecret: "test" }),
  probeRuntimeStatus: async () => { duringProbe(); return { status: "running", instances, imageRef: liveImageRef }; },
  redeployRuntimeToImage: async (_record: unknown, ref: string) => {
    deployments.push(ref);
    duringDeploy();
    if (failDeploy && ref === newRef) throw new Error("Health check failed");
    if (stillStarting && ref === newRef) {
      liveImageRef = newRef;
      throw new RuntimeStillStartingError("The agent computer had still not started after 460s");
    }
  },
  isRuntimeProviderBusy: () => false,
});
stub("./idle", {
  hasActiveRuntimeWork: async () => busy,
  probeRuntimeBusy: async () => ({ block: busy }),
  countActiveRuntimeWork: async () => ({ runs: 0, tasks: 0 }),
  probeRuntimeActiveRuns: async () => ({ active: 0 }),
});
const route = require("../../app/api/admin/tenants/[tenantId]/runtime/auto-update/route") as typeof import("../../app/api/admin/tenants/[tenantId]/runtime/auto-update/route");
const manual = require("../../app/api/admin/tenants/[tenantId]/runtime/update/route") as typeof import("../../app/api/admin/tenants/[tenantId]/runtime/update/route");
const versionRoute = require("../../app/api/admin/tenants/[tenantId]/runtime/version/route") as typeof import("../../app/api/admin/tenants/[tenantId]/runtime/version/route");
const releasesRoute = require("../../app/api/releases/route") as typeof import("../../app/api/releases/route");
const { inFlightVerdict, runImageRollout } = require("./image-rollout") as typeof import("./image-rollout");
const context = (tenantId = "tenant") => ({ params: Promise.resolve({ tenantId }) });
const get = () => route.GET(new Request("https://test.invalid"), context());
const put = (body: unknown, tenantId = "tenant") => route.PUT(new Request("https://test.invalid", { method: "PUT", body: JSON.stringify(body) }), context(tenantId));
const row = () => tables.workspace_runtimes[0];

beforeEach(() => {
  tables = {
    workspace_runtimes: [{ tenant_id: "tenant", runtime_provider: "cloud", status: "active", image_pinned: false,
      runtime_image_ref: oldRef, runtime_update_status: "success", runtime_update_started_at: null,
      runtime_update_finished_at: null, runtime_update_error: null, sleeping: false }],
    runtime_images: [{ id: "image", channel: "stable", is_latest: true, version: "1.1.0", image_ref: newRef,
      rollout_stage: "fleet", created_at: "2026-10-01T00:00:00Z" }],
  };
  role = "owner"; databaseError = false; windowColumnMissing = false; instances = 1; deployments = []; failDeploy = false; busy = false;
  duringProbe = () => {}; duringDeploy = () => {};
  liveImageRef = oldRef;
  stillStarting = false; bootedFresh = false; containerStarted = null;
});

test("default on, pin, and re-enable persist without starting an update or erasing failure details", async () => {
  assert.equal((await (await get()).json()).autoUpdateEnabled, true);
  Object.assign(row(), { runtime_update_status: "failed", runtime_update_error: "Rollback details" });
  const response = await put({ autoUpdateEnabled: false });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal((await (await get()).json()).autoUpdateEnabled, false);
  role = "admin";
  assert.equal((await put({ autoUpdateEnabled: true })).status, 200);
  assert.equal(row().image_pinned, false);
  assert.equal(row().runtime_update_error, "Rollback details");
  assert.equal(row().runtime_update_status, "failed");
  assert.deepEqual(deployments, []);
});

test("members can read but not change; unauthenticated and cross-tenant requests cannot write", async () => {
  role = "member";
  assert.equal((await get()).status, 200);
  assert.equal((await put({ autoUpdateEnabled: false })).status, 403);
  role = "owner";
  assert.equal((await put({ autoUpdateEnabled: false }, "other")).status, 403);
  role = "";
  assert.equal((await put({ autoUpdateEnabled: false })).status, 401);
  assert.equal(row().image_pinned, false);
});

test("malformed input, missing rows, legacy providers, and failed writes cannot report a save", async () => {
  for (const body of [null, {}, [], { autoUpdateEnabled: "false" }, { autoUpdateEnabled: false, tenantId: "other" }]) {
    assert.equal((await put(body)).status, 400);
  }
  assert.equal((await route.PUT(new Request("https://test.invalid", { method: "PUT", body: "{" }), context())).status, 400);
  databaseError = true;
  assert.equal((await put({ autoUpdateEnabled: false })).status, 500);
  databaseError = false;
  row().runtime_provider = "retired";
  assert.equal((await (await get()).json()).supported, false);
  assert.equal((await put({ autoUpdateEnabled: false })).status, 409);
  assert.equal(row().image_pinned, false);
  tables.workspace_runtimes = [];
  assert.equal((await get()).status, 409);
  assert.equal((await put({ autoUpdateEnabled: false })).status, 409);
});

test("pins exclude awake and sleeping computers; re-enabling rejoins the rollout", async () => {
  for (instances of [0, 1]) {
    Object.assign(row(), { image_pinned: true, runtime_image_ref: oldRef });
    const before = deployments.length;
    await runImageRollout();
    assert.equal(deployments.length, before);
    await put({ autoUpdateEnabled: true });
    const result = await runImageRollout();
    assert.equal(deployments.length, before + 1);
    assert.equal(instances ? result.updated : result.staged, 1);
  }
});

test("a pin saved after the fleet scan wins before both live updates and sleeping staging", async () => {
  for (instances of [0, 1]) {
    row().image_pinned = false;
    duringProbe = () => { row().image_pinned = true; };
    assert.equal((await runImageRollout()).skippedChanged, 1);
    assert.deepEqual(deployments, []);
    assert.equal(row().runtime_update_status, "success");
  }
});

test("a competing update claim or completed deployment invalidates the scan snapshot", async () => {
  duringProbe = () => { Object.assign(row(), { runtime_update_status: "running", runtime_update_started_at: new Date().toISOString() }); };
  assert.equal((await runImageRollout()).skippedChanged, 1);
  Object.assign(row(), { runtime_update_status: "success", runtime_update_started_at: null });
  duringProbe = () => { row().runtime_image_ref = newRef; };
  assert.equal((await runImageRollout()).skippedChanged, 1);
  assert.deepEqual(deployments, []);
});

test("an update already claimed can finish and keeps a pin saved while it was running", async () => {
  duringDeploy = () => { row().image_pinned = true; };
  assert.equal((await runImageRollout()).updated, 1);
  assert.equal(row().image_pinned, true);
  assert.equal(row().runtime_image_ref, newRef);
});

test("a manual update succeeds while pinned and keeps automatic updates off", async () => {
  row().image_pinned = true;
  const response = await manual.POST(new Request("https://test.invalid", { method: "POST", body: "{}" }), context());
  assert.equal(response.status, 200);
  assert.deepEqual(deployments, [newRef]);
  assert.equal(row().image_pinned, true);
  assert.equal(row().runtime_image_ref, newRef);
});

test("failed live updates still roll back and pin; failed staging releases its claim", async () => {
  failDeploy = true;
  assert.equal((await runImageRollout()).rolledBack, 1);
  assert.equal(row().image_pinned, true);
  assert.match(String(row().runtime_update_error), /rolled back/);
  assert.equal((await (await get()).json()).updateStatus, "failed");
  await put({ autoUpdateEnabled: true });
  instances = 0;
  await runImageRollout();
  assert.equal(row().runtime_update_status, "failed");
  assert.equal(row().image_pinned, false);
  assert.match(String(row().runtime_update_error), /Health check failed/);
});

test("re-enabling does not bypass busy work or a halted release", async () => {
  busy = true;
  assert.equal((await runImageRollout()).skippedBusy, 1);
  busy = false;
  tables.runtime_images[0].rollout_stage = "halted";
  await put({ autoUpdateEnabled: true });
  assert.equal((await runImageRollout()).stage, "halted");
  assert.deepEqual(deployments, []);
});

test("version notes follow the live installed image and registered update target", async () => {
  row().runtime_image_ref = "image:0.193.0";
  liveImageRef = "example/image:0.194.0-123abcd";
  tables.runtime_images[0].image_ref = "ghcr.io/example/image:0.196.0-7360178";
  const response = await versionRoute.GET(new Request("https://test.invalid"), context());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.releaseNotes.mode, "update");
  assert.deepEqual(body.releaseNotes.entries.map((entry: { version: string }) => entry.version), ["0.196.0", "0.195.0"]);
  assert.equal(body.updateAvailable, true);
  assert.deepEqual(deployments, []);
});

test("a newer test image has no update and keeps its installed notes, even with a stale stamp", async () => {
  row().runtime_image_ref = "image:0.287.0";
  liveImageRef = "example/image:0.293.0-a01b331";
  tables.runtime_images[0].image_ref = "ghcr.io/example/image:0.288.0-5ebece5";
  const response = await versionRoute.GET(new Request("https://test.invalid"), context());
  const body = await response.json();
  assert.equal(body.updateAvailable, false);
  assert.equal(body.current.image_ref, liveImageRef);
  assert.equal(body.releaseNotes.mode, "installed");
  assert.deepEqual(body.releaseNotes.entries.map((entry: { version: string }) => entry.version), ["0.293.0"]);
  assert.deepEqual(deployments, []);
});

test("a stale dialog cannot downgrade a newer image, even when forced or retrying a failure", async () => {
  liveImageRef = "example/computer:1.2.0-123abcd";
  Object.assign(row(), { runtime_update_status: "failed", runtime_update_error: "Previous attempt failed" });
  const before = { ...row() };
  for (const force of [false, true]) {
    const response = await manual.POST(new Request("https://test.invalid", { method: "POST", body: JSON.stringify({ force }) }), context());
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /newer version/);
    assert.deepEqual(row(), before);
    assert.deepEqual(deployments, []);
  }
});

test("version and manual update fall back to the newer saved version if the provider is unavailable", async () => {
  row().runtime_image_ref = "example/computer:1.2.0-123abcd";
  duringProbe = () => { throw new Error("Provider unavailable"); };
  const version = await versionRoute.GET(new Request("https://test.invalid"), context());
  assert.equal((await version.json()).updateAvailable, false);
  const response = await manual.POST(new Request("https://test.invalid", { method: "POST", body: "{}" }), context());
  assert.equal(response.status, 409);
  assert.deepEqual(deployments, []);
});

test("automatic updates skip newer awake and sleeping computers, using live truth or the saved fallback", async () => {
  const ahead = "example/computer:1.2.0-123abcd";
  for (instances of [0, 1]) {
    for (const providerHasImage of [true, false]) {
      row().runtime_image_ref = providerHasImage ? oldRef : ahead;
      liveImageRef = providerHasImage ? ahead : undefined;
      const before = { ...row() };
      const result = await runImageRollout();
      assert.equal(result.skippedNewer, 1);
      assert.equal(result.updated + result.staged, 0);
      assert.deepEqual(row(), before);
      assert.deepEqual(deployments, []);
    }
  }
});

test("a stale newer deployment stamp does not block an upgrade from an older live image", async () => {
  row().runtime_image_ref = "example/computer:1.2.0-123abcd";
  assert.equal((await runImageRollout()).updated, 1);
  assert.deepEqual(deployments, [newRef]);
});

test("product release history requires sign-in but no provisioned computer; it never probes or wakes one", async () => {
  role = "";
  assert.equal((await releasesRoute.GET()).status, 401);
  role = "member";
  tables.workspace_runtimes = [];
  tables.runtime_images[0].image_ref = "image:0.195.0";
  duringProbe = () => { throw new Error("Product history must not probe a computer"); };
  const response = await releasesRoute.GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const body = await response.json();
  assert.ok(body.releases.some((entry: { kind: string }) => entry.kind === "app"));
  assert.ok(!body.releases.some((entry: { version?: string }) => entry.version === "0.196.0"));
  assert.deepEqual(deployments, []);
  databaseError = true;
  assert.equal((await releasesRoute.GET()).status, 503);
});

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

test("a slow container start is left in progress, never rolled back, and confirmed once the new version answers", async () => {
  stillStarting = true;
  const first = await runImageRollout();
  assert.equal(first.pending, 1);
  assert.equal(first.failed + first.rolledBack, 0);
  assert.deepEqual(deployments, [newRef], "no rollback deploy");
  assert.equal(row().runtime_update_status, "running");
  assert.equal(row().image_pinned, false);
  assert.equal(tables.runtime_images[0].rollout_stage, "fleet", "the wave is not halted");

  // Next tick: the provider runs the new container now, and it answers.
  stillStarting = false;
  bootedFresh = true;
  const second = await runImageRollout();
  assert.equal(second.updated, 1);
  assert.deepEqual(deployments, [newRef], "confirmed without another deploy");
  assert.equal(row().runtime_image_ref, newRef);
  assert.equal(row().runtime_update_status, "success");
});

test("an update left in progress is not judged while its claim is fresh", async () => {
  Object.assign(row(), { runtime_update_status: "running", runtime_update_started_at: minutesAgo(5) });
  liveImageRef = newRef;
  containerStarted = true;
  const result = await runImageRollout();
  assert.equal(result.pending, 1);
  assert.deepEqual(deployments, []);
  assert.equal(row().runtime_update_status, "running");
});

test("an update still not started after the cap is rolled back and pinned", async () => {
  Object.assign(row(), { runtime_update_status: "running", runtime_update_started_at: minutesAgo(31) });
  liveImageRef = newRef;
  containerStarted = false;
  const result = await runImageRollout();
  assert.equal(result.failed, 1);
  assert.equal(result.rolledBack, 1);
  assert.deepEqual(deployments, [oldRef]);
  assert.equal(row().image_pinned, true);
  assert.match(String(row().runtime_update_error), /still not started after 31 minutes\); rolled back to /);
});

test("overlapping ticks: only the one that re-claims an update left in progress rolls it back", async () => {
  Object.assign(row(), { runtime_update_status: "running", runtime_update_started_at: minutesAgo(31) });
  liveImageRef = newRef;
  containerStarted = false;
  // Another tick re-claims the row between this tick's scan and its rollback.
  duringProbe = () => { row().runtime_update_started_at = new Date().toISOString(); };
  const result = await runImageRollout();
  assert.equal(result.skippedChanged, 1);
  assert.equal(result.rolledBack, 0);
  assert.deepEqual(deployments, []);
  assert.equal(row().image_pinned, false);
});

test("an update whose container started but never came online is rolled back once the claim is stale", async () => {
  Object.assign(row(), { runtime_update_status: "running", runtime_update_started_at: minutesAgo(16) });
  liveImageRef = newRef;
  containerStarted = true;
  const result = await runImageRollout();
  assert.equal(result.rolledBack, 1);
  assert.match(String(row().runtime_update_error), /started but did not come online in 16 minutes/);
});

test("an update left in progress on a computer that fell asleep is staged for its next wake", async () => {
  Object.assign(row(), { runtime_update_status: "running", runtime_update_started_at: minutesAgo(12) });
  liveImageRef = newRef;
  instances = 0;
  const result = await runImageRollout();
  assert.equal(result.updated, 1);
  assert.equal(row().runtime_image_ref, newRef);
  assert.deepEqual(deployments, []);
});

test("inFlightVerdict: confirm on a fresh answer, wait while early or still starting, fail after", () => {
  const v = (serving: boolean, bootedFresh: boolean, containerStarted: boolean | null, minutes: number) =>
    inFlightVerdict({ serving, bootedFresh, containerStarted, claimAgeMs: minutes * 60_000 });
  assert.equal(v(false, false, null, 1), "deployed");
  assert.equal(v(true, true, null, 1), "deployed");
  assert.equal(v(true, false, true, 14), "wait", "a fresh claim may still be in its own wait");
  assert.equal(v(true, false, false, 29), "wait");
  assert.equal(v(true, false, null, 29), "wait", "can't tell: wait, up to the cap");
  assert.equal(v(true, false, true, 16), "fail");
  assert.equal(v(true, false, false, 30), "fail");
  assert.equal(v(true, false, null, 30), "fail");
});

// Update hours ---------------------------------------------------------------

const hhmm = (date: Date) => date.toISOString().slice(11, 16);
/** A UTC window that does (or doesn't) contain this moment. */
function hoursAround(inside: boolean) {
  const now = Date.now();
  const start = new Date(now + (inside ? -60 : 120) * 60_000);
  const end = new Date(now + (inside ? 60 : 240) * 60_000);
  return { timeZone: "UTC", startTime: hhmm(start), endTime: hhmm(end) };
}
const tokyoNight = { timeZone: "Asia/Tokyo", startTime: "00:00", endTime: "05:00" };

test("update hours default to any time and save, clear, and keep the pin untouched", async () => {
  let body = await (await get()).json();
  assert.equal(body.updateWindowSupported, true);
  assert.equal(body.updateWindow, null);
  const saved = await put({ updateWindow: tokyoNight });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).updateWindow, tokyoNight);
  assert.deepEqual(row().auto_update_window, tokyoNight);
  assert.equal(row().image_pinned, false);
  body = await (await get()).json();
  assert.deepEqual(body.updateWindow, tokyoNight);
  // Switching automatic updates off and on keeps the hours.
  await put({ autoUpdateEnabled: false });
  await put({ autoUpdateEnabled: true });
  assert.deepEqual(row().auto_update_window, tokyoNight);
  assert.equal((await put({ updateWindow: null })).status, 200);
  assert.equal(row().auto_update_window, null);
  assert.deepEqual(deployments, []);
});

test("update hours: members can't change them, and a short or malformed window is refused", async () => {
  role = "member";
  assert.equal((await put({ updateWindow: tokyoNight })).status, 403);
  role = "owner";
  const short = await put({ updateWindow: { ...tokyoNight, endTime: "00:30" } });
  assert.equal(short.status, 400);
  assert.equal((await short.json()).error, "Choose a window of at least one hour.");
  for (const updateWindow of [{ ...tokyoNight, timeZone: "Mars/Olympus" }, { startTime: "00:00" }, "00:00-05:00"]) {
    assert.equal((await put({ updateWindow })).status, 400);
  }
  assert.equal(row().auto_update_window, undefined);
});

test("before the migration, the switch still works and the hours are unavailable", async () => {
  windowColumnMissing = true;
  const body = await (await get()).json();
  assert.equal(body.updateWindowSupported, false);
  assert.equal(body.autoUpdateEnabled, true);
  assert.equal((await put({ autoUpdateEnabled: false })).status, 200);
  assert.equal(row().image_pinned, true);
  const refused = await put({ updateWindow: tokyoNight });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /not available yet/);
  // ...and the rollout treats every computer as "any time".
  await put({ autoUpdateEnabled: true });
  assert.equal((await runImageRollout()).updated, 1);
});

test("an awake computer restarts only inside its update hours; a sleeping one is staged at any hour", async () => {
  row().auto_update_window = hoursAround(false);
  let result = await runImageRollout();
  assert.equal(result.skippedWindow, 1);
  assert.equal(result.updated, 0);
  assert.deepEqual(deployments, []);
  assert.equal(row().runtime_update_status, "success", "no claim taken outside the hours");

  instances = 0;
  result = await runImageRollout();
  assert.equal(result.staged, 1);
  assert.equal(result.skippedWindow, 0);
  assert.deepEqual(deployments, [newRef]);
});

test("inside its update hours an awake computer updates as before", async () => {
  row().auto_update_window = hoursAround(true);
  const result = await runImageRollout();
  assert.equal(result.updated, 1);
  assert.equal(result.skippedWindow, 0);
  assert.deepEqual(deployments, [newRef]);
});

test("an unreadable window never restarts an awake computer", async () => {
  row().auto_update_window = { startTime: "00:00" };
  assert.equal((await runImageRollout()).skippedWindow, 1);
  assert.deepEqual(deployments, []);
});

// Canary cohort ----------------------------------------------------------------

function canarySetup() {
  tables.runtime_images[0].rollout_stage = "canary";
  tables.runtime_images[0].created_at = new Date(Date.now() - 5 * 3_600_000).toISOString();
  tables.tenants = [
    { id: "tenant", fleet_canary: true },
    { id: "pinned", fleet_canary: true },
    { id: "rest", fleet_canary: false },
  ];
  tables.workspace_runtimes.push(
    { ...row(), tenant_id: "pinned", image_pinned: true },
    { ...row(), tenant_id: "rest" },
  );
}

test("a pinned canary is left out of the cohort, so the wave still promotes", async () => {
  canarySetup();
  const result = await runImageRollout();
  assert.equal(result.updated, 1, "only the unpinned canary updates in the canary wave");
  assert.equal(result.promoted, true);
  assert.equal(tables.runtime_images[0].rollout_stage, "fleet");
  const pinned = tables.workspace_runtimes.find((r) => r.tenant_id === "pinned")!;
  assert.equal(pinned.runtime_image_ref, oldRef, "the pin is still respected");
});

test("with every canary pinned, the release goes straight to the fleet", async () => {
  canarySetup();
  row().image_pinned = true;
  const result = await runImageRollout();
  assert.equal(result.stage, "fleet");
  assert.equal(result.promoted, true);
  assert.equal(tables.workspace_runtimes.find((r) => r.tenant_id === "rest")!.runtime_image_ref, newRef);
});
