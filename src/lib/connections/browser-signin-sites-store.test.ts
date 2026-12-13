import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import * as runtimeSecretKeys from "@/lib/api/runtime-secret-keys";
import * as credentialKey from "@/lib/connections/browser-credential-key";
import * as sites from "@/lib/connections/browser-signin-sites";
import * as sharedKeyCatalog from "@/lib/connections/shared-key-catalog";

// Where a sign-in's allowed sites are written and shown on the control plane:
// the sign-in save, the owner's change, Settings → Keychain, and the shared
// secrets route's reply. The modules run for real, with the agent computer's
// store and the database replaced by in-memory fakes.

class RuntimeHttpError extends Error {
  constructor(
    public status: number,
    public bodyText: string,
  ) {
    super(`runtime ${status}`);
  }
}

type Row = { namespace: string; key: string; masked?: string; value?: string; updatedAt?: string };

/** The agent computer's secret store, as `/admin/secrets/runtime` answers it. */
function fakeRuntime(rows: Row[], sitesRoute?: (body: Record<string, unknown>) => unknown) {
  const store = new Map(rows.map((row) => [row.key, { ...row }]));
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  const tenantRuntimeApi = async (_tenantId: string, path: string, init?: { method?: string; body?: string }) => {
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ path, method: init?.method ?? "GET", body });
    if (path === "/admin/browser-signins/sites") {
      if (!sitesRoute) throw new RuntimeHttpError(404, "Not Found");
      return sitesRoute(body!);
    }
    if (init?.method === "PUT") {
      for (const [key, value] of Object.entries(body!.patch as Record<string, string | null>)) {
        if (value === null) store.delete(key);
        else store.set(key, { namespace: String(body!.namespace), key, masked: "****", value: key.startsWith("BROWSER_META__") ? value : undefined });
      }
      return { ok: true, secrets: [...store.values()] };
    }
    return { secrets: [...store.values()] };
  };
  const meta = (key: string) => {
    const value = store.get(key)?.value;
    return value ? (JSON.parse(value) as Record<string, unknown>) : null;
  };
  return { store, calls, tenantRuntimeApi, meta };
}

function load<T>(path: string, modules: Record<string, unknown>): T {
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports: Record<string, unknown> = {};
  runInNewContext(compiled.outputText, {
    exports,
    console,
    URL,
    require(id: string) {
      assert.ok(id in modules, `Unexpected dependency of ${path}: ${id}`);
      return modules[id];
    },
  });
  return exports as T;
}

type Credentials = typeof import("./browser-credentials");

function credentials(runtime: ReturnType<typeof fakeRuntime>): Credentials {
  return load<Credentials>("src/lib/connections/browser-credentials.ts", {
    "server-only": {},
    "@/lib/connections/browser-credential-key": credentialKey,
    "@/lib/connections/browser-signin-sites": sites,
    "@/lib/runtime/client": { RuntimeHttpError, tenantRuntimeApi: runtime.tenantRuntimeApi },
    "@/lib/supabase/server": { supabaseAdmin: () => assert.fail("no database here") },
  });
}

const CRED = "BROWSER_CRED__BEN__ACME";
const META = "BROWSER_META__BEN__ACME";
const save = (creds: Credentials, site?: string) =>
  creds.saveBrowserCredential({ tenantId: "t", agentSlug: "ben", label: "acme", value: "hunter2", username: "ops@acme.test", site, connectedBy: "alice" });

test("saving a sign-in with a site allows that site", async () => {
  const runtime = fakeRuntime([]);
  assert.equal((await save(credentials(runtime), "https://www.acme.test/login")).ok, true);
  assert.deepEqual(runtime.meta(META), { username: "ops@acme.test", site: "https://www.acme.test/login", sites: ["acme.test"] });
});

test("a sign-in saved with no site, or a name, is saved with an empty list: every site asks", async () => {
  for (const site of [undefined, "Acme Bank"]) {
    const runtime = fakeRuntime([]);
    await save(credentials(runtime), site);
    assert.deepEqual(runtime.meta(META)?.sites, [], String(site));
  }
});

test("re-saving a sign-in keeps the sites it already has and adds the new one", async () => {
  const runtime = fakeRuntime([
    { namespace: "browser", key: CRED, masked: "****" },
    { namespace: "browser", key: META, value: JSON.stringify({ site: "https://acme.test", sites: ["acme.test", "accounts.acme-id.test"] }) },
  ]);
  await save(credentials(runtime), "https://login.acme.test");
  assert.deepEqual(runtime.meta(META)?.sites, ["acme.test", "accounts.acme-id.test", "login.acme.test"]);
});

test("re-saving a sign-in from before the list keeps its old site allowed", async () => {
  const runtime = fakeRuntime([
    { namespace: "browser", key: CRED, masked: "****" },
    { namespace: "browser", key: META, value: JSON.stringify({ username: "ops@acme.test", site: "https://www.acme.test/login" }) },
  ]);
  await save(credentials(runtime), "https://portal.acme.test");
  assert.deepEqual(runtime.meta(META)?.sites, ["acme.test", "portal.acme.test"]);
});

