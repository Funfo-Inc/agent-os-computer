import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

let local: boolean;
let role: "owner" | "admin" | "member" | null;
let asked: { action: string; pass: string; input: unknown }[];

stub("server-only", {});
stub("../../../../lib/local-edition", {
  isLocalEdition: () => local,
  localRuntimeTarget: () => (local ? { tenantId: "tenant", url: "http://computer", secret: "s" } : null),
});
stub("../../../../lib/api/tenant-route-guard", {
  requireTenantMember: async (tenantId: string, requiredRole: string) => {
    assert.equal(tenantId, "tenant");
    if (!role) return { ok: false, response: Response.json({ error: "unauthenticated" }, { status: 401 }) };
    if (requiredRole === "owner" && role !== "owner") {
      return { ok: false, response: Response.json({ error: "forbidden" }, { status: 403 }) };
    }
    return { ok: true, role, userId: "user" };
  },
});
stub("../../../../lib/local/mac-folders", {
  REMOTE_PASS_COOKIE: "agent_os_remote",
  askMacFolders: async (action: string, pass: string, input?: unknown) => {
    asked.push({ action, pass, input: input ?? {} });
    return { ok: true, agents: {} };
  },
});

const route = require("./route") as typeof import("./route");

const PASS = "4102444800.bc5a51a815d3bf3a074cdde2a12920e3085a74e9";

function post(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://mac-abc.agent-os.link/api/local/mac-folders", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { host: "mac-abc.agent-os.link", "sec-fetch-site": "same-origin", cookie: `sb-127-auth-token=x; agent_os_remote=${PASS}`, ...headers },
  });
}

beforeEach(() => {
  local = true;
  role = "owner";
  asked = [];
});

test("only the Mac app answers", async () => {
  local = false;
  assert.equal((await route.POST(post({ action: "list" }))).status, 404);
  assert.deepEqual(asked, []);
});

test("only the owner, and only from the app's own page", async () => {
  role = "member";
  assert.equal((await route.POST(post({ action: "list" }))).status, 403);
  role = null;
  assert.equal((await route.POST(post({ action: "list" }))).status, 401);
  role = "owner";
  // Another site's page, or a file opened in a sandbox (no origin of its own).
  assert.equal((await route.POST(post({ action: "add", agent: "codex", folder: "/Users/me/x" }, { "sec-fetch-site": "cross-site" }))).status, 403);
  assert.equal((await route.POST(post({ action: "list" }, { "sec-fetch-site": "same-site" }))).status, 403);
  // A browser that does not say where it is: its Origin must be this address.
  const bare = (origin: string) => new NextRequest("http://mac-abc.agent-os.link/api/local/mac-folders", {
    method: "POST", body: JSON.stringify({ action: "list" }),
    headers: { host: "mac-abc.agent-os.link", origin, cookie: `agent_os_remote=${PASS}` },
  });
  assert.equal((await route.POST(bare("https://evil.example"))).status, 403);
  assert.equal((await route.POST(bare("null"))).status, 403);
  assert.equal((await route.POST(bare("https://mac-abc.agent-os.link"))).status, 200);
  assert.equal(asked.length, 1);
});

test("without the entrance's pass there is nothing to ask the Mac", async () => {
  const response = await route.POST(post({ action: "list" }, { cookie: "sb-127-auth-token=x" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: false, code: "no_pass" });
  assert.deepEqual(asked, []);
});

test("the pass goes to the Mac app as the browser sent it, with what was asked", async () => {
  await route.POST(post({ action: "list" }));
  await route.POST(post({ action: "browse", path: "~/Dev", hidden: true }));
  await route.POST(post({ action: "browse" }));
  await route.POST(post({ action: "add", agent: "codex-34fbb13b", folder: "/Users/me/Dev/app" }));
  await route.POST(post({ action: "remove", agent: "codex-34fbb13b", folder: "/Users/me/Dev/app" }));
  assert.deepEqual(asked, [
    { action: "list", pass: PASS, input: {} },
    { action: "browse", pass: PASS, input: { path: "~/Dev", hidden: true } },
    { action: "browse", pass: PASS, input: { hidden: false } },
    { action: "add", pass: PASS, input: { agent: "codex-34fbb13b", folder: "/Users/me/Dev/app" } },
    { action: "remove", pass: PASS, input: { agent: "codex-34fbb13b", folder: "/Users/me/Dev/app" } },
  ]);
});

test("what is not an action, an agent or a folder is refused before the Mac is asked", async () => {
  assert.equal((await route.POST(post({ action: "delete" }))).status, 400);
  assert.equal((await route.POST(post({ action: "add", agent: "../x", folder: "/Users/me/app" }))).status, 400);
  assert.equal((await route.POST(post({ action: "add", agent: "codex", folder: "Dev/app" }))).status, 400);
  assert.equal((await route.POST(post({ action: "add", agent: "codex", folder: "/Users/me/<app>" }))).status, 400);
  assert.equal((await route.POST(post({ action: "remove", agent: "codex" }))).status, 400);
  assert.deepEqual(asked, []);
});
