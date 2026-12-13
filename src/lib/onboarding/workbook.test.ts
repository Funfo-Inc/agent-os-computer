import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { serializeMemberOnboarding } from "./status";
import { initial } from "./__fixtures__/database";
import { createWorkbookFixture as fixture } from "./__fixtures__/workbook-service";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = {
  id: guard,
  filename: guard,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;
const REQUEST = "3eaabf40-1ed7-4739-ab20-176186230909";

test("lost enqueue response resumes the identical isolated run, preserves a dismissed tour, and publishes once", async () => {
  const f = await fixture();
  const queued = await f.service.generate(f.db.row(), REQUEST);
  assert.equal(queued.generation_state, "queued");
  assert.equal(f.scheduled.length, 1);
  f.loseEnqueue();
  assert.equal(
    (await f.service.reconcile(f.db.row())).generation_state,
    "queued",
  );
  const runId = f.db.row().generation_run_id!;
  assert.equal(f.runs.size, 1);
  f.db.tables.member_onboardings[0]!.step = "dismissed";
  assert.equal(
    (await f.service.reconcile(f.db.row())).generation_state,
    "running",
  );
  f.runs.get(runId)!.status = "succeeded";
  f.failPut();
  assert.equal(
    (await f.service.reconcile(f.db.row())).generation_state,
    "running",
  );
  const ready = await f.service.reconcile(f.db.row());
  assert.equal(ready.generation_state, "ready");
  assert.equal(ready.step, "dismissed");
  assert.equal(ready.generation_object_id, runId);
  assert.equal(f.db.tables.feed_messages.length, 1);
  assert.equal(f.db.tables.drive_objects.length, 1);
  assert.equal(f.db.tables.drive_objects[0]!.visibility, "user");
  assert.equal(f.db.tables.drive_objects[0]!.owner_agent_id, null);
  assert.equal(f.db.tables.drive_objects[0]!.parent_id, null);
  assert.equal(
    f.db.tables.chat_sessions[0]!.channel_resource_id,
    `member-onboarding:${ready.id}:${runId}`,
  );
  assert.equal(
    f.calls.filter((call) => call.path === "/admin/background-runs").length,
    1,
  );
  const before = f.calls.length;
  await f.service.generate(ready, REQUEST);
  await f.service.reconcile(ready);
  assert.equal(f.calls.length, before);
  assert.equal(
    f.puts,
    2,
    "one interrupted save plus one retry; no later duplicate upload",
  );
});

test("revoked membership and shared Office identities stop publication", async () => {
  for (const revoke of ["membership", "grant", "cloneable"] as const) {
    const f = await fixture();
    await f.service.generate(f.db.row(), REQUEST);
    await f.service.reconcile(f.db.row());
    f.runs.get(f.db.row().generation_run_id!)!.status = "succeeded";
    if (revoke === "membership") f.db.tables.tenant_members.length = 0;
    if (revoke === "grant")
      f.db.tables.agent_members.push({
        tenant_id: "tenant",
        agent_id: "office-id",
        user_id: "other",
      });
    if (revoke === "cloneable") f.db.tables.agents[0]!.cloneable = true;
    const result = await f.service.reconcile(f.db.row());
    assert.equal(result.generation_state, "error");
    assert.equal(f.puts, 0);
    assert.equal(f.db.tables.feed_messages.length, 0);
    assert.equal(result.generation_error, "workbook_generation_failed");
  }
});

test("concurrent requests reserve one run and lease losers do not enqueue", async () => {
  const f = await fixture();
  await Promise.all([
    f.service.generate(f.db.row(), REQUEST),
    f.service.generate(f.db.row(), "21c0c84a-f7f8-47c1-aa5f-563ca8f2a5a3"),
  ]);
  assert.equal(f.scheduled.length, 1);
  await Promise.all([
    f.service.reconcile(f.db.row()),
    f.service.reconcile(f.db.row()),
  ]);
  assert.equal(f.runs.size, 1);
});

test("serialized status excludes private snapshots and lease tokens and sanitizes stored errors", () => {
  const status = serializeMemberOnboarding({
    ...initial(),
    error_code: "provider SQL details",
    generation_state: "error",
    generation_error: "private R2 details",
    lease_token: "secret",
    generation_snapshot: { secret: true },
  });
  assert.equal("lease_token" in status, false);
  assert.equal("lease_until" in status, false);
  assert.equal("generation_snapshot" in status, false);
  assert.equal(status.error_code, "onboarding_setup_failed");
  assert.equal(status.generation?.error, "workbook_generation_failed");
  assert.ok(!JSON.stringify(status).includes("private R2"));
});
