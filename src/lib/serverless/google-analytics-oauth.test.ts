import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";

// Google Analytics & Search Console signs in only through the agent computer's
// own Google app (docs/integrations/google-analytics.md): never an app of ours;
// a sign-in returns to the Google Workspace lane's address, tagged so that
// route hands it here; Google may grant only one of the two parts; the APIs
// the project left off are noted; replacing or removing the app asks this
// lane's agents to reconnect. Run against a stand-in for the database and for
// Google, like google-ads-own-app.test.ts.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let rows: Row[] = [];
let nextId = 1;

/** Enough of the Supabase query builder for these calls. */
const db = {
  from(table: string) {
    assert.equal(table, "tenant_llm_oauth_creds");
    const filters: ((row: Row) => boolean)[] = [];
    let action: { kind: "select" } | { kind: "delete" } | { kind: "update"; patch: Row } = { kind: "select" };
    const matching = () => rows.filter((row) => filters.every((f) => f(row)));
    const run = () => {
      const hit = matching();
      if (action.kind === "delete") rows = rows.filter((row) => !hit.includes(row));
      if (action.kind === "update") {
        const patch = action.patch;
        hit.forEach((row) => Object.assign(row, patch));
      }
      return { data: hit, error: null };
    };
    const query = {
      select: () => query,
      delete: () => {
        action = { kind: "delete" };
        return query;
      },
      update: (patch: Row) => {
        action = { kind: "update", patch };
        return query;
      },
      insert: async (row: Row) => {
        rows.push({ id: `row-${nextId++}`, ...row });
        return { error: null };
      },
      upsert: async (row: Row, options: { onConflict: string }) => {
        const keys = options.onConflict.split(",");
        const existing = rows.find((r) => keys.every((key) => (r[key] ?? null) === (row[key] ?? null)));
        if (existing) Object.assign(existing, row);
        else rows.push({ id: `row-${nextId++}`, status: "pending", ...row });
        return { error: null };
      },
      eq: (key: string, value: unknown) => {
        const [field, property] = key.split("->>");
        filters.push((row) => (property ? (row[field!] as Row | null)?.[property] : row[key]) === value);
        return query;
      },
      is: (key: string, value: unknown) => {
        filters.push((row) => (row[key] ?? null) === value);
        return query;
      },
      in: (key: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[key]));
        return query;
      },
      not: () => query,
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  },
};

stub("server-only", {});
// Every setting reads as present: our own Google apps' client id is "test-value".
const configured = () => new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : "test-value") });
stub("../../env", { serverEnv: configured, publicEnv: configured });
process.env.FUNFO_SECRET_ENCRYPTION_KEY ??= "google-analytics-oauth-test-key";
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../agents/ownership", { isCurrentMember: async () => true, workspaceOwnerUserId: async () => "owner" });

let ga: typeof import("./google-analytics-oauth");
let ads: typeof import("./google-ads-oauth");
let gws: typeof import("./gws-oauth");
let lanes: typeof import("./google-own-app-lanes");
let crypto: typeof import("./crypto");
const realFetch = globalThis.fetch;
const savedEdition = process.env.RUNTIME_VM_PROVIDER;

const ANALYTICS = "https://www.googleapis.com/auth/analytics.readonly";
const SEARCH_CONSOLE = "https://www.googleapis.com/auth/webmasters.readonly";

/** What Google was asked, what it grants, and which APIs read as turned off. */
let tokenRequests: URLSearchParams[] = [];
let probes: string[] = [];
let grantedScope = `openid email ${ANALYTICS} ${SEARCH_CONSOLE}`;
let apisOff = new Set<string>();

