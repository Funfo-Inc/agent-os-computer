import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

let calls: string[];
function agents() {
  const chain: Record<string, unknown> = {};
  chain.update = (patch: unknown) => (calls.push(`update ${JSON.stringify(patch)}`), chain);
  chain.eq = (column: string, value: string) => (calls.push(`eq ${column}=${value}`), chain);
  chain.or = (filter: string) => (calls.push(`or ${filter}`), chain);
  chain.then = (resolve: (value: unknown) => void) => resolve({ error: null });
  return chain;
}

stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => ({ from: () => agents() }) });

const { stampAgentOwnership } = require("./ownership") as typeof import("./ownership");

test("a stamp that must not take an agent from someone else only matches an agent with no owner or the same one", async () => {
  calls = [];
  await stampAgentOwnership("t1", "lark-abc", { ownerUserId: "user-1", unlessOwnedByAnother: true });
  assert.deepEqual(calls, [
    'update {"owner_user_id":"user-1"}',
    "eq tenant_id=t1",
    "eq slug=lark-abc",
    "or owner_user_id.is.null,owner_user_id.eq.user-1",
  ]);
});

test("an ordinary stamp is unconditional, as before", async () => {
  calls = [];
  await stampAgentOwnership("t1", "lark-abc", { ownerUserId: "user-1" });
  assert.deepEqual(calls, ['update {"owner_user_id":"user-1"}', "eq tenant_id=t1", "eq slug=lark-abc"]);
});
