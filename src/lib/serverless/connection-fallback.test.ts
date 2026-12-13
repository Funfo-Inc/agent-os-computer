import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";

// A request that names nobody (a chat-channel turn, a visitor, another
// product's conversation) must never get the agent computer owner's own
// connection, and a request that names someone gets only theirs
// (docs/security/connection-fallback.md). Run against each provider that
// keeps connections from before they belonged to agents, and against the MCP
// mint, with a stand-in for the database.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
const members = new Set<string>();

/** Enough of the Supabase query builder for these lookups: eq / is / in filters, one row, delete. */
const db = {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let deleting = false;
    const matching = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const run = () => {
      const hit = matching();
      if (deleting) tables[table] = (tables[table] ?? []).filter((row) => !hit.includes(row));
      return { data: hit, error: null };
    };
    const query = {
      select: () => query,
      delete: () => { deleting = true; return query; },
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return query; },
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  },
};
stub("server-only", {});
// Every setting reads as present, so a connect gets as far as deciding whose it is.
const configured = () => new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : "test-value") });
stub("../../env", { serverEnv: configured, publicEnv: configured });
process.env.FREEE_REST_CLIENT_ID ??= "test-value";
process.env.FREEE_REST_CLIENT_SECRET ??= "test-value";
// A throwaway key for this process only: GitHub seals its pending state before it asks whose it is.
process.env.FUNFO_SECRET_ENCRYPTION_KEY ??= "connection-fallback-test-key";
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../agents/ownership", {
  isCurrentMember: async (_tenant: string, userId: string) => members.has(userId),
  workspaceOwnerUserId: async () => "computer-owner",
});

type Scope = { agentId?: string | null; ownerUserId?: string | null };
type Provider = {
  provider: string;
  mint: (tenantId: string, scope: Scope) => Promise<{ ok: boolean; status?: number }>;
  disconnect: (tenantId: string, scope: Scope) => Promise<unknown>;
  start: (input: { tenantId: string; ownerUserId: string | null }) => Promise<unknown>;
};
const providers: Provider[] = [];
let mintMcp: typeof import("./mcp-oauth").mintMcpAccessToken;

before(async () => {
  const gws = await import("./gws-oauth");
  const freee = await import("./freee-oauth");
  const gbp = await import("./gbp-oauth");
  const github = await import("./github-oauth");
  const googleAds = await import("./google-ads-oauth");
  mintMcp = (await import("./mcp-oauth")).mintMcpAccessToken;
  providers.push(
    { provider: "gws", mint: gws.mintGwsAccessToken, disconnect: gws.disconnectGws, start: gws.startGwsConnect },
    { provider: "freee", mint: freee.mintFreeeAccessToken, disconnect: freee.disconnectFreee, start: freee.startFreeeConnect },
    { provider: "gbp", mint: gbp.mintGbpAccessToken, disconnect: gbp.disconnectGbp, start: gbp.startGbpConnect },
    { provider: "github", mint: github.mintGithubAccessToken, disconnect: github.disconnectGithub, start: github.startGithubConnect },
    {
      provider: "google-ads",
      mint: googleAds.mintGoogleAdsAccessToken,
      disconnect: googleAds.disconnectGoogleAds,
      start: googleAds.startGoogleAdsConnect,
    },
  );
});

const TENANT = "t-1";
/** A connection from before connections belonged to agents: the computer owner's own. */
const ownersRow = (provider: string): Row => ({
  id: `row-${provider}`,
  tenant_id: TENANT,
  provider,
  owner_user_id: "computer-owner",
  agent_id: null,
  // Active with no refresh token stored: a mint that FINDS it answers 409
  // without reaching the provider, one that finds nothing answers 404.
  status: "active",
  oauth_data_enc: null,
});

beforeEach(() => {
  members.clear();
  members.add("computer-owner");
  members.add("member-1");
});