before(async () => {
  ga = await import("./google-analytics-oauth");
  ads = await import("./google-ads-oauth");
  gws = await import("./gws-oauth");
  lanes = await import("./google-own-app-lanes");
  crypto = await import("./crypto");
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url === "https://oauth2.googleapis.com/token") {
      const body = new URLSearchParams(String(init?.body ?? ""));
      tokenRequests.push(body);
      // A pasted client is checked by refreshing a made-up token.
      if (body.get("refresh_token") === "agent-os-client-probe") return json({ error: "invalid_grant" }, 400);
      if (body.get("grant_type") === "authorization_code") {
        return json({ access_token: "access", refresh_token: "refresh", expires_in: 3600, scope: grantedScope });
      }
      return json({ access_token: "fresh", expires_in: 3600 });
    }
    if (url.startsWith("https://openidconnect.googleapis.com/")) return json({ email: "site@example.com" });
    const service = new URL(url).host;
    if (["analyticsadmin.googleapis.com", "analyticsdata.googleapis.com", "searchconsole.googleapis.com"].includes(service)) {
      probes.push(service);
      return apisOff.has(service)
        ? json({ error: { code: 403, status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }, 403)
        : json({});
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  if (savedEdition === undefined) delete process.env.RUNTIME_VM_PROVIDER;
  else process.env.RUNTIME_VM_PROVIDER = savedEdition;
});

const TENANT = "t-1";
const OWN_ID = "123456789012-ownapp.apps.googleusercontent.com";
const NEW_ID = "123456789012-newapp.apps.googleusercontent.com";
const SECRET = "GOCSPX-ownAppSecretForTests0123456";

async function saveApp(clientId = OWN_ID) {
  const saved = await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId, clientSecret: SECRET });
  assert.ok(saved.ok);
  return saved;
}

/** An agent's connection made with `clientId`, its access token expired. */
function connection(agentId: string, clientId: string, granted?: string): Row {
  return {
    id: `ga-${agentId}`,
    tenant_id: TENANT,
    provider: "google-analytics",
    agent_id: agentId,
    owner_user_id: null,
    status: "active",
    error: null,
    account_email: "site@example.com",
    oauth_data_enc: crypto.encryptJson({
      refresh_token: "refresh",
      access_token: "old",
      expires_in: 1,
      tokens_issued_at: 1,
      client_id: clientId,
      ...(granted ? { granted } : {}),
    }),
  };
}

function row(id: string): Row {
  const found = rows.find((r) => r.id === id);
  assert.ok(found, id);
  return found;
}

function stored(agentId = "agent-1") {
  const found = rows.find((r) => r.provider === "google-analytics" && r.agent_id === agentId);
  assert.ok(found, agentId);
  return { found, data: found.oauth_data_enc ? crypto.decryptJson<Record<string, unknown>>(found.oauth_data_enc as never) : {} };
}

async function start(agentId = "agent-1") {
  const { authUrl } = await ga.startGoogleAnalyticsConnect({ tenantId: TENANT, ownerUserId: "owner", agentId, connectedBy: "owner" });
  const url = new URL(authUrl);
  return { url, state: url.searchParams.get("state") ?? "" };
}

beforeEach(() => {
  rows = [];
  nextId = 1;
  tokenRequests = [];
  probes = [];
  grantedScope = `openid email ${ANALYTICS} ${SEARCH_CONSOLE}`;
  apisOff = new Set();
  delete process.env.RUNTIME_VM_PROVIDER;
});

test("with no Google app saved there is nothing to sign in through, though the deployment has apps", async () => {
  assert.equal(await ga.googleAnalyticsOauthConfigured(TENANT), false);
  await assert.rejects(start(), /own Google Cloud project/);
});

test("a sign-in asks for both read-only parts through the agent computer's app, at the Workspace address", async () => {
  await saveApp();
  const { url, state } = await start();
  assert.equal(url.searchParams.get("client_id"), OWN_ID);
  assert.equal(url.searchParams.get("redirect_uri"), gws.gwsOauthRedirectUri());
  assert.deepEqual(url.searchParams.get("scope")?.split(" ").sort(), ["email", "openid", ANALYTICS, SEARCH_CONSOLE].sort());
  assert.equal(url.searchParams.get("access_type"), "offline");
  // Grants are counted per Cloud project: never fold in what the app was granted for another lane.
  assert.equal(url.searchParams.get("include_granted_scopes"), null);
  // The shared return address must hand the state here, and only here.
  assert.equal(ga.isSharedCallbackGoogleAnalyticsState(state), true);
  assert.equal(ads.isSharedCallbackGoogleAdsState(state), false);
  assert.equal(gws.peekGwsOAuthState(state), null);
  const startTime = ga.peekGoogleAnalyticsOAuthState(state)?.startedAt;
  assert.ok(startTime && Math.abs(Date.now() - startTime) < 5000);
  assert.deepEqual(ga.peekGoogleAnalyticsOAuthState(state), {
    startedAt: startTime,
    provider: "google-analytics",
    tenantId: TENANT,
    agentId: "agent-1",
    starterUserId: "owner",
  });
  // A tampered state is nobody's.
  assert.equal(ga.isSharedCallbackGoogleAnalyticsState(`${state}x`), false);
});

