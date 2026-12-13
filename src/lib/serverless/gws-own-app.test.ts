import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";

// An agent computer's own Google app for Google Workspace sign-in
// (docs/integrations/google-own-app.md): always used in the Mac app, a choice
// in the cloud. Run against a stand-in for the database and for Google's
// token endpoint.

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

type Row = Record<string, unknown>;
let rows: Row[] = [];
let nextId = 1;

/** Enough of the Supabase query builder for these calls: filters, one row, insert, update, upsert, delete. */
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
// Every setting reads as present: our Google apps' client id is "test-value".
const configured = () => new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : "test-value") });
stub("../../env", { serverEnv: configured, publicEnv: configured });
process.env.FUNFO_SECRET_ENCRYPTION_KEY ??= "gws-own-app-test-key";
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../agents/ownership", { isCurrentMember: async () => true, workspaceOwnerUserId: async () => "owner" });

let gws: typeof import("./gws-oauth");
let lanes: typeof import("./google-own-app-lanes");
let ownApp: typeof import("./google-own-app");
let crypto: typeof import("./crypto");
const realFetch = globalThis.fetch;
const savedEdition = process.env.RUNTIME_VM_PROVIDER;

before(async () => {
  gws = await import("./gws-oauth");
  lanes = await import("./google-own-app-lanes");
  ownApp = await import("./google-own-app");
  crypto = await import("./crypto");
  // Google's token endpoint, asked to refresh a made-up token: a real client
  // answers `invalid_grant`, which is how a pasted client is checked.
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "invalid_grant" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  if (savedEdition === undefined) delete process.env.RUNTIME_VM_PROVIDER;
  else process.env.RUNTIME_VM_PROVIDER = savedEdition;
});

const TENANT = "t-1";
const OWN_ID = "123456789012-ownapp.apps.googleusercontent.com";
const OTHER_ID = "123456789012-oldapp.apps.googleusercontent.com";
const ADS_ID = "999999999999-adsapp.apps.googleusercontent.com";
const OWN_SECRET = "GOCSPX-ownAppSecretForTests0123456";

function cloud() {
  delete process.env.RUNTIME_VM_PROVIDER;
}
function mac() {
  process.env.RUNTIME_VM_PROVIDER = "local";
}

/** The Google Ads lane's own client, the row the Mac app used to keep its Google app in. */
function adsClientRow(): Row {
  return {
    id: "ads-client",
    tenant_id: TENANT,
    provider: "google-ads-client",
    agent_id: null,
    owner_user_id: null,
    account_id: ADS_ID,
    status: "active",
    oauth_data_enc: crypto.encryptJson({ client_id: ADS_ID, client_secret: "ads-secret" }),
  };
}

/** An agent's Google Workspace connection, issued by `issuer` (and, for the own app, by `clientId`). */
function connection(agentId: string, issuer: string, clientId?: string): Row {
  return {
    id: `conn-${agentId}`,
    tenant_id: TENANT,
    provider: "gws",
    agent_id: agentId,
    owner_user_id: null,
    status: "active",
    error: null,
    oauth_data_enc: crypto.encryptJson({
      refresh_token: "refresh",
      oauth_app: issuer,
      ...(clientId ? { client_id: clientId } : {}),
    }),
  };
}

async function signInClientId(agentId = "agent-new"): Promise<string | null> {
  const { authUrl } = await gws.startGwsConnect({
    tenantId: TENANT,
    ownerUserId: "owner",
    agentId,
    connectedBy: "owner",
  });
  return new URL(authUrl).searchParams.get("client_id");
}

function row(id: string): Row {
  const found = rows.find((r) => r.id === id);
  assert.ok(found, id);
  return found;
}

beforeEach(() => {
  rows = [];
  nextId = 1;
  cloud();
});

test("the cloud signs in through our app until the agent computer saves its own", async () => {
  assert.equal(await ownApp.usesOwnGoogleApp(TENANT), false);
  assert.equal(await signInClientId(), "test-value");

  const saved = await lanes.saveAgentComputerGoogleApp({
    tenantId: TENANT,
    userId: "owner",
    clientId: OWN_ID,
    clientSecret: OWN_SECRET,
  });
  assert.deepEqual(saved, { ok: true, clientId: OWN_ID, reconnectRequired: 0 });
  assert.equal(rows.filter((r) => r.provider === "gws-client").length, 1);
  assert.equal(await ownApp.usesOwnGoogleApp(TENANT), true);
  assert.equal(await signInClientId(), OWN_ID);
});

