import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { afterEach, beforeEach, mock, test } from "node:test";
import { NextRequest } from "next/server";
import type { RuntimeRecord } from "./types";
import { defaultSleepSchedule } from "./sleep-schedule";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let role: string;
let failTable: string | null;
let wakeError: boolean;
let idleMinutes: number;
let wakes: string[];
let scales: Array<[string, number]>;
let duringProbe: () => void;
let boxBusy: boolean;
let providerProbes: number;
const schedule = defaultSleepSchedule("UTC");
const admin = {
  from(table: string) {
    let rows = tables[table] ?? [];
    let patch: Row | undefined;
    let single = false;
    const query = {
      select: () => query,
      update(value: Row) { patch = value; return query; },
      eq(key: string, value: unknown) { rows = rows.filter((r) => r[key] === value); return query; },
      neq(key: string, value: unknown) { rows = rows.filter((r) => r[key] !== value); return query; },
      lt(key: string, value: string) { rows = rows.filter((r) => typeof r[key] === "string" && r[key] < value); return query; },
      in(key: string, values: unknown[]) { rows = rows.filter((r) => values.includes(r[key])); return query; },
      or() { rows = rows.filter((r) => r.auto_sleep_enabled === false || r.auto_sleep_schedule != null); return query; },
      maybeSingle() { single = true; return query; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        if (table === failTable) return Promise.resolve({ data: null, error: new Error("DB unavailable") }).then(resolve, reject);
        if (patch) rows.forEach((row) => Object.assign(row, patch));
        return Promise.resolve({ data: single ? rows[0] ?? null : rows, count: rows.length, error: null }).then(resolve, reject);
      },
    };
    return query;
  },
};
stub("server-only", {});
stub("../../env", { serverEnv: () => ({ cronSecret: "sleep-schedule-test-secret" }) });
stub("../supabase/server", { supabaseAdmin: () => admin });
stub("../api/current-tenant", { currentTenant: async () => ({ ok: true, tenantId: "tenant", userId: "viewer", role }) });
stub("./client", {
  invalidateTenantRuntimeCache() {},
  ensureTenantRuntimeReady: async (id: string) => { wakes.push(id); if (wakeError) throw new Error("Wake failed"); return { woke: true }; },
  loadTenantRuntime: async (tenantId: string) => ({ tenantId, provider: "cloud", runtimeUrl: "http://test", runtimeAuthSecret: "test" }),
  probeRuntimeStatus: async () => {
    providerProbes += 1;
    return { status: "running", instances: tables.workspace_runtimes[0]?.sleeping ? 0 : 1 };
  },
  // A runtime at zero instances can't answer its own /health.
  runtimeAnswersHealth: async () => !tables.workspace_runtimes[0]?.sleeping,
  setRuntimeScale: async (record: { tenantId: string }, scale: number) => { scales.push([record.tenantId, scale]); },
});
// The cloud driver, as the active-run guard sees it. A fake, so the test runs
// in a build without the cloud provider's folder.
stub("./installed-drivers", {
  DEFAULT_RUNTIME_PROVIDER: "cloud",
  INSTALLED_RUNTIME_DRIVERS: [{
    provider: "cloud",
    canSleep: true,
    idleMinutes: () => idleMinutes,
    setScale: async (record: { tenantId: string }, scale: number) => { scales.push([record.tenantId, scale]); },
  }],
});
const guard = require("./active-run-guard") as typeof import("./active-run-guard");
const idle = require("./idle") as typeof import("./idle");
const route = require("../../app/api/runtime/auto-sleep/route") as typeof import("../../app/api/runtime/auto-sleep/route");
const cron = require("../../app/api/internal/cron/runtime-idle-sweep/route") as typeof import("../../app/api/internal/cron/runtime-idle-sweep/route");
const put = (body: unknown) => route.PUT(new NextRequest("http://localhost/api/runtime/auto-sleep", { method: "PUT", body: JSON.stringify(body) }));
const sweep = () => cron.GET(new NextRequest("http://localhost/api/internal/cron/runtime-idle-sweep", { headers: { authorization: "Bearer sleep-schedule-test-secret" } }));

beforeEach(() => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date("2026-10-26T10:00:00Z") });
  tables = {
    workspace_runtimes: [{ tenant_id: "tenant", runtime_provider: "cloud", status: "active", sleeping: false, auto_sleep_enabled: true, auto_sleep_schedule: null, last_active_at: "2026-10-25T00:00:00Z" }],
    background_agent_runs: [], task_tickets: [], agent_turns: [],
  };
  role = "owner"; failTable = null; wakeError = false; idleMinutes = 30; wakes = []; scales = []; duringProbe = () => {}; boxBusy = false; providerProbes = 0;
  mock.method(globalThis, "fetch", async () => { duringProbe(); return Response.json({ active: boxBusy ? 1 : 0 }); });
});
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