test("the code is redeemed by the same app, and an API the project left off is noted until it is turned on", async () => {
  await saveApp();
  const { state } = await start();
  apisOff = new Set(["analyticsdata.googleapis.com"]);
  const done = await ga.completeGoogleAnalyticsOAuth({ state, code: "code" });
  assert.deepEqual(done, { ok: true, tenantId: TENANT, analytics: true, searchConsole: true });
  const exchange = tokenRequests.find((body) => body.get("grant_type") === "authorization_code");
  assert.equal(exchange?.get("client_id"), OWN_ID);
  assert.equal(exchange?.get("redirect_uri"), gws.gwsOauthRedirectUri());
  assert.deepEqual([...new Set(probes)].sort(), [
    "analyticsadmin.googleapis.com",
    "analyticsdata.googleapis.com",
    "searchconsole.googleapis.com",
  ]);

  const { found, data } = stored();
  assert.equal(found.status, "active");
  assert.equal(found.account_email, "site@example.com");
  assert.equal(data.client_id, OWN_ID);
  assert.deepEqual(data.apis_off, ["analyticsdata.googleapis.com"]);
  assert.deepEqual((await ga.getGoogleAnalyticsStatus(TENANT, { agentId: "agent-1" })).granted, {
    analytics: true,
    searchConsole: true,
  });

  assert.deepEqual(await ga.googleAnalyticsApisTurnedOff(TENANT, "agent-1"), {
    off: ["analyticsdata.googleapis.com"],
    clientId: OWN_ID,
  });
  apisOff = new Set();
  assert.deepEqual(await ga.googleAnalyticsApisTurnedOff(TENANT, "agent-1"), { off: [], clientId: OWN_ID });
  assert.equal(stored().data.apis_off, undefined);
});

test("with Search Console unticked the connection holds Analytics only, and says so", async () => {
  await saveApp();
  const { state } = await start();
  grantedScope = `openid email ${ANALYTICS}`;
  const done = await ga.completeGoogleAnalyticsOAuth({ state, code: "code" });
  assert.deepEqual(done, { ok: true, tenantId: TENANT, analytics: true, searchConsole: false });
  // Search Console was not granted, so its API is not probed.
  assert.ok(!probes.includes("searchconsole.googleapis.com"));
  assert.deepEqual((await ga.getGoogleAnalyticsStatus(TENANT, { agentId: "agent-1" })).granted, {
    analytics: true,
    searchConsole: false,
  });
  const minted = await ga.mintGoogleAnalyticsAccessToken(TENANT, "agent-1");
  assert.ok(minted.ok);
  assert.equal(minted.analytics, true);
  assert.equal(minted.searchConsole, false);
});

test("with both parts unticked there is no connection to keep", async () => {
  await saveApp();
  const { state } = await start();
  grantedScope = "openid email";
  const done = await ga.completeGoogleAnalyticsOAuth({ state, code: "code" });
  assert.equal(done.ok, false);
  assert.equal(stored().found.status, "error");
  assert.match(String(stored().found.error), /both left unticked/);
});

test("a state that doesn't match the pending sign-in is refused", async () => {
  await saveApp();
  const first = await start();
  await start(); // a second press replaces the pending nonce
  const done = await ga.completeGoogleAnalyticsOAuth({ state: first.state, code: "code" });
  assert.equal(done.ok, false);
});

test("a token is minted through the client that issued it, with both parts when the grant list predates the check", async () => {
  await saveApp();
  rows.push(connection("agent-1", OWN_ID));
  const minted = await ga.mintGoogleAnalyticsAccessToken(TENANT, "agent-1");
  assert.ok(minted.ok);
  assert.equal(minted.accessToken, "fresh");
  assert.equal(minted.clientId, OWN_ID);
  assert.equal(minted.analytics, true);
  assert.equal(minted.searchConsole, true);
  const refresh = tokenRequests.find((body) => body.get("grant_type") === "refresh_token" && body.get("refresh_token") === "refresh");
  assert.equal(refresh?.get("client_id"), OWN_ID);
  assert.deepEqual(await ga.mintGoogleAnalyticsAccessToken(TENANT, "nobody"), {
    ok: false,
    status: 404,
    error: "no google-analytics connection",
  });
});

