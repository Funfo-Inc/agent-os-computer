import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let signedIn: string | null = null;
let embedAccounts = new Set<string>();

/** A small stand-in for the Supabase query builder: eq / is filters, one row. */
const db = {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      maybeSingle: async () => ({ data: (tables[table] ?? []).find((row) => filters.every((f) => f(row))) ?? null, error: null }),
    };
    return query;
  },
  auth: { admin: { getUserById: async (id: string) => ({ data: { user: { user_metadata: { username: `name-of-${id}` } } } }) } },
};
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../api/current-tenant", { resolveAuthedUser: async () => (signedIn ? { user: { id: signedIn }, isBearer: false } : null) });
stub("../embed/visitor-server", { hasEmbedMapping: async (_tenant: string, userId: string) => embedAccounts.has(userId) });
let cardStart: { openedByName: string | null; appName: string | null } | null = null;
let cardLookup: unknown = null;
stub("../client-api/card-sign-in", {
  cardSignInUnderWay: async (_admin: unknown, input: unknown) => {
    cardLookup = input;
    return cardStart;
  },
});

let gate: typeof import("./callback-gate");
before(async () => { gate = await import("./callback-gate"); });

const TENANT = "t-1";
const start = { provider: "gws", tenantId: TENANT, agentId: "a-1", starterUserId: "alice" };
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const pending = (updatedAt: string, extra: Row = {}): Row => ({
  tenant_id: TENANT, provider: "gws", agent_id: "a-1", owner_user_id: null, status: "pending", updated_at: updatedAt, ...extra,
});

beforeEach(() => {
  tables = {
    tenant_llm_oauth_creds: [pending(minutesAgo(1))],
    tenants: [{ id: TENANT, name: "Acme", slug: "acme" }],
    agents: [{ id: "a-1", tenant_id: TENANT, name: "Sales bot", slug: "sales" }],
  };
  signedIn = null;
  embedAccounts = new Set();
  cardStart = null;
  cardLookup = null;
});

const callbackUrl = "https://app.test/api/gws/oauth/callback";
async function run(method: "GET" | "POST", confirm = false) {
  const request =
    method === "GET"
      ? new Request(`${callbackUrl}?code=c&state=s`)
      : new Request(callbackUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ code: "c", state: "s", ...(confirm ? { confirm: "1" } : {}) }).toString(),
        });
  const url = await gate.oauthCallbackUrl(request.clone());
  return gate.oauthCallbackGate({ request, url, start, providerLabel: "Google Workspace", messageType: "funfo:gws-oauth" });
}

test("the person who started it, in their own browser, goes straight through", async () => {
  signedIn = "alice";
  assert.equal(await run("GET"), null);
});

test("someone else's signed-in browser is refused", async () => {
  signedIn = "bob";
  const page = await run("GET");
  assert.equal(page?.status, 400);
  assert.match(await page!.text(), /started by someone else/);
  // Saying yes does not help.
  assert.equal((await run("POST", true))?.status, 400);
});

test("a browser that is not signed in is asked first, and goes through once it says yes", async () => {
  const page = await run("GET");
  assert.equal(page?.status, 200);
  const html = await page!.text();
  assert.match(html, /<dt>Agent<\/dt><dd>Sales bot<\/dd>/);
  assert.match(html, /<dt>Agent computer<\/dt><dd>Acme<\/dd>/);
  assert.match(html, /<dt>Started by<\/dt><dd>name-of-alice<\/dd>/);
  assert.match(html, /name="code" value="c"/);
  assert.equal(await run("POST", true), null);
  // A POST without the yes is still the question.
  assert.equal((await run("POST", false))?.status, 200);
});

test("a link older than fifteen minutes is refused, whoever opens it", async () => {
  tables.tenant_llm_oauth_creds = [pending(minutesAgo(16))];
  signedIn = "alice";
  const page = await run("GET");
  assert.equal(page?.status, 400);
  assert.match(await page!.text(), /expired/);
  signedIn = null;
  assert.equal((await run("POST", true))?.status, 400);
});

test("a connection started inside an embed is confirmed, not refused, when another person's cookie is present", async () => {
  embedAccounts = new Set(["alice"]);
  signedIn = "staff-member";
  assert.equal((await run("GET"))?.status, 200);
  assert.equal(await run("POST", true), null);
});

test("a sign-in started from a connect card is confirmed in every browser, the owner's own too", async () => {
  // The card starts it in the owner's name: alice is the agent computer's owner.
  cardStart = { openedByName: "Tanaka", appName: "Buddy" };
  signedIn = "alice";
  const page = await run("GET");
  assert.equal(page?.status, 200, "the owner is asked, not waved through: a link passed on to them connects nothing unasked");
  const html = await page!.text();
  assert.match(html, /<dt>Agent<\/dt><dd>Sales bot<\/dd>/);
  assert.match(html, /<dt>Started by<\/dt><dd>Tanaka \(Buddy\)<\/dd>/);
  assert.doesNotMatch(html, /name-of-alice/, "the owner did not start it and is not named to whoever holds the link");
  assert.deepEqual(cardLookup, { tenantId: TENANT, agentId: "a-1", provider: "gws" });
  assert.equal(await run("POST", true), null, "and goes through once they say yes");
});

test("a card's sign-in is confirmed, not refused, in another member's browser and in one not signed in", async () => {
  cardStart = { openedByName: null, appName: "Buddy" };
  signedIn = "bob";
  const page = await run("GET");
  assert.equal(page?.status, 200);
  assert.match(await page!.text(), /<dt>Started by<\/dt><dd>Buddy<\/dd>/);
  signedIn = null;
  assert.equal((await run("GET"))?.status, 200);
  assert.equal(await run("POST", true), null);
});

test("a card's sign-in still runs out after fifteen minutes", async () => {
  cardStart = { openedByName: "Tanaka", appName: "Buddy" };
  tables.tenant_llm_oauth_creds = [pending(minutesAgo(16))];
  assert.equal((await run("POST", true))?.status, 400);
});

test("what the library already refuses is left to the library", async () => {
  // No pending connection for this state: the library says so.
  tables.tenant_llm_oauth_creds = [];
  assert.equal(await run("GET"), null);
  // An already active connection (GitHub's install leg) is not asked again.
  tables.tenant_llm_oauth_creds = [pending(minutesAgo(40), { status: "active" })];
  assert.equal(await run("GET"), null);
  // A state the library could not read.
  const request = new Request(`${callbackUrl}?code=c&state=bad`);
  const url = await gate.oauthCallbackUrl(request.clone());
  assert.equal(
    await gate.oauthCallbackGate({ request, url, start: null, providerLabel: "Google Workspace", messageType: "funfo:gws-oauth" }),
    null,
  );
});

test("a person's own connection (no agent) is found by its owner", async () => {
  tables.tenant_llm_oauth_creds = [pending(minutesAgo(20), { agent_id: null, owner_user_id: "alice" })];
  signedIn = "alice";
  const request = new Request(`${callbackUrl}?code=c&state=s`);
  const url = await gate.oauthCallbackUrl(request.clone());
  const page = await gate.oauthCallbackGate({
    request,
    url,
    start: { provider: "gws", tenantId: TENANT, agentId: null, starterUserId: "alice" },
    providerLabel: "Google Workspace",
    messageType: "funfo:gws-oauth",
  });
  assert.equal(page?.status, 400, "found, and expired");
});
