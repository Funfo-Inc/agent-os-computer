import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeModule;

let grant = false;
let runVisibility = "private";
const db = { from(table: string) {
  const query = {
    select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: table === "agents" ? { id: "agent", owner_user_id: "alice", run_visibility: runVisibility } : grant ? { user_id: "bob" } : null, error: null }),
  };
  return query;
} };
const server = require.resolve("../supabase/server");
require.cache[server] = { id: server, filename: server, loaded: true, exports: { supabaseAdmin: () => db }, children: [], paths: [] } as unknown as NodeModule;

test("every role needs agent access and can read only its own file area", async () => {
  const { resolveWorkspaceAccess, canReadFilePath, filterOwnListing } = await import("./workspace-file-access");
  for (const role of ["owner", "admin", "member"] as const) {
    const args = { tenantId: "tenant", agentSlug: "private", userId: "bob", userEmail: "bob@example.com", role };
    grant = false; runVisibility = "private";
    assert.equal((await resolveWorkspaceAccess(args)).ok, false);
    grant = true;
    const allowed = await resolveWorkspaceAccess(args);
    assert.equal(allowed.ok, true);
    if (!allowed.ok) continue;
    assert.equal(canReadFilePath("users/alice/workspace/private.txt", allowed.segments), false);
    assert.equal(canReadFilePath("users/bob/workspace/own.txt", allowed.segments), true);
    assert.equal(canReadFilePath("reference/shared.txt", allowed.segments), true);
    assert.deepEqual(filterOwnListing<{ name: string; children?: { name: string }[] }>([{ name: "users", children: [{ name: "alice" }, { name: "bob" }] }], "filter-root", allowed.segments), [{ name: "users", children: [{ name: "bob" }] }]);
    grant = false; runVisibility = "public";
    assert.equal((await resolveWorkspaceAccess(args)).ok, true);
  }
});

test("two addresses that differ only in punctuation share one personal folder", async () => {
  const { sharesPersonalFolder } = await import("./workspace-file-paths");
  assert.equal(sharesPersonalFolder("a+b@x.com", "a_b@x.com"), true);
  assert.equal(sharesPersonalFolder("first.last+work@corp.com", "first.last_work@corp.com"), true);
  assert.equal(sharesPersonalFolder("a@b-c.com", "a@b_c.com"), false, "a hyphen is kept");
  assert.equal(sharesPersonalFolder("alice@x.com", "bob@x.com"), false);
  // The same person, written differently, is not a clash.
  assert.equal(sharesPersonalFolder("Alice@x.com", "alice@x.com"), false);
  assert.equal(sharesPersonalFolder(" alice@x.com ", "alice@x.com"), false);
  assert.equal(sharesPersonalFolder("", "alice@x.com"), false);
});
