import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import * as sites from "@/lib/connections/browser-signin-sites";

// The route that allows a website sign-in on a new site (the chat card's Allow
// and Settings → Keychain). It runs for real here, with the session, the agent
// lookup and the agent computer replaced by in-memory fakes; the owner check is
// the real rule (`canAccessAgentSignIns`: the agent's owner, whatever the role).
type Caller = { userId: string; role: "owner" | "admin" | "member"; isEmbedViewer?: boolean };

function fixture(caller: Caller | null, agent = { slug: "ben", owner_user_id: "alice" as string | null }) {
  const writes: unknown[] = [];
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/api/tenant-route-guard": {
      NO_STORE_HEADERS: { "Cache-Control": "no-store" },
      jsonError: (message: string, status: number) => Response.json({ error: message }, { status }),
      requireTenantMember: async (tenantId: string) => {
        assert.equal(tenantId, "tenant-1");
        if (!caller) return { ok: false, response: Response.json({ error: "unauthorized" }, { status: 401 }) };
        return { ok: true, tenantId, isEmbedViewer: false, ...caller };
      },
    },
    "@/lib/agents/connection-scope": {
      resolveConnectionAgent: async (_tenantId: string, slug: string) => (slug === agent.slug ? agent : null),
      canAccessAgentSignIns: (a: { owner_user_id: string | null } | null, userId: string) =>
        Boolean(a?.owner_user_id) && a?.owner_user_id === userId,
    },
    "@/lib/connections/browser-credentials": {
      changeBrowserCredentialSites: async (input: { add?: string[]; remove?: string[] }) => {
        writes.push(JSON.parse(JSON.stringify(input)));
        return { ok: true, sites: sites.changedSignInSites(["portal.example.jp"], input) };
      },
    },
    "@/lib/connections/browser-signin-sites": sites,
  };
  const source = readFileSync("src/app/api/admin/tenants/[tenantId]/keychain/sites/route.ts", "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports: Record<string, (req: Request, ctx: unknown) => Promise<Response>> = {};
  runInNewContext(compiled.outputText, {
    exports,
    require(id: string) {
      assert.ok(id in modules, `Unexpected route dependency: ${id}`);
      return modules[id];
    },
  });
  const post = (body: Record<string, unknown>) =>
    exports.POST(
      new Request("http://localhost/api/admin/tenants/tenant-1/keychain/sites", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      }),
      { params: Promise.resolve({ tenantId: "tenant-1" }) },
    );
  return { writes, post };
}

const ALLOW = { agentSlug: "ben", label: "Acme bank", action: "allow", site: "https://www.Login.Acme.example/signin" };

test("the agent's owner allows a site: the host is written to the sign-in's list", async () => {
  const f = fixture({ userId: "alice", role: "member" });
  const res = await f.post(ALLOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    ok: true,
    label: "Acme bank",
    sites: ["portal.example.jp", "login.acme.example"],
  });
  assert.deepEqual(f.writes, [{ tenantId: "tenant-1", agentSlug: "ben", label: "Acme bank", add: ["login.acme.example"] }]);
});

test("the owner removes a site from the list", async () => {
  const f = fixture({ userId: "alice", role: "owner" });
  const res = await f.post({ ...ALLOW, action: "remove", site: "portal.example.jp" });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).sites, []);
  assert.deepEqual(f.writes, [{ tenantId: "tenant-1", agentSlug: "ben", label: "Acme bank", remove: ["portal.example.jp"] }]);
});

test("nobody but the agent's owner can allow a site: not an admin, a member or an embed visitor", async () => {
  const refused: Caller[] = [
    { userId: "bob", role: "owner" },
    { userId: "bob", role: "admin" },
    { userId: "carol", role: "member" },
    // An embed visitor is refused even if the agent row named them its owner.
    { userId: "alice", role: "member", isEmbedViewer: true },
  ];
  for (const caller of refused) {
    const f = fixture(caller);
    const res = await f.post(ALLOW);
    assert.equal(res.status, 403, `${caller.role} ${caller.userId} embed=${Boolean(caller.isEmbedViewer)}`);
    assert.deepEqual(f.writes, []);
  }
});

test("an ownerless agent's sign-ins can't be allowed anywhere by anyone", async () => {
  const f = fixture({ userId: "alice", role: "owner" }, { slug: "ben", owner_user_id: null });
  assert.equal((await f.post(ALLOW)).status, 403);
  assert.deepEqual(f.writes, []);
});

test("a signed-out request and an unknown agent write nothing", async () => {
  const signedOut = fixture(null);
  assert.equal((await signedOut.post(ALLOW)).status, 401);
  const unknown = fixture({ userId: "alice", role: "member" });
  assert.equal((await unknown.post({ ...ALLOW, agentSlug: "someone-else" })).status, 404);
  assert.deepEqual([...signedOut.writes, ...unknown.writes], []);
});

test("only a web address can be allowed, and every field is required", async () => {
  const f = fixture({ userId: "alice", role: "member" });
  for (const site of ["Acme bank", "javascript:alert(1)", "mailto:a@b.example", "file:///etc/passwd", "  "]) {
    const res = await f.post({ ...ALLOW, site });
    assert.equal(res.status, 422, site);
  }
  for (const missing of ["agentSlug", "label", "action", "site"]) {
    const body: Record<string, unknown> = { ...ALLOW };
    delete body[missing];
    assert.equal((await f.post(body)).status, 400, missing);
  }
  assert.equal((await f.post({ ...ALLOW, action: "allow-everywhere" })).status, 400);
  assert.deepEqual(f.writes, []);
});
