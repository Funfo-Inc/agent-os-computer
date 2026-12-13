import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

test("thread summaries authenticate first and restrict the metadata read to the viewer, computer, agent and requested IDs", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  let status = 401;
  let reads = 0;
  const identities: (string | null)[] = [];
  const db = createClient("https://example.invalid", "fixture", { global: { fetch: async (input) => {
    reads++;
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/chat_sessions");
    const p = url.searchParams;
    assert.equal(p.get("tenant_id"), "eq.computer");
    assert.equal(p.get("agents.tenant_id"), "eq.computer");
    assert.equal(p.get("agents.slug"), "eq.cody");
    assert.equal(p.get("channel_platform"), "is.null");
    assert.equal(p.get("user_id"), "not.is.null");
    assert.equal(p.get("chat_session_shares.user_id"), "eq.viewer");
    assert.equal(p.get("or"), "(user_id.eq.viewer,chat_session_shares.not.is.null)");
    assert.equal(p.get("id"), `in.(${id})`);
    assert.equal(p.get("select"), "id,title,last_message_at,created_at,agents!inner(),chat_session_shares()");
    return Response.json([{ id, title: "Older shared chat", created_at: "2026-01-01", last_message_at: null }]);
  } } });
  stub("../../../../../lib/api/current-tenant", { currentTenant: async () => status === 200
    ? { ok: true, userId: "viewer", tenantId: "computer" } : { ok: false, status, error: "denied" } });
  stub("../../../../../lib/supabase/server", {
    supabaseRequestViewer: async (req: Request) => { identities.push(req.headers.get("authorization")); return db; },
  });
  const { GET } = await import("./route");
  const request = (ids = id, headers?: HeadersInit) => GET(new Request(
    `http://localhost/api/chat/sessions/summaries?agent=cody&ids=${encodeURIComponent(ids)}`, { headers },
  ));
  for (status of [401, 403, 404]) assert.equal((await request()).status, status);
  status = 200;
  for (const ids of ["", "invalid", Array(65).fill(id).join(",")]) assert.equal((await request(ids)).status, 400);
  assert.equal(reads, 0);
  const response = await request();
  assert.deepEqual(identities, [null]);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { threads: [{ id, title: "Older shared chat", activityAt: "2026-01-01" }] });
  await request(id, { authorization: "Bearer test-fixture" });
  assert.deepEqual(identities, [null, "Bearer test-fixture"]);
  assert.equal(reads, 2);
});
