import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

// An embed visitor is an outside person holding a member account. This route
// went by `currentTenant()` alone, so a visitor read the account the team
// signed a shared agent in with, and who did it.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const VISITOR = "embed-visitor";
const SHARED = { id: "agent-shared", slug: "freee-fran", name: "freee Fran", owner_user_id: "team-member", run_visibility: "public" };
const OWN = { id: "agent-own", slug: "freee-fran-copy", name: "My copy", owner_user_id: VISITOR, run_visibility: "private" };

let isVisitor: boolean | Error;
const row = (agentId: string, by: string) => ({
  id: `row-${agentId}`,
  runtime_mcp_client_id: "freee",
  runtime_server_key: "freee",
  name: "freee",
  oauth_status: "active",
  oauth_error: null,
  tools_cache: null,
  agent_id: agentId,
  owner_user_id: null,
  connected_by_user_id: by,
  updated_at: "2026-12-01",
  oauth_data_enc: { v: 1 },
});
const tables: Record<string, unknown[]> = {
  agent_mcp_servers: [row(SHARED.id, "team-member"), row(OWN.id, VISITOR)],
  agents: [SHARED, OWN],
};

function table(name: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "or", "is", "limit", "order"]) chain[method] = () => chain;
  chain.then = (resolve: (value: unknown) => void) => resolve({ data: tables[name] ?? [], error: null });
  return chain;
}

stub("server-only", {});
stub("../../../../lib/supabase/server", { supabaseAdmin: () => ({ from: (name: string) => table(name) }) });
stub("../../../../lib/api/current-tenant", {
  currentTenant: async () => ({ ok: true, tenantId: "t1", userId: VISITOR, role: "member" }),
});
stub("../../../../lib/embed/visitor-server", {
  hasEmbedMapping: async () => {
    if (isVisitor instanceof Error) throw isVisitor;
    return isVisitor;
  },
});
stub("../../../../lib/agents/connection-scope", {
  resolveConnectionAgent: async (_tenant: string, slug: string) => [SHARED, OWN].find((agent) => agent.slug === slug) ?? null,
  callerCanViewAgentConnections: async () => true,
  canManageAgentConnection: (_role: string, agent: { owner_user_id: string }, userId: string) => agent.owner_user_id === userId,
});
stub("../../../../lib/mcp/connection-account", {
  connectedAccountLabel: (envelope: unknown) => (envelope ? "finance@example.com" : null),
});

const { GET } = require("./route") as typeof import("./route");
const { NextRequest } = require("next/server") as typeof import("next/server");
const get = (query: string) => GET(new NextRequest(`http://localhost/api/agents/mcp-connections${query}`));

beforeEach(() => {
  isVisitor = true;
});

test("a visitor does not get the list of who holds which connection", async () => {
  const res = await get("?view=holders");
  assert.equal(res.status, 403);
  assert.equal(JSON.stringify(await res.json()).includes("finance@example.com"), false);
  // Nor through an agent they could otherwise name.
  assert.equal((await get(`?agent=${OWN.slug}&view=holders`)).status, 403);
});

test("a visitor does not get the tenant-wide view", async () => {
  assert.equal((await get("")).status, 403);
});

test("to a visitor, a shared agent's connections do not exist", async () => {
  const res = await get(`?agent=${SHARED.slug}`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "agent not found" });
});

test("a visitor still sees the connections of their own copy", async () => {
  const res = await get(`?agent=${OWN.slug}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { connections: Array<{ clientId: string; status: string | null }> };
  assert.deepEqual(body.connections.map((c) => [c.clientId, c.status]), [["freee", "active"]]);
});

test("a member is answered as before", async () => {
  isVisitor = false;
  const holders = await get("?view=holders");
  assert.equal(holders.status, 200);
  assert.equal(JSON.stringify(await holders.json()).includes("finance@example.com"), true);
  assert.equal((await get(`?agent=${SHARED.slug}`)).status, 200);
});

test("when the visitor lookup fails, nothing is answered", async () => {
  isVisitor = new Error("embed: visitor lookup failed");
  const res = await get("?view=holders");
  assert.equal(res.status, 500);
  assert.equal(JSON.stringify(await res.json()).includes("finance@example.com"), false);
});
