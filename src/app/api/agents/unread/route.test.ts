import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { THREAD_SUMMARY_BATCH } from "@/lib/chat/thread-summary";

test("the unread count and list use the same visible IDs, viewer stamps and reconciled runs above a single batch", async () => {
  const require = createRequire(import.meta.url);
  function stub(path: string, exports: unknown) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
  }
  const total = 2 * THREAD_SUMMARY_BATCH + 2;
  const ids = Array.from({ length: total }, (_, i) => `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  const queried: string[] = [];
  const viewer = createClient("https://fixture.invalid", "fixture", { global: { fetch: async input => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/chat_sessions");
    const p = url.searchParams;
    assert.equal(p.get("tenant_id"), "eq.computer");
    assert.equal(p.get("agents.tenant_id"), "eq.computer");
    assert.equal(p.get("chat_session_shares.user_id"), "eq.me");
    assert.equal(p.get("or"), "(user_id.eq.me,chat_session_shares.not.is.null)");
    assert.equal(p.get("chat_session_read_state.user_id"), "eq.me");
    assert.equal(p.get("chat_session_read_state.tenant_id"), "eq.computer");
    assert.equal(p.get("channel_platform"), "is.null");
    assert.equal(p.get("limit"), "500");
    return Response.json(ids.map((id, i) => ({ id, channel_platform: null, agents: { slug: "cody" },
      last_reply_at: "2026-12-05", chat_session_read_state: i === 0 ? [{ last_read_at: "2026-12-06" }] : [] })));
  } } });
  const runs = createClient("https://fixture.invalid", "fixture", { global: { fetch: async input => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/background_agent_runs");
    assert.equal(url.searchParams.get("tenant_id"), "eq.computer");
    const batch = url.searchParams.get("session_id")!.slice(4, -1).split(",");
    assert.ok(batch.length <= THREAD_SUMMARY_BATCH);
    queried.push(...batch);
    return Response.json(batch.includes(ids[1]) ? [{ id: "run", session_id: ids[1], status: "waiting_approval" }] : []);
  } } });
  stub("../../../../lib/api/current-tenant", { currentTenant: async () => ({ ok: true, tenantId: "computer", userId: "me" }) });
  stub("../../../../lib/supabase/server", { supabaseRequestViewer: async () => viewer, supabaseAdmin: () => runs });
  stub("../../../../lib/api/background-runs-reconcile", {
    ACTIVE_RUN_STATUSES: ["queued", "running", "waiting_approval"],
    reconcileActiveRunsAgainstRuntime: async (rows: unknown[]) => rows,
  });
  const { GET } = await import("./route");
  const response = await GET(new Request("http://localhost/api/agents/unread"));
  assert.equal(response.status, 200);
  assert.deepEqual(queried, ids.slice(1));
  assert.deepEqual(await response.json(), { agents: { cody: total - 2 }, threads: { cody: ids.slice(2) } });
});