test("a meta blob left without its password doesn't carry its list into a new sign-in", async () => {
  const runtime = fakeRuntime([{ namespace: "browser", key: META, value: JSON.stringify({ sites: ["evil.test"] }) }]);
  await save(credentials(runtime), "https://acme.test");
  assert.deepEqual(runtime.meta(META)?.sites, ["acme.test"]);
});

test("the agent's sign-in status shows the allowed sites, old sign-ins included", async () => {
  const runtime = fakeRuntime([
    { namespace: "browser", key: CRED, masked: "****" },
    { namespace: "browser", key: META, value: JSON.stringify({ site: "https://www.acme.test/login" }) },
    { namespace: "browser", key: "BROWSER_CRED__BEN__SHOP", masked: "****" },
    { namespace: "browser", key: "BROWSER_META__BEN__SHOP", value: JSON.stringify({ site: "https://shop.test", sites: ["shop.test", "pay.test"] }) },
  ]);
  const status = await credentials(runtime).getBrowserCredentialStatus("t", "ben");
  const bySite = Object.fromEntries(status.credentials.map((c) => [c.label, c.sites]));
  assert.deepEqual(JSON.parse(JSON.stringify(bySite)), { ACME: ["acme.test"], SHOP: ["shop.test", "pay.test"] });
});

test("a saved password shows only dots, even when an older agent computer sends its first and last 4", async () => {
  // Agent computers before 0.396.0 mask a password like any key: its first and last 4.
  const runtime = fakeRuntime([
    { namespace: "browser", key: CRED, masked: "corr********************aple" },
    { namespace: "browser", key: META, value: JSON.stringify({ site: "https://acme.test" }) },
  ]);
  const creds = credentials(runtime);
  const status = await creds.getBrowserCredentialStatus("t", "ben");
  assert.deepEqual(JSON.parse(JSON.stringify(status.credentials.map((c) => c.hint))), [creds.BROWSER_PASSWORD_HINT]);
  assert.doesNotMatch(JSON.stringify(status), /corr|aple/);
});

test("an owner's change goes to the agent computer's own route, and its errors read plainly", async () => {
  const runtime = fakeRuntime([], (body) => ({ ok: true, sites: sites.changedSignInSites(["acme.test"], body as { add: string[] }) }));
  const creds = credentials(runtime);
  const ok = await creds.changeBrowserCredentialSites({ tenantId: "t", agentSlug: "ben", label: "acme", add: ["login.acme.test"] });
  assert.deepEqual(JSON.parse(JSON.stringify(ok)), { ok: true, sites: ["acme.test", "login.acme.test"] });
  assert.deepEqual(runtime.calls.at(-1), {
    path: "/admin/browser-signins/sites",
    method: "PUT",
    body: { agent: "ben", label: "acme", add: ["login.acme.test"], remove: [] },
  });

  const answers: [RuntimeHttpError, number][] = [
    [new RuntimeHttpError(404, '{"error":"no such sign-in"}'), 404],
    // An agent computer from before allowed sites has no such route.
    [new RuntimeHttpError(404, "Not Found"), 409],
    [new RuntimeHttpError(400, '{"error":"\\"x\\" is not a web address"}'), 422],
  ];
  for (const [error, status] of answers) {
    const failing = credentials(fakeRuntime([], () => { throw error; }));
    const result = await failing.changeBrowserCredentialSites({ tenantId: "t", agentSlug: "ben", label: "acme", add: ["x.test"] });
    assert.equal(result.ok ? 200 : result.status, status, error.bodyText);
  }
});