test("replacing the Google app asks this lane's agents connected through it to reconnect", async () => {
  await saveApp(OWN_ID);
  rows.push(connection("agent-own", OWN_ID));
  assert.equal((await lanes.googleAppConnectionCounts(TENANT)).get(OWN_ID), 1);

  const replaced = await saveApp(NEW_ID);
  assert.equal(replaced.reconnectRequired, 1);
  assert.equal(row("ga-agent-own").status, "error");
  assert.match(String(row("ga-agent-own").error), /no longer uses/);

  // Only the issuing client can refresh a token, so a stale one reconnects too.
  rows.push(connection("agent-stale", OWN_ID));
  const minted = await ga.mintGoogleAnalyticsAccessToken(TENANT, "agent-stale");
  assert.deepEqual(minted.ok ? null : minted.status, 409);
});

test("removing the Google app asks this lane's agents to reconnect", async () => {
  await saveApp(OWN_ID);
  rows.push(connection("agent-own", OWN_ID));
  assert.deepEqual(await lanes.stopUsingAgentComputerGoogleApp(TENANT), { ok: true, reconnectRequired: 1 });
  assert.equal(row("ga-agent-own").status, "error");
  assert.equal(await ga.googleAnalyticsOauthConfigured(TENANT), false);
});

test("switching Analytics apps preserves the live grant until consent and pins the new issuer", async () => {
  await saveApp();
  rows.push(connection("agent-1", OWN_ID), connection("agent-2", OWN_ID));
  const catalog = await import("./google-own-app");
  const saved = await lanes.saveAgentComputerGoogleApp({
    tenantId: TENANT, userId: "owner", mode: "add", name: "Marketing",
    clientId: NEW_ID, clientSecret: SECRET,
  });
  assert.ok(saved.ok);
  assert.equal((await catalog.ownGoogleApp(TENANT))?.id, OWN_ID);
  assert.equal(await catalog.ownGoogleApp("other-computer", NEW_ID), null);
  assert.equal((await catalog.ownGoogleAppRecords(TENANT))[1]?.name, "Marketing");
  assert.equal((await lanes.stopUsingAgentComputerGoogleApp(TENANT)).ok, false);
  assert.equal((await catalog.ownGoogleAppRecords(TENANT)).length, 2);
  const attempt = async () => {
    const { authUrl } = await ga.startGoogleAnalyticsConnect({
      tenantId: TENANT, ownerUserId: "owner", agentId: "agent-1", googleAppId: NEW_ID,
    });
    const url = new URL(authUrl);
    assert.equal(url.searchParams.get("client_id"), NEW_ID);
    return url.searchParams.get("state")!;
  };

  const abandoned = await attempt();
  const live = await ga.mintGoogleAnalyticsAccessToken(TENANT, "agent-1");
  assert.ok(live.ok);
  assert.equal(live.clientId, OWN_ID);
  const declined = await attempt();
  assert.equal((await ga.completeGoogleAnalyticsOAuth({ state: abandoned, code: "old" })).ok, false);
  grantedScope = "openid email";
  assert.equal((await ga.completeGoogleAnalyticsOAuth({ state: declined, code: "denied" })).ok, false);
  assert.equal(stored().found.status, "active");
  assert.equal(stored().data.client_id, OWN_ID);

  const accepted = await attempt();
  await catalog.setDefaultGoogleApp(TENANT, NEW_ID);
  await catalog.setDefaultGoogleApp(TENANT, OWN_ID);
  grantedScope = ANALYTICS;
  assert.equal((await ga.completeGoogleAnalyticsOAuth({ state: accepted, code: "ok" })).ok, true);
  assert.equal(stored().data.client_id, NEW_ID);
  assert.equal(stored("agent-2").data.client_id, OWN_ID);
  assert.equal(stored("agent-2").found.status, "active");
  assert.equal((await ga.completeGoogleAnalyticsOAuth({ state: accepted, code: "replay" })).ok, false);
  assert.deepEqual(await lanes.stopUsingAgentComputerGoogleApp(TENANT, OWN_ID), { ok: true, reconnectRequired: 1 });
  assert.equal(stored().found.status, "active");
  assert.equal((await catalog.ownGoogleApp(TENANT))?.id, NEW_ID);
});