test("in the cloud the Google Ads lane's client is not the Workspace app", async () => {
  rows = [adsClientRow()];
  assert.equal(await ownApp.ownGoogleApp(TENANT), null);
  assert.equal(await signInClientId(), "test-value");

  await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId: OWN_ID, clientSecret: OWN_SECRET });
  // Saving the Workspace app leaves the Google Ads client as it was.
  assert.equal(row("ads-client").account_id, ADS_ID);

  await lanes.stopUsingAgentComputerGoogleApp(TENANT);
  assert.ok(rows.some((r) => r.id === "ads-client"), "removing the Workspace app keeps the Google Ads client");
});

test("saving an app marks only connections made with a different own app", async () => {
  await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId: OTHER_ID, clientSecret: OWN_SECRET });
  rows.push(connection("ours", "workspace"), connection("old-own", "own", OTHER_ID), connection("same-own", "own", OWN_ID));
  const saved = await lanes.saveAgentComputerGoogleApp({
    tenantId: TENANT,
    userId: "owner",
    clientId: OWN_ID,
    clientSecret: OWN_SECRET,
  });
  assert.equal(saved.ok && saved.reconnectRequired, 1);
  assert.equal(row("conn-ours").status, "active", "a connection made with our app still refreshes through it");
  assert.equal(row("conn-old-own").status, "error");
  assert.equal(row("conn-same-own").status, "active");
});

test("stopping removes the app, marks its connections, and signs in through ours again", async () => {
  await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId: OWN_ID, clientSecret: OWN_SECRET });
  rows.push(connection("ours", "workspace"), connection("own", "own", OWN_ID));

  assert.deepEqual(await lanes.stopUsingAgentComputerGoogleApp(TENANT), { ok: true, reconnectRequired: 1 });
  assert.equal(rows.filter((r) => r.provider === "gws-client").length, 0);
  assert.equal(row("conn-own").status, "error");
  assert.match(String(row("conn-own").error), /no longer uses/);
  assert.equal(row("conn-ours").status, "active");
  assert.equal(await signInClientId(), "test-value");
});

test("Keychain reads who saved the app and how many agents sign in through it, never the secret", async () => {
  assert.deepEqual(await ownApp.ownGoogleAppRecords(TENANT), []);
  await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId: OWN_ID, clientSecret: OWN_SECRET });
  rows.push(
    connection("ours", "workspace"),
    connection("own-1", "own", OWN_ID),
    connection("own-2", "own", OWN_ID),
    connection("old-own", "own", OTHER_ID),
    { ...connection("own-broken", "own", OWN_ID), status: "error" },
  );

  const [record] = await ownApp.ownGoogleAppRecords(TENANT);
  assert.equal(record?.clientId, OWN_ID);
  assert.equal(record?.savedByUserId, "owner");
  assert.ok(record?.savedAt);
  assert.ok(!JSON.stringify(record).includes(OWN_SECRET));
  assert.equal((await lanes.googleAppConnectionCounts(TENANT)).get(OWN_ID), 2);
});

test("a connection whose own app is gone asks for a reconnect instead of refreshing", async () => {
  rows = [connection("own", "own", OWN_ID)];
  const minted = await gws.mintGwsAccessToken(TENANT, { agentId: "own" });
  assert.equal(minted.ok, false);
  assert.equal(row("conn-own").status, "error");
});

test("the Mac app always uses the person's own app, and still reads the one it saved before", async () => {
  mac();
  assert.equal(await ownApp.usesOwnGoogleApp(TENANT), true);
  rows = [adsClientRow()];
  assert.deepEqual(await ownApp.ownGoogleApp(TENANT), { id: ADS_ID, secret: "ads-secret" });
  assert.equal((await ownApp.ownGoogleAppRecords(TENANT))[0]?.clientId, ADS_ID);
  assert.equal(await signInClientId(), ADS_ID);

  // A newly saved app takes over from it.
  await lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientId: OWN_ID, clientSecret: OWN_SECRET });
  assert.equal(await signInClientId(), OWN_ID);
});

test("a pasted app Google doesn't recognise is not saved", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "invalid_client" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  try {
    const saved = await lanes.saveAgentComputerGoogleApp({
      tenantId: TENANT,
      userId: "owner",
      clientId: OWN_ID,
      clientSecret: OWN_SECRET,
    });
    assert.equal(saved.ok, false);
    assert.match(saved.ok ? "" : saved.error, /does not recognise this client/);
    assert.equal(rows.length, 0);
  } finally {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "invalid_grant" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
  }
});

