import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
function mock(path: string, exports: object) {
  const id = require.resolve(path);
  require.cache[id] = {
    id,
    filename: id,
    loaded: true,
    exports,
    children: [],
    paths: [],
  } as unknown as NodeModule;
}
mock("server-only", {});
let role: "member" | "owner" | "admin" = "member";
let granted = false;
let asleep = false;
let executions = 0;
let storageReads = 0;
let userId = "bob";
let lastScript = "";
mock("./current-tenant", {
  currentTenant: async () => ({
    ok: true,
    tenantId: "tenant",
    userId,
    userEmail: `${userId}@example.com`,
    role,
  }),
});
const db = {
  from(table: string) {
    const query = {
      select: () => query,
      eq: () => query,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          resolve({
            data:
              table === "agents"
                ? [
                    {
                      id: "agent-id",
                      slug: "private-agent",
                      owner_user_id: "alice",
                      run_visibility: "private",
                      status: "active",
                    },
                  ]
                : granted
                  ? [{ agent_id: "agent-id" }]
                  : [],
            error: null,
          }),
        ),
    };
    return query;
  },
};
mock("../supabase/server", { supabaseAdmin: () => db });
class RuntimeAsleepError extends Error {}
mock("../runtime/client", {
  RuntimeAsleepError,
  isRuntimeAsleepResponse: () => asleep,
  tenantRuntimeFetch: async () => ({
    response: new Response("{}", { status: 200 }),
  }),
  runtimeExec: async (_tenant: string, script: string) => {
    executions++;
    lastScript = script;
    return {
      stdout:
        'AGENT_FILES_JSON:{"entries":[],"total":0,"nextOffset":null,"partial":false,"checkedAt":"2026-10-26T00:00:00Z"}',
    };
  },
});
mock("./workspace-storage", {
  loadAgentStorage: async () => {
    storageReads++;
    return { agents: [], checkedAt: "2026-10-26T00:00:00Z", partial: false };
  },
});

test("file endpoints retain the privacy gate, including cache hits, owner filters, and admin requests", async () => {
  const { GET: browse } = await import("../../app/api/workspace/browse/route");
  const { GET: storage } = await import(
    "../../app/api/workspace/storage/route"
  );
  const request = (query = "") =>
    new NextRequest(`http://localhost/api/workspace/browse?${query}`);
  assert.equal((await storage()).status, 403);
  assert.equal(storageReads, 0);
  for (const callerRole of ["owner", "admin", "member"] as const) {
    role = callerRole;
    assert.equal((await browse(request("agent=private-agent"))).status, 404);
  }
  assert.equal(executions, 0);
  granted = true;
  const opened = await Promise.all([
    browse(request("agent=private-agent")),
    browse(request("agent=private-agent")),
  ]);
  assert.deepEqual(
    opened.map((r) => r.status),
    [200, 200],
  );
  assert.equal(executions, 1, "concurrent authorized reads share the scan");
  const encoded = lastScript.match(/node - '([^']+)'/)![1]!;
  const scope = JSON.parse(Buffer.from(encoded, "base64").toString());
  assert.deepEqual(scope.segments, ["bob_example.com", "bob"]);
  assert.equal(
    (
      await browse(
        request("agent=private-agent&owner=alice&path=users/alice/workspace"),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await browse(
        request("agent=private-agent&path=reference/../users/alice/workspace"),
      )
    ).status,
    400,
  );
  granted = false;
  role = "owner";
  assert.equal(
    (await browse(request("agent=private-agent"))).status,
    404,
    "revocation denies cached paths even for an admin",
  );
  assert.equal(executions, 1);
  assert.equal((await storage()).status, 200);
  assert.equal(storageReads, 1);
  userId = "alice";
  role = "member";
  asleep = true;
  assert.equal((await browse(request("agent=private-agent"))).status, 503);
  assert.equal(executions, 1, "a sleeping computer is not scanned");
});