test("a request that names nobody gets no one's account, on every provider", async () => {
  for (const p of providers) {
    tables = { tenant_llm_oauth_creds: [ownersRow(p.provider)] };
    for (const scope of [{}, { ownerUserId: null }, { agentId: "agent-1" }, { agentId: "agent-1", ownerUserId: null }]) {
      const minted = await p.mint(TENANT, scope);
      assert.equal(minted.ok, false, p.provider);
      assert.equal(minted.status, 404, `${p.provider} ${JSON.stringify(scope)} must not reach the computer owner's connection`);
    }
  }
});

test("the person named gets their own connection, and nobody else's", async () => {
  for (const p of providers) {
    tables = { tenant_llm_oauth_creds: [ownersRow(p.provider)] };
    assert.equal((await p.mint(TENANT, { agentId: "agent-1", ownerUserId: "computer-owner" })).status, 409, `${p.provider}: found`);
    assert.equal((await p.mint(TENANT, { agentId: "agent-1", ownerUserId: "member-1" })).status, 404, `${p.provider}: someone else's`);
    members.delete("computer-owner");
    assert.equal((await p.mint(TENANT, { ownerUserId: "computer-owner" })).status, 404, `${p.provider}: left the computer`);
    members.add("computer-owner");
  }
});

test("disconnecting with nobody named removes nobody's connection", async () => {
  for (const p of providers) {
    tables = { tenant_llm_oauth_creds: [ownersRow(p.provider)] };
    await p.disconnect(TENANT, { agentId: "agent-1", ownerUserId: null });
    await p.disconnect(TENANT, {});
    assert.equal(tables.tenant_llm_oauth_creds.length, 1, `${p.provider}: the owner's row is still there`);
    await p.disconnect(TENANT, { ownerUserId: "computer-owner" });
    assert.equal(tables.tenant_llm_oauth_creds.length, 0, `${p.provider}: the owner removes their own`);
  }
});

test("a person's own connection cannot be started without naming the person", async () => {
  for (const p of providers) {
    tables = { tenant_llm_oauth_creds: [] };
    await assert.rejects(p.start({ tenantId: TENANT, ownerUserId: null }), /needs that person/, p.provider);
    assert.equal(tables.tenant_llm_oauth_creds.length, 0, p.provider);
  }
});

/** An MCP server row in the agent computer's lane. */
const mcpRow = (patch: Row): Row => ({
  tenant_id: TENANT,
  lane: "runtime",
  runtime_mcp_client_id: "freee",
  runtime_server_key: "freee",
  auth_type: "oauth",
  url: "https://mcp.example.test/mcp",
  // Pending: a mint that FINDS the row answers 409 without reaching the server.
  oauth_status: "pending",
  oauth_data_enc: null,
  ...patch,
});

test("an MCP server answers with nobody else's connection", async () => {
  // The row the agent computer's client config points at: the computer owner's,
  // because they set the server up last.
  tables = { agent_mcp_servers: [mcpRow({ id: "ref", agent_id: null, owner_user_id: "computer-owner" })] };
  const mint = async (scope: { agentId?: string | null; ownerUserId?: string | null }) => {
    const minted = await mintMcp({ serverId: "ref", tenantId: TENANT, ...scope });
    return minted.ok ? { ok: true, status: 200 } : minted;
  };
  assert.equal((await mint({})).ok, false);
  assert.equal((await mint({})).status, 404, "naming nobody");
  assert.equal((await mint({ agentId: "agent-1" })).status, 404, "an agent with no connection, nobody named");
  assert.equal((await mint({ agentId: "agent-1", ownerUserId: "member-1" })).status, 404, "someone else's");
  assert.equal((await mint({ agentId: "agent-1", ownerUserId: "computer-owner" })).status, 409, "the owner's own turn finds it");
  members.delete("computer-owner");
  assert.equal((await mint({ agentId: "agent-1", ownerUserId: "computer-owner" })).status, 404, "left the computer");
  members.add("computer-owner");

  tables.agent_mcp_servers.push(mcpRow({ id: "own", agent_id: "agent-1", owner_user_id: null }));
  assert.equal((await mint({ agentId: "agent-1" })).status, 409, "the agent's own connection, nobody named");
});