// The saved project's name (docs/integrations/google-own-app.md, "Names").
// Nothing here changes what signs in: the client id and secret are stored as
// they were, and the name rides beside them.

const NEW_ID = "555555555555-newapp.apps.googleusercontent.com";
const jsonFile = (clientId: string, projectId: unknown) =>
  JSON.stringify({ web: { client_id: clientId, project_id: projectId, client_secret: OWN_SECRET } });
const names = async () => (await ownApp.ownGoogleAppRecords(TENANT)).map(({ clientId, name }) => ({ clientId, name }));
const save = (input: { clientId: string; clientSecret?: string; name?: string; mode?: "add" | "replace"; replaceClientId?: string }) =>
  lanes.saveAgentComputerGoogleApp({ tenantId: TENANT, userId: "owner", clientSecret: OWN_SECRET, ...input });

test("a project saved with a name is listed by it, and the keys are stored unchanged", async () => {
  assert.deepEqual(await save({ clientId: OWN_ID, name: "  Acme Workspace  " }), {
    ok: true,
    clientId: OWN_ID,
    reconnectRequired: 0,
  });
  assert.deepEqual(await names(), [{ clientId: OWN_ID, name: "Acme Workspace" }]);
  assert.deepEqual(await ownApp.ownGoogleApp(TENANT), { id: OWN_ID, secret: OWN_SECRET });
  assert.equal(await signInClientId(), OWN_ID);
});

test("a project saved with no name answers its client id as the name: that is how its card knows", async () => {
  await save({ clientId: OWN_ID });
  await save({ clientId: NEW_ID, name: "", mode: "add" });
  assert.deepEqual(await names(), [
    { clientId: OWN_ID, name: OWN_ID },
    { clientId: NEW_ID, name: NEW_ID },
  ]);
});

test("keys sent as Google's JSON file name the project by the file's project id, unless a name is given", async () => {
  await save({ clientId: jsonFile(OWN_ID, "sam-google-481203"), clientSecret: "" });
  assert.deepEqual(await names(), [{ clientId: OWN_ID, name: "sam-google-481203" }]);
  assert.deepEqual(await ownApp.ownGoogleApp(TENANT), { id: OWN_ID, secret: OWN_SECRET });

  await save({ clientId: jsonFile(NEW_ID, "other-project-9"), clientSecret: "", name: "Sales", mode: "add" });
  assert.deepEqual((await names())[1], { clientId: NEW_ID, name: "Sales" });
});

test("a project id that is not shaped like one is never taken as a name", async () => {
  for (const projectId of ["<script>alert(1)</script>", "Has Spaces", 12345, null, "x"]) {
    rows = [];
    await save({ clientId: jsonFile(OWN_ID, projectId), clientSecret: "" });
    assert.deepEqual(await names(), [{ clientId: OWN_ID, name: OWN_ID }], JSON.stringify(projectId));
  }
});

test("replacing a project's keys keeps the name it has, over the new file's project id", async () => {
  await save({ clientId: OWN_ID, name: "Acme Workspace" });
  const replaced = await save({
    clientId: jsonFile(NEW_ID, "other-project-9"),
    clientSecret: "",
    mode: "replace",
    replaceClientId: OWN_ID,
  });
  assert.equal(replaced.ok, true);
  assert.deepEqual(await names(), [{ clientId: NEW_ID, name: "Acme Workspace" }]);
  // A name typed while replacing still wins.
  await save({ clientId: NEW_ID, name: "Acme (new keys)", mode: "replace", replaceClientId: NEW_ID });
  assert.deepEqual(await names(), [{ clientId: NEW_ID, name: "Acme (new keys)" }]);
});

test("an unnamed project can be named later, and a name is cut at 80 characters", async () => {
  await save({ clientId: OWN_ID });
  assert.deepEqual(await ownApp.renameGoogleApp(TENANT, OWN_ID, "  Sam's project  "), { ok: true });
  assert.deepEqual(await names(), [{ clientId: OWN_ID, name: "Sam's project" }]);
  await save({ clientId: NEW_ID, name: "n".repeat(200), mode: "add" });
  assert.equal((await names())[1]?.name, "n".repeat(80));
});