test("API persists the schedule, reads it back, and wakes inside the window", async () => {
  const response = await put({ autoSleepEnabled: true, schedule });
  assert.equal(response.status, 200);
  assert.deepEqual(wakes, ["tenant"]);
  assert.deepEqual((await (await route.GET()).json()).schedule, schedule);
  assert.deepEqual(tables.workspace_runtimes[0].auto_sleep_schedule, schedule);
});

test("sleep impact groups all persistent channels by agent without waking the computer", async () => {
  tables.agents = ["support", "reception", "archived"].map((slug) => ({
    tenant_id: "tenant", id: slug, slug, name: slug, status: slug === "archived" ? "archived" : "published", run_visibility: "public",
  }));
  tables.channel_connections = [
    { agent_slug: "support", platform: "lark", status: "active" },
    { agent_slug: "support", platform: "wechat", status: "pending" },
    { agent_slug: "support", platform: "discord", status: "error" },
    { agent_slug: "reception", platform: "voice", status: "active" },
    { agent_slug: "reception", platform: "lark", status: "disabled" },
    { agent_slug: "support", platform: "slack", status: "active" },
    { agent_slug: "support", platform: "line", status: "active" },
    { agent_slug: "support", platform: "teams", status: "active" },
    { agent_slug: "support", platform: "imessage", status: "active" },
    { agent_slug: "archived", platform: "lark", status: "active" },
    { agent_slug: "missing", platform: "lark", status: "active" },
  ].map((row) => ({ tenant_id: "tenant", ...row }));
  tables.channel_connections.push({ tenant_id: "other-tenant", agent_slug: "reception", platform: "wechat", status: "active" });
  const response = await route.GET();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual((await response.json()).channelImpact, {
    agents: [
      { slug: "reception", name: "reception", channels: [{ platform: "voice", status: "active" }] },
      { slug: "support", name: "support", channels: [
        { platform: "discord", status: "error" }, { platform: "lark", status: "active" }, { platform: "wechat", status: "pending" },
      ] },
    ], privateAgentCount: 0,
  });
  assert.deepEqual(wakes, []);
  assert.equal(providerProbes, 0);
});

test("private channels require ownership or editor access; computer admins receive only an affected count", async () => {
  tables.agents = ["mine", "editable", "runner-only", "private"].map((slug) => ({
    tenant_id: "tenant", id: slug, slug, name: slug, status: "published", run_visibility: "private", owner_user_id: slug === "mine" ? "viewer" : "someone-else",
  }));
  tables.channel_connections = tables.agents.flatMap((agent) => ["lark", "wechat"].map((platform) => ({ tenant_id: "tenant", agent_slug: agent.slug, platform, status: "active" })));
  tables.agent_members = [
    { tenant_id: "tenant", user_id: "viewer", agent_id: "editable", role: "editor" },
    { tenant_id: "tenant", user_id: "viewer", agent_id: "runner-only", role: "runner" },
    { tenant_id: "other", user_id: "viewer", agent_id: "private", role: "editor" },
    { tenant_id: "tenant", user_id: "another-user", agent_id: "private", role: "editor" },
  ];
  for (const callerRole of ["owner", "admin", "member"]) {
    role = callerRole;
    const { channelImpact } = await (await route.GET()).json();
    assert.deepEqual(channelImpact.agents.map((agent: { slug: string }) => agent.slug), ["editable", "mine"]);
    assert.equal(channelImpact.privateAgentCount, role === "member" ? 0 : 2);
    assert.doesNotMatch(JSON.stringify(channelImpact), /runner-only|someone-else/);
  }
});

test("an unavailable channel or permission lookup is never presented as no affected agents", async () => {
  tables.channel_connections = [{ tenant_id: "tenant", agent_slug: "support", platform: "lark", status: "active" }];
  for (const table of ["channel_connections", "agents", "agent_members"]) {
    failTable = table;
    const response = await route.GET();
    assert.equal(response.status, 500, table);
    assert.equal((await response.json()).channelImpact, undefined);
  }
});

test("saving outside the window never wakes or immediately interrupts work", async () => {
  mock.timers.setTime(new Date("2026-10-25T10:00:00Z").getTime());
  assert.equal((await put({ autoSleepEnabled: true, schedule })).status, 200);
  assert.deepEqual(wakes, []);
  assert.deepEqual(scales, []);
});

test("legacy requests clear the schedule and always-on still wakes", async () => {
  tables.workspace_runtimes[0].auto_sleep_schedule = schedule;
  await put({ autoSleepEnabled: false });
  assert.equal(tables.workspace_runtimes[0].auto_sleep_schedule, null);
  assert.deepEqual(wakes, ["tenant"]);
  await put({ autoSleepEnabled: true });
  assert.equal(tables.workspace_runtimes[0].auto_sleep_enabled, true);
});