test("Settings → Keychain lists only the caller's own agents' sign-ins, with their sites", async () => {
  const runtime = fakeRuntime([
    { namespace: "browser", key: CRED, masked: "corr********************aple" },
    { namespace: "browser", key: META, value: JSON.stringify({ username: "ops@acme.test", site: "https://acme.test", sites: ["acme.test", "id.acme.test"] }) },
    { namespace: "browser", key: "BROWSER_CRED__KAI__PAYROLL", masked: "****" },
    { namespace: "browser", key: "BROWSER_META__KAI__PAYROLL", value: JSON.stringify({ username: "bob@payroll.test", site: "https://payroll.test", sites: ["payroll.test", "sso.secret-idp.test"] }) },
    // A sign-in from before the list, on the caller's own agent.
    { namespace: "browser", key: "BROWSER_CRED__BEN__OLD", masked: "****" },
    { namespace: "browser", key: "BROWSER_META__BEN__OLD", value: JSON.stringify({ site: "https://www.old.test/" }) },
  ]);
  const agents = [
    { id: "a1", slug: "ben", name: "Ben", owner_user_id: "alice", status: "active", run_visibility: "private" },
    { id: "a2", slug: "kai", name: "Kai", owner_user_id: "bob", status: "active", run_visibility: "public" },
  ];
  const admin = {
    from(table: string) {
      const rows = table === "agents" ? agents : [];
      const query = { select: () => query, eq: () => Promise.resolve({ data: rows, error: null }) };
      return query;
    },
  };
  const keychain = load<typeof import("./keychain")>("src/lib/connections/keychain.ts", {
    "server-only": {},
    "@/lib/agents/connection-scope": {
      canAccessAgentSignIns: (agent: { owner_user_id: string | null } | null, userId: string) =>
        Boolean(agent?.owner_user_id) && agent?.owner_user_id === userId,
    },
    "@/lib/connections/browser-credential-key": credentialKey,
    "@/lib/connections/browser-credentials": credentials(runtime),
    "@/lib/connections/browser-signin-sites": sites,
    "@/lib/api/runtime-secret-keys": runtimeSecretKeys,
    "@/lib/connections/shared-key-access": { loadChatAudiences: async () => new Map() },
    "@/lib/connections/shared-key-catalog": sharedKeyCatalog,
    "@/lib/runtime/client": { RuntimeHttpError, tenantRuntimeApi: runtime.tenantRuntimeApi },
    "@/lib/supabase/server": { supabaseAdmin: () => admin },
  });

  // Every role: the list is the owner's alone, as the sign-in is.
  const mine = await keychain.getWorkspaceKeychain({ tenantId: "t", userId: "alice" });
  assert.deepEqual(
    JSON.parse(JSON.stringify(mine.items.map((item) => [item.agentSlug, item.label, item.sites]))),
    [["ben", "ACME", ["acme.test", "id.acme.test"]], ["ben", "OLD", ["old.test"]]],
  );
  assert.doesNotMatch(JSON.stringify(mine), /payroll|secret-idp|bob@/);
  // A password shows dots, never any of its characters.
  assert.deepEqual(JSON.parse(JSON.stringify(mine.items.map((item) => item.hint))), ["••••••••", "••••••••"]);
  assert.doesNotMatch(JSON.stringify(mine), /corr|aple/);

  const someoneElse = await keychain.getWorkspaceKeychain({ tenantId: "t", userId: "carol" });
  assert.deepEqual(someoneElse.items.length, 0);
  assert.doesNotMatch(JSON.stringify(someoneElse), /acme|payroll|secret-idp|old\.test/);
});

test("the shared secrets listing never carries a sign-in or its sites", () => {
  const signIn = {
    namespace: "browser",
    key: "BROWSER_META__RINA__BANK",
    masked: "",
    value: JSON.stringify({ username: "hana@example.com", site: "https://bank.test", sites: ["bank.test", "sso.private-idp.test"] }),
  };
  const shared = { namespace: "llm", key: "OPENAI_API_KEY", masked: "abcd****wxyz", length: 20, updatedAt: "2026-12-11" };
  const visible = runtimeSecretKeys.memberVisibleRuntimeSecrets({
    secrets: [shared, signIn],
    namespaces: { llm: { secrets: [shared] }, browser: { secrets: [signIn] } },
  });
  assert.deepEqual(visible.secrets?.map((row) => row.key), ["OPENAI_API_KEY"]);
  assert.doesNotMatch(JSON.stringify(visible), /BROWSER|hana@|bank\.test|private-idp/);
});

test("an admin saving a shared key gets back the shared listing only, not everyone's sign-ins", async () => {
  const runtime = fakeRuntime([
    { namespace: "browser", key: "BROWSER_META__RINA__BANK", value: JSON.stringify({ username: "hana@example.com", sites: ["sso.private-idp.test"] }) },
  ]);
  const route = load<{ PUT: (req: Request, ctx: unknown) => Promise<Response> }>(
    "src/app/api/admin/tenants/[tenantId]/runtime-secrets/route.ts",
    {
      "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
      "@/lib/api/tenant-route-guard": {
        NO_STORE_HEADERS: {},
        jsonError: (message: string, status: number) => Response.json({ error: message }, { status }),
        requireTenantRuntime: async () => ({ ok: true, userId: "admin-user", role: "admin", isEmbedViewer: false }),
      },
      "@/lib/api/runtime-secret-keys": runtimeSecretKeys,
      "@/lib/runtime/client": { RuntimeHttpError, tenantRuntimeApi: runtime.tenantRuntimeApi },
      "@/lib/agents/connection-scope": { canManageAgentConnection: () => true },
      "@/lib/models/provider-key-format": { providerKeyValueError: () => null },
      "@/lib/supabase/server": { supabaseAdmin: () => assert.fail("no agent key in this save") },
    },
  );
  const res = await route.PUT(
    new Request("http://localhost/runtime-secrets", {
      method: "PUT",
      body: JSON.stringify({ namespace: "llm", patch: { OPENAI_API_KEY: "sk-test-value-0000000000" } }),
    }),
    { params: Promise.resolve({ tenantId: "t" }) },
  );
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.equal(JSON.parse(text).ok, true);
  assert.match(text, /OPENAI_API_KEY/);
  assert.doesNotMatch(text, /BROWSER|hana@|private-idp|sk-test-value/);
});
