import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { ActiveRunRow } from "./background-runs-reconcile";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
let response: Record<string, unknown> = {};
let httpStatus = 200;
const patches: Record<string, unknown>[] = [];
const reconciled: string[] = [];
stub("../runtime/client", { tenantRuntimeFetch: async (tenant: string, path: string) => {
  assert.equal(tenant, "tenant");
  assert.equal(path, "/admin/background-runs/runtime-run");
  return { response: Response.json({ run: response }, { status: httpStatus }) };
} });
stub("../supabase/server", { supabaseAdmin: () => ({ from: () => ({ update: (patch: Record<string, unknown>) => {
  patches.push(patch);
  const query = {
    eq: () => query, in: () => query, select: () => Promise.resolve({ data: [] }),
    then: (fn: (value: unknown) => unknown) => Promise.resolve({ data: [] }).then(fn),
  };
  return query;
} }) }) });
stub("../discussion/run-registry", { reconcileDiscussionRunById: async (_admin: unknown, id: string) => { reconciled.push(id); } });
stub("../tasks/background-run-reconcile", { reconcileTaskTicketRunById: async () => undefined });
stub("../inbox/run-interrupted", { isRuntimeCrashError: () => false, notifyRunInterrupted: async () => undefined });

const row: ActiveRunRow = { id: "run", tenant_id: "tenant", session_id: "session", runtime_run_id: "runtime-run", status: "running", created_at: new Date().toISOString(), updated_at: new Date().toISOString() };

test("polls refresh progress even when run status stays the same, without a database mirror", async () => {
  const { reconcileActiveRunsAgainstRuntime } = await import("./background-runs-reconcile");
  for (const progress of ["Reading files", "Preparing the summary"]) {
    response = { status: "running", progress };
    const active = await reconcileActiveRunsAgainstRuntime([row]);
    assert.equal(active[0]?.progress, progress);
    assert.equal(active[0]?.status, "running");
  }
  assert.deepEqual(patches, []);
});

test("legacy and invalid progress keep the pending row; unavailable runs remain retryable", async () => {
  const { reconcileActiveRunsAgainstRuntime } = await import("./background-runs-reconcile");
  for (const progress of [undefined, { reasoning: "never show this" }, " "]) {
    response = { status: "running", progress };
    assert.equal((await reconcileActiveRunsAgainstRuntime([row]))[0]?.progress, null);
  }
  httpStatus = 503;
  try { assert.deepEqual(await reconcileActiveRunsAgainstRuntime([row]), [row]); }
  finally { httpStatus = 200; }
});

test("approval transitions retain progress but terminal runs remove the pending reply", async () => {
  const { reconcileActiveRunsAgainstRuntime } = await import("./background-runs-reconcile");
  response = { status: "waiting_approval", progress: "Checking files" };
  const active = await reconcileActiveRunsAgainstRuntime([row]);
  assert.equal(active[0]?.status, "waiting_approval");
  assert.equal(active[0]?.progress, "Checking files");
  response = { status: "succeeded", progress: "Stale notice" };
  assert.deepEqual(await reconcileActiveRunsAgainstRuntime([row]), []);
  assert.deepEqual(reconciled, ["run"]);
  assert.ok(patches.every((patch) => !("progress" in patch)));
});
