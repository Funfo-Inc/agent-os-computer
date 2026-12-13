import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

// What the agent computer answers a save with: the status of EVERY namespace,
// including a member's website sign-in (username, site, masked password).
const RUNTIME_SAVE_REPLY = {
  ok: true,
  namespace: "llm",
  namespaces: {
    llm: { secrets: [{ namespace: "llm", key: "OPENAI_API_KEY", masked: "sk-p****abcd", length: 51, updatedAt: "t" }] },
    catalog: { secrets: [] },
    browser: {
      secrets: [
        {
          namespace: "browser",
          key: "BROWSER_META__BEN_1A2B__BANK",
          value: '{"username":"member@example.com","site":"bank.example.com"}',
          masked: "{\"us****m\"}",
          length: 60,
          updatedAt: "t",
        },
        {
          namespace: "browser",
          key: "BROWSER_PASSWORD__BEN_1A2B__BANK",
          masked: "Toky****26!x",
          length: 11,
          source: "browser-credential:member-user",
          updatedAt: "t",
        },
      ],
    },
    slack: { secrets: [{ namespace: "slack", key: "SLACK_BOT_TOKEN__BEN_1A2B", masked: "xoxb****wxyz", length: 40, updatedAt: "t" }] },
  },
  secrets: [{ namespace: "llm", key: "OPENAI_API_KEY", masked: "sk-p****abcd", length: 51, updatedAt: "t" }],
  agents: ["ben-1a2b"],
};

let role: "owner" | "admin" | "member";
let puts: unknown[];

stub("server-only", {});
stub("../../../../../../lib/api/tenant-route-guard", {
  requireTenantRuntime: async (_tenantId: string, required: string) =>
    required === "admin" && role === "member"
      ? { ok: false, response: Response.json({ error: "forbidden" }, { status: 403 }) }
      : { ok: true, role, userId: "admin-user", isEmbedViewer: false },
  jsonError: (message: string, status: number) => Response.json({ error: message }, { status }),
  NO_STORE_HEADERS: { "Cache-Control": "no-store" },
});
stub("../../../../../../lib/runtime/client", {
  RuntimeHttpError: class RuntimeHttpError extends Error {},
  tenantRuntimeApi: async (_tenantId: string, _path: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "PUT") puts.push(JSON.parse(init.body ?? "{}"));
    return RUNTIME_SAVE_REPLY;
  },
});
stub("../../../../../../lib/supabase/server", {
  supabaseAdmin: () => {
    throw new Error("no agent-scoped key in these tests");
  },
});
stub("../../../../../../lib/agents/connection-scope", { canManageAgentConnection: () => true });

const route = require("./route") as typeof import("./route");

function put(body: unknown): Request {
  return new Request("http://localhost/api/admin/tenants/t1/runtime-secrets", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}
const params = { params: Promise.resolve({ tenantId: "t1" }) };

beforeEach(() => {
  role = "admin";
  puts = [];
});

test("saving a shared key answers ok without anyone's website sign-ins", async () => {
  const res = await route.PUT(put({ namespace: "llm", patch: { OPENAI_API_KEY: "sk-proj-new" } }), params);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes("member@example.com"), "a sign-in username leaked into the save reply");
  assert.ok(!text.includes("bank.example.com"), "a sign-in site leaked into the save reply");
  assert.ok(!text.includes("Toky"), "a password hint leaked into the save reply");
  assert.ok(!text.includes("xoxb"), "a channel token hint leaked into the save reply");
  const body = JSON.parse(text);
  assert.equal(body.ok, true);
  assert.deepEqual(Object.keys(body.namespaces).sort(), ["catalog", "llm"]);
  assert.equal(body.namespaces.llm.secrets[0].key, "OPENAI_API_KEY");
  assert.deepEqual(puts, [{ namespace: "llm", patch: { OPENAI_API_KEY: "sk-proj-new" } }]);
});

test("a member cannot save", async () => {
  role = "member";
  const res = await route.PUT(put({ namespace: "llm", patch: { OPENAI_API_KEY: "x" } }), params);
  assert.equal(res.status, 403);
  assert.deepEqual(puts, []);
});