test("members cannot save; invalid schedules and unsupported providers cannot write", async () => {
  role = "member";
  assert.equal((await put({ autoSleepEnabled: true, schedule })).status, 403);
  role = "admin";
  assert.equal((await put({ autoSleepEnabled: true, schedule: { ...schedule, days: [] } })).status, 400);
  tables.workspace_runtimes[0].runtime_provider = "retired";
  assert.equal((await put({ autoSleepEnabled: true, schedule })).status, 400);
  tables.workspace_runtimes[0].runtime_provider = "cloud";
  idleMinutes = 0;
  assert.equal((await put({ autoSleepEnabled: true, schedule })).status, 400);
  assert.equal(tables.workspace_runtimes[0].auto_sleep_schedule, null);
  assert.deepEqual(wakes, []);
});

test("failed wakes retain the saved setting; missing rows never report a save", async () => {
  wakeError = true;
  const body = await (await put({ autoSleepEnabled: true, schedule })).json();
  assert.equal(body.wakeError, "Wake failed");
  assert.deepEqual(body.schedule, schedule);
  tables.workspace_runtimes = [];
  assert.equal((await put({ autoSleepEnabled: true })).status, 404);
});

test("working hours exclude sleep candidates and wake a sleeping computer", async () => {
  Object.assign(tables.workspace_runtimes[0], { auto_sleep_schedule: schedule, sleeping: true });
  assert.deepEqual((await idle.findIdleSleepCandidates()).sleepCandidates, []);
  assert.deepEqual(await idle.findAlwaysOnRuntimes(), ["tenant"]);
  assert.equal(await idle.isWorkspaceAlwaysOn("tenant"), true);
  await sweep();
  assert.deepEqual(scales, [["tenant", 1]]);
});

test("a serving always-on computer is confirmed by its own /health, with no provider call", async () => {
  // The regression this guards: the keep-awake tick spent one call of the
  // provider's team-wide hourly API budget per always-on runtime every five
  // minutes, only to learn what the runtime could say for free.
  tables.workspace_runtimes[0].auto_sleep_enabled = false;
  await sweep();
  assert.equal(providerProbes, 0);
  assert.deepEqual(scales, []);
});

test("outside working hours the ordinary idle policy sleeps an idle computer", async () => {
  tables.workspace_runtimes[0].auto_sleep_schedule = schedule;
  mock.timers.setTime(new Date("2026-10-26T18:00:00Z").getTime());
  await sweep();
  assert.deepEqual(scales, [["tenant", 0]]);
});

test("runs, tasks, turns, recent activity, and on-box work each block sleep", async () => {
  for (const [table, row] of [
    ["background_agent_runs", { status: "running" }], ["background_agent_runs", { status: "queued" }],
    ["background_agent_runs", { status: "waiting_approval" }], ["task_tickets", { run_status: "running" }],
    ["agent_turns", { status: "working" }], ["agent_turns", { status: "delivered" }],
  ] as const) {
    tables[table] = [{ tenant_id: "tenant", ...row }];
    await sweep();
    assert.deepEqual(scales, [], table);
    tables[table] = [];
  }
  tables.workspace_runtimes[0].last_active_at = "2026-10-26T09:59:00Z";
  await sweep(); assert.deepEqual(scales, []);
  tables.workspace_runtimes[0].last_active_at = "2026-10-25T00:00:00Z";
  boxBusy = true;
  await sweep(); assert.deepEqual(scales, []);
});

test("rechecks a schedule that starts or changes during the provider probe", async () => {
  duringProbe = () => { tables.workspace_runtimes[0].auto_sleep_schedule = schedule; };
  await sweep();
  assert.deepEqual(scales, []);
});

test("database errors fail closed for keep-awake and active-work guards", async () => {
  failTable = "workspace_runtimes";
  assert.equal(await idle.isWorkspaceAlwaysOn("tenant"), true);
  failTable = "agent_turns";
  await assert.rejects(idle.hasActiveRuntimeWork("tenant"));
  await assert.rejects(idle.findIdleSleepCandidates());
  assert.deepEqual(scales, []);
});


test("a pending request timer rechecks working hours before sleeping", async () => {
  mock.timers.setTime(new Date("2026-10-26T08:50:00Z").getTime());
  tables.workspace_runtimes[0].auto_sleep_schedule = schedule;
  const record: RuntimeRecord = {
    tenantId: "tenant", provider: "cloud", providerRuntimeId: "timer-test",
    runtimeUrl: "http://test", runtimeAuthSecret: "test", providerMetadata: {},
    status: "active", autoSleepEnabled: true,
  };
  const release = await guard.acquireRuntimeActivity(record, "test");
  await release();
  mock.timers.tick(30 * 60_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(scales, []);

  mock.timers.setTime(new Date("2026-10-26T18:00:00Z").getTime());
  const afterHoursRelease = await guard.acquireRuntimeActivity(record, "test");
  await afterHoursRelease();
  mock.timers.tick(30 * 60_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(scales, [["tenant", 0]]);
});
