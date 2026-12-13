import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";

// Google Ads signs in only through the agent computer's own Google app
// (docs/integrations/google-ads.md, "Bring your own Google app"): never an app
// of ours, in the cloud too; a sign-in returns to the Google Workspace lane's
// address, the one the app lists; connections made before keep refreshing
// through the client that issued them; replacing the app asks the Google Ads
// agents connected through it to reconnect. Run against a stand-in for the
// database and for Google.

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
process.env.FUNFO_SECRET_ENCRYPTION_KEY ??= "google-ads-own-app-test-key";
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../agents/ownership", { isCurrentMember: async () => true, workspaceOwnerUserId: async () => "owner" });

let ads: typeof import("./google-ads-oauth");
let gws: typeof import("./gws-oauth");
let lanes: typeof import("./google-own-app-lanes");
let crypto: typeof import("./crypto");
const realFetch = globalThis.fetch;
const savedEdition = process.env.RUNTIME_VM_PROVIDER;

/** What Google was asked, and whether its Google Ads API reads as turned off. */
let tokenRequests: URLSearchParams[] = [];
let adsApiOff = false;

before(async () => {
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
        return json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 });
      }
      return json({ access_token: "fresh", expires_in: 3600 });
    }
    if (url.startsWith("https://openidconnect.googleapis.com/")) return json({ email: "ads@example.com" });
    if (url.startsWith("https://googleads.googleapis.com/") && url.endsWith("customers:listAccessibleCustomers")) {
      return adsApiOff
        ? json({ error: { code: 403, status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }, 403)
        : json({ resourceNames: ["customers/1234567890"] });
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
const OLD_ADS_ID = "999999999999-adsapp.apps.googleusercontent.com";
const SECRET = "GOCSPX-ownAppSecretForTests0123456";

async function saveApp(clientId = OWN_ID) {
  const saved = await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId, clientSecret: SECRET });
  assert.ok(saved.ok);
  return saved;
}

/** The Google Ads lane's old per-agent-computer client (on a Mac, where the Mac kept its Google app). */
function oldAdsClientRow(): Row {
  return {
    id: "ads-client",
    tenant_id: TENANT,
    provider: "google-ads-client",
    agent_id: null,
    owner_user_id: null,
    account_id: OLD_ADS_ID,
    status: "active",
    oauth_data_enc: crypto.encryptJson({ client_id: OLD_ADS_ID, client_secret: "old-ads-secret" }),
  };
}

/** An agent's Google Ads connection made with `clientId`, its access token expired. */
function adsConnection(agentId: string, clientId: string): Row {
  return {
    id: `ads-${agentId}`,
    tenant_id: TENANT,
    provider: "google-ads",
    agent_id: agentId,
    owner_user_id: null,
    status: "active",
    error: null,
    oauth_data_enc: crypto.encryptJson({ refresh_token: "refresh", access_token: "old", expires_in: 1, tokens_issued_at: 1, client_id: clientId }),
  };
}

function row(id: string): Row {
  const found = rows.find((r) => r.id === id);
  assert.ok(found, id);
  return found;
}

async function start(agentId = "agent-1") {
  const { authUrl } = await ads.startGoogleAdsConnect({ tenantId: TENANT, ownerUserId: "owner", agentId, connectedBy: "owner" });
  const url = new URL(authUrl);
  return {
    clientId: url.searchParams.get("client_id"),
    redirectUri: url.searchParams.get("redirect_uri") ?? "",
    state: url.searchParams.get("state") ?? "",
  };
}

beforeEach(() => {
  rows = [];
  nextId = 1;
  tokenRequests = [];
  adsApiOff = false;
  delete process.env.RUNTIME_VM_PROVIDER;
});

test("with no Google app saved, Google Ads has nothing to sign in through, though the deployment has apps", async () => {
  assert.equal(await ads.googleAdsOauthConfigured(TENANT), false);
  await assert.rejects(start(), /own Google Cloud project/);
  // The old per-agent-computer client doesn't start new sign-ins in the cloud either.
  rows = [oldAdsClientRow()];
  await assert.rejects(start(), /own Google Cloud project/);
});

