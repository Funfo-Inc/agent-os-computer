import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";

// What the token mint does with a renewal that failed. A sign-in service that
// is busy (freee's shared rate limit turned one renewal of ours away on
// 2026-12-03) must leave the connection signed in; only a refused sign-in asks
// for a reconnect. Against a stand-in for the database and for the network.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let rows: Row[] = [];

/** Enough of the Supabase query builder for the mint: eq / is filters, one row, update. */
const db = {
  from() {
    const filters: ((row: Row) => boolean)[] = [];
    let patch: Row | null = null;
    const matching = () => rows.filter((row) => filters.every((f) => f(row)));
    const run = () => {
      const hit = matching();
      if (patch) for (const row of hit) Object.assign(row, patch);
      return { data: hit, error: null };
    };
    const query = {
      select: () => query,
      update: (fields: Row) => { patch = fields; return query; },
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  },
};
stub("server-only", {});
const configured = () => new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : "test-value") });
stub("../../env", { serverEnv: configured, publicEnv: configured });
process.env.FUNFO_SECRET_ENCRYPTION_KEY ??= "mcp-oauth-refresh-test-key";
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../agents/ownership", { isCurrentMember: async () => true });

const TENANT = "t-1";
const SERVER_URL = "https://mcp.example.test/mcp";
const AS = "https://auth.example.test";

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });

let tokenAnswer: () => Response = () => json({});
let tokenRequests = 0;
const realFetch = globalThis.fetch;
const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
  const url = new URL(String(input));
  if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
    return json({ resource: SERVER_URL, authorization_servers: [AS] });
  }
  if (url.pathname === "/.well-known/oauth-authorization-server") {
    return json({
      issuer: AS,
      authorization_endpoint: `${AS}/authorize`,
      token_endpoint: `${AS}/token`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  }
  if (url.pathname === "/token") {
    tokenRequests += 1;
    return tokenAnswer();
  }
  return new Response("not found", { status: 404 });
};

const rateLimited = () =>
  json(
    { error: "too_many_requests", error_description: "You have exceeded the rate limit for token requests" },
    429,
    { "ratelimit-reset": "394" },
  );

let mint: typeof import("./mcp-oauth").mintMcpAccessToken;
let encryptJson: typeof import("./crypto").encryptJson;
let decryptJson: typeof import("./crypto").decryptJson;

before(async () => {
  ({ encryptJson, decryptJson } = await import("./crypto"));
  mint = (await import("./mcp-oauth")).mintMcpAccessToken;
  globalThis.fetch = fakeFetch as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  tokenRequests = 0;
});

/** One agent's own connected row, whose access token has `lifeMs` left (negative: expired). */
function connect(lifeMs: number, extra: Record<string, string> = {}) {
  const envelope = {
    client_info: JSON.stringify({ client_id: "client-1", token_endpoint_auth_method: "none", issuer: AS }),
    tokens: JSON.stringify({
      access_token: "at-old",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "rt-old",
      issuer: AS,
    }),
    tokens_issued_at: String(Date.now() - 3_600_000 + lifeMs),
    redirect_url: "https://app.example.test/api/mcp/oauth/callback",
    ...extra,
  };
  rows = [
    {
      id: "own",
      tenant_id: TENANT,
      lane: "runtime",
      runtime_mcp_client_id: "freee",
      runtime_server_key: "freee",
      agent_id: "agent-1",
      owner_user_id: null,
      auth_type: "oauth",
      url: SERVER_URL,
      oauth_status: "active",
      oauth_error: null,
      oauth_data_enc: encryptJson(envelope),
    },
  ];
}
const row = () => rows[0];
const envelope = () => decryptJson<Record<string, string>>(row().oauth_data_enc as never);
const mintForAgent = () => mint({ serverId: "own", tenantId: TENANT, agentId: "agent-1" });

test("a rate-limited renewal leaves the connection signed in and says when to try again", async () => {
  connect(-60_000);
  tokenAnswer = rateLimited;

  const first = await mintForAgent();

  assert.equal(first.ok, false);
  assert.equal(!first.ok && first.status, 503);
  const wait = !first.ok ? first.retryAfterSeconds : undefined;
  assert.ok(wait !== undefined && wait > 0 && wait <= 60, `a short wait, got ${wait}`);
  assert.match(!first.ok ? first.error : "", /nobody needs to reconnect/);
  assert.equal(row().oauth_status, "active");
  assert.equal(row().oauth_error, null);
  assert.equal(JSON.parse(envelope().tokens).refresh_token, "rt-old");
  assert.equal(tokenRequests, 2, "one renewal and one more try");

  // Until the pause is over, the sign-in service is not asked again.
  const second = await mintForAgent();
  assert.equal(!second.ok && second.status, 503);
  assert.equal(tokenRequests, 2);
});

test("while the token on file still has life, a rate-limited renewal hands it out", async () => {
  connect(60_000);
  tokenAnswer = rateLimited;

  const minted = await mintForAgent();

  assert.equal(minted.ok, true);
  assert.equal(minted.ok && minted.accessToken, "at-old");
  assert.equal(row().oauth_status, "active");
});

test("once the pause is over the renewal is tried again", async () => {
  connect(-60_000, { refresh_paused_until: String(Date.now() - 1_000) });
  tokenAnswer = () => json({ access_token: "at-new", token_type: "bearer", expires_in: 3600, refresh_token: "rt-new" });

  const minted = await mintForAgent();

  assert.equal(minted.ok && minted.accessToken, "at-new");
  assert.equal(JSON.parse(envelope().tokens).refresh_token, "rt-new");
});

test("a refused grant still asks for a reconnect", async () => {
  connect(-60_000);
  tokenAnswer = () => json({ error: "invalid_grant", error_description: "Invalid refresh token" }, 400);

  const minted = await mintForAgent();

  assert.equal(!minted.ok && minted.status, 409);
  assert.equal(row().oauth_status, "error");
  assert.match(String(row().oauth_error), /^Token refresh failed: /);
  assert.equal(tokenRequests, 1);
});
