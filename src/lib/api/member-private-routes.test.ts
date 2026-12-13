import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});
const ROLES = ["owner", "admin", "member"] as const;
let role: (typeof ROLES)[number] = "admin";
const rows = [
  { id: "personal", tenant_id: "tenant", slug: "personal", owner_user_id: "alice", run_visibility: "private", cloneable: false },
  { id: "shared", tenant_id: "tenant", slug: "shared", owner_user_id: "alice", run_visibility: "public", cloneable: false },
  { id: "granted", tenant_id: "tenant", slug: "granted", owner_user_id: "alice", run_visibility: "private", cloneable: false },
];
const db = {
  auth: { admin: { getUserById: async () => ({ data: { user: { user_metadata: { name: "Alice" } } } }) } },
  from(table: string) {
    let matches: Record<string, unknown>[] = table === "agents" ? rows : table === "tenant_members"
      ? [{ tenant_id: "tenant", user_id: "bob", role }]
      : [{ tenant_id: "tenant", agent_id: "granted", user_id: "bob", role: "runner" }];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { matches = matches.filter((row) => row[key] === value); return query; },
      in: (key: string, values: unknown[]) => { matches = matches.filter((row) => values.includes(row[key])); return query; },
      or: (filter: string) => query.eq("slug", filter.split(".").slice(2).join(".")),
      maybeSingle: async () => ({ data: matches[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: matches, error: null }).then(resolve),
    };
    return query;
  },
};
stub("../supabase/server", { supabaseAdmin: () => db });
stub("./current-tenant", { currentTenant: async () => ({ ok: true, tenantId: "tenant", userId: "bob", role }) });
stub("./runtime-route-auth", { isRuntimeRequestAuthorized: async () => true });
stub("../runtime/client", {
  tenantRuntimeApi: () => { throw new Error("private runtime settings must not be fetched"); },
  // No public URL: a route that got past its access check answers 409 here.
  loadTenantRuntime: async () => ({ runtimeUrl: null, runtimeAuthSecret: null }),
  RuntimeHttpError: class RuntimeHttpError extends Error {},
});
const request = () => new NextRequest("https://example.com/api/agents/personal");

test("private agent config history, skills and channel settings deny owners/admins before runtime reads", async () => {
  const channels = await import("../../app/api/agents/[agentId]/channels/route");
  const slack = await import("../../app/api/agents/[agentId]/channels/slack-config/route");
  const lark = await import("../../app/api/agents/[agentId]/channels/lark/group-access/route");
  const voice = await import("../../app/api/agents/[agentId]/voice/settings/route");
  const versions = await import("../../app/api/agents/[agentId]/versions/route");
  const skills = await import("../../app/api/agents/[agentId]/skills/route");
  for (role of ROLES) {
    for (const route of [channels, slack, lark, voice]) {
      assert.equal((await route.GET(request(), { params: Promise.resolve({ agentId: "personal" }) })).status, 403);
    }
    for (const route of [versions, skills]) {
      assert.equal((await route.GET(request(), { params: Promise.resolve({ agentId: "personal" }) })).status, 404);
    }
  }
});

test("a shared agent's channel settings stay readable by every member", async () => {
  const { canReadAgentChannelsBySlug } = await import("./agent-edit-guard");
  for (role of ROLES) {
    const input = { tenantId: "tenant", userId: "bob", callerRole: role };
    assert.equal(await canReadAgentChannelsBySlug({ ...input, agentSlug: "shared" }), true);
    // A runner grant lets bob chat with "granted", not read its channel setup.
    assert.equal(await canReadAgentChannelsBySlug({ ...input, agentSlug: "granted" }), false);
  }
});

test("a browser voice call needs run access to the agent, not just membership", async () => {
  const token = await import("../../app/api/agents/[agentId]/voice/token/route");
  const call = (agentId: string) => token.POST(request(), { params: Promise.resolve({ agentId }) });
  for (role of ROLES) {
    // The token would voice alice's private agent with its tools; no role opens it.
    assert.equal((await call("personal")).status, 403);
    // Shared with everyone, or a runner grant: past the gate, on to the runtime.
    assert.equal((await call("shared")).status, 409);
    assert.equal((await call("granted")).status, 409);
  }
});

test("a private agent's voice and realtime model are no more writable than readable", async () => {
  const settings = await import("../../app/api/agents/[agentId]/voice/settings/route");
  const save = (agentId: string, body: unknown) => settings.PUT(
    new NextRequest(`https://example.com/api/agents/${agentId}/voice/settings`, {
      method: "PUT", body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ agentId }) },
  );
  for (role of ROLES) {
    for (const body of [{ voice: null }, { model: null }]) {
      assert.equal((await save("personal", body)).status, 403);
      // A runner grant chats with the agent; it doesn't configure its channels.
      assert.equal((await save("granted", body)).status, 403);
      // Shared with everyone: past the gate, on to the runtime (502 off the stub).
      assert.equal((await save("shared", body)).status, 502);
    }
  }
});

test("the acting scope never opens another member's private agent, whatever the role", async () => {
  const scope = await import("../../app/api/runtime/agents/acting-scope/route");
  for (role of ROLES) {
    const response = await scope.POST(new NextRequest("https://example.com/api/runtime/agents/acting-scope", {
      method: "POST", body: JSON.stringify({ tenantId: "tenant", actingUserId: "bob" }),
    }));
    const body = await response.json();
    assert.deepEqual(body.readableSlugs, ["shared", "granted"]);
    if (role === "member") {
      assert.equal(body.all, false);
      assert.deepEqual(body.editableSlugs, []);
      assert.deepEqual(body.agents.map((agent: { slug: string }) => agent.slug), ["shared", "granted"]);
    } else {
      // Owners/admins get ownership metadata for the private agent too: the
      // runtime lists it as name, owner and model (its model is theirs to
      // change) and refuses to run it. No grant list rides along.
      assert.deepEqual(body.agents.map((agent: { slug: string }) => agent.slug), ["personal", "shared", "granted"]);
      const personal = body.agents.find((agent: { slug: string }) => agent.slug === "personal");
      assert.deepEqual(
        { owned: personal.owned, granted: personal.granted, runVisibility: personal.runVisibility },
        { owned: false, granted: false, runVisibility: "private" },
      );
      assert.equal(personal.grantedMembers, undefined);
      // Owners/admins keep `all: true` — the agent computer's admin-only
      // reports key off it — with the private agents spelled out as exceptions.
      assert.equal(body.all, true);
      assert.deepEqual(body.editableSlugs, ["shared"]);
      assert.deepEqual(body.uneditableSlugs, ["personal", "granted"]);
      assert.deepEqual(body.unreadableSlugs, ["personal"]);
    }
  }
});
