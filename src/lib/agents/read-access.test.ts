import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = { id: guard, filename: guard, loaded: true, exports: {}, children: [], paths: [] } as unknown as NodeModule;

test("private configuration requires ownership, an explicit grant, or blueprint sharing", async () => {
  const { canReadAgentConfig } = await import("./read-access");
  const agent = { id: "a", owner_user_id: "alice", run_visibility: "private", cloneable: false };
  for (const role of ["owner", "admin", "member"] as const) {
    assert.equal(canReadAgentConfig(agent, "bob", new Set(), role), false);
    assert.equal(canReadAgentConfig(agent, "alice", new Set(), role), true);
    assert.equal(canReadAgentConfig(agent, "bob", new Set(["a"]), role), true);
    assert.equal(canReadAgentConfig({ ...agent, cloneable: true }, "bob", new Set(), role), true);
  }
  assert.equal(canReadAgentConfig({ ...agent, run_visibility: "admins" }, "bob", new Set(), "member"), false);
  assert.equal(canReadAgentConfig({ ...agent, run_visibility: "admins" }, "bob", new Set(), "admin"), true);
});

test("private agent management metadata cannot carry arbitrary config fields", async () => {
  const { redactPrivateAgentConfig } = await import("./read-access");
  assert.deepEqual(redactPrivateAgentConfig({ id: "a", owner_user_id: "alice", model: "model", name: "Assistant", instructions: "private", profile_html: "private", mcp_client_ids: ["private-account"], futureSecret: "secret" }), {
    id: "a", name: "Assistant", model: "model", owner_user_id: "alice", instructions: "",
  });
});
