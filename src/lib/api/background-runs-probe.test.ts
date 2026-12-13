import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
let reply: () => Response = () => Response.json({});
stub("../runtime/client", { tenantRuntimeFetch: async () => ({ response: reply() }) });
stub("../supabase/server", { supabaseAdmin: () => ({}) });
stub("../discussion/run-registry", { reconcileDiscussionRunById: async () => undefined });
stub("../tasks/background-run-reconcile", { reconcileTaskTicketRunById: async () => undefined });
stub("../inbox/run-interrupted", { isRuntimeCrashError: () => false, notifyRunInterrupted: async () => undefined });

const asleep = (body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status: 503, headers: { "X-Runtime-Asleep": "1" } });

test("the probe tells a lost run from an agent computer it couldn't ask", async () => {
  const { probeRuntimeRun } = await import("./background-runs-reconcile");
  const probe = () => probeRuntimeRun({ tenantId: "tenant", runtimeRunId: "run" });

  reply = () => Response.json({ ok: true, run: { status: "failed", lastError: "boom", progress: null } });
  assert.deepEqual(await probe(), { kind: "run", status: "failed", lastError: "boom", progress: null });

  reply = () =>
    Response.json({ ok: true, run: { status: "succeeded", lastError: null, finishedAt: "2026-10-26T04:03:52.000Z" } });
  assert.deepEqual(
    await probe(),
    { kind: "run", status: "succeeded", lastError: null, progress: null, finishedAt: "2026-10-26T04:03:52.000Z" },
    "the agent computer's finish time travels with the answer",
  );

  reply = () => Response.json({ ok: true, run: { status: "succeeded", lastError: null, finishedAt: "later" } });
  assert.deepEqual(await probe(), { kind: "run", status: "succeeded", lastError: null, progress: null });

  reply = () => Response.json({ error: "run not found" }, { status: 404 });
  assert.deepEqual(await probe(), { kind: "missing" }, "the runtime's own answer for an unknown run");

  reply = () => new Response("Not Found", { status: 404 });
  assert.deepEqual(await probe(), { kind: "unreachable" }, "a 404 from anything in front of it proves nothing");

  reply = () => asleep({ error: "agent computer asleep", asleep: true });
  assert.deepEqual(await probe(), { kind: "asleep" });

  reply = () => asleep({ error: "runtime status unavailable", asleep: true, providerUnavailable: true });
  assert.deepEqual(await probe(), { kind: "unreachable" }, "an unreadable instance count is not zero");

  reply = () => Response.json({ error: "upstream" }, { status: 502 });
  assert.deepEqual(await probe(), { kind: "unreachable" });

  assert.deepEqual(await probeRuntimeRun({ tenantId: "tenant", runtimeRunId: null }), { kind: "unreachable" });
});