test("a sign-in goes through the agent computer's Google app and returns to the Google Workspace address", async () => {
  await saveApp();
  assert.equal(await ads.googleAdsOauthConfigured(TENANT), true);
  const { clientId, redirectUri, state } = await start();
  assert.equal(clientId, OWN_ID);
  assert.ok(redirectUri.endsWith("/api/gws/oauth/callback"), redirectUri);
  assert.equal(redirectUri, gws.gwsOauthRedirectUri());
  // That route hands the state to Google Ads: the Workspace lane must not read it as its own.
  assert.equal(ads.isSharedCallbackGoogleAdsState(state), true);
  assert.equal(gws.peekGwsOAuthState(state), null);
  const startTime = ads.peekGoogleAdsOAuthState(state)?.startedAt;
  assert.ok(startTime && Math.abs(Date.now() - startTime) < 5000);
  assert.deepEqual(ads.peekGoogleAdsOAuthState(state), {
    startedAt: startTime,
    provider: "google-ads",
    tenantId: TENANT,
    agentId: "agent-1",
    starterUserId: "owner",
  });
});

test("the code is redeemed by the app the sign-in started with, at the same address, and an API left off is noted", async () => {
  await saveApp();
  const { state, redirectUri } = await start();
  adsApiOff = true;
  const done = await ads.completeGoogleAdsOAuth({ state, code: "code" });
  assert.deepEqual(done, { ok: true, tenantId: TENANT });
  const exchange = tokenRequests.find((body) => body.get("grant_type") === "authorization_code");
  assert.ok(exchange);
  assert.equal(exchange.get("client_id"), OWN_ID);
  assert.equal(exchange.get("redirect_uri"), redirectUri);

  const connection = rows.find((r) => r.provider === "google-ads" && r.agent_id === "agent-1")!;
  assert.equal(connection.status, "active");
  assert.equal(connection.account_email, "ads@example.com");
  const stored = crypto.decryptJson<{ client_id?: string; apis_off?: string[] }>(connection.oauth_data_enc as never);
  assert.equal(stored.client_id, OWN_ID);
  assert.deepEqual(stored.apis_off, ["googleads.googleapis.com"]);

  // The card checks again on each read while it is off, and clears it once Google says it's on.
  assert.deepEqual(await ads.googleAdsApiTurnedOff(TENANT, { agentId: "agent-1" }), { off: true, clientId: OWN_ID });
  adsApiOff = false;
  assert.deepEqual(await ads.googleAdsApiTurnedOff(TENANT, { agentId: "agent-1" }), { off: false, clientId: OWN_ID });
  const cleared = crypto.decryptJson<{ apis_off?: string[] }>(connection.oauth_data_enc as never);
  assert.equal(cleared.apis_off, undefined);
});

test("a connection made with the old client keeps refreshing through it", async () => {
  rows = [oldAdsClientRow(), adsConnection("agent-old", OLD_ADS_ID)];
  await saveApp();
  const minted = await ads.mintGoogleAdsAccessToken(TENANT, { agentId: "agent-old" });
  assert.ok(minted.ok);
  assert.equal(minted.clientId, OLD_ADS_ID);
  const refresh = tokenRequests.find((body) => body.get("grant_type") === "refresh_token" && body.get("refresh_token") === "refresh");
  assert.equal(refresh?.get("client_id"), OLD_ADS_ID);
});

test("replacing the Google app asks the Google Ads agents connected through it to reconnect, and no others", async () => {
  await saveApp(OWN_ID);
  rows.push(oldAdsClientRow(), adsConnection("agent-own", OWN_ID), adsConnection("agent-old", OLD_ADS_ID));
  assert.equal((await lanes.googleAppConnectionCounts(TENANT)).get(OWN_ID), 1);

  const replaced = await saveApp(NEW_ID);
  assert.equal(replaced.reconnectRequired, 1);
  assert.equal(row("ads-agent-own").status, "error");
  assert.match(String(row("ads-agent-own").error), /no longer uses/);
  assert.equal(row("ads-agent-old").status, "active");

  // A refresh would fail anyway: only the issuing client can refresh a token.
  rows.push(adsConnection("agent-stale", OWN_ID));
  const minted = await ads.mintGoogleAdsAccessToken(TENANT, { agentId: "agent-stale" });
  assert.equal(minted.ok, false);
});

test("removing the Google app in the cloud asks its Google Ads agents to reconnect", async () => {
  await saveApp(OWN_ID);
  rows.push(adsConnection("agent-own", OWN_ID));
  assert.deepEqual(await lanes.stopUsingAgentComputerGoogleApp(TENANT), { ok: true, reconnectRequired: 1 });
  assert.equal(row("ads-agent-own").status, "error");
  assert.equal(await ads.googleAdsOauthConfigured(TENANT), false);
});

test("on a Mac the old row is the person's own Google app, and Google Ads signs in through it", async () => {
  process.env.RUNTIME_VM_PROVIDER = "local";
  rows = [oldAdsClientRow()];
  const { clientId, redirectUri } = await start();
  assert.equal(clientId, OLD_ADS_ID);
  assert.equal(redirectUri, gws.gwsOauthRedirectUri());
});
