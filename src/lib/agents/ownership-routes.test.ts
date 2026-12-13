import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

import * as permissions from "./edit-access";

// Run the actual route handlers with in-memory IO. No session, database, or
// notification is touched; the conditional update applies its real filters.
function fixture({
  caller = "bob",
  role = "admin",
  owner = "alice" as string | null,
  visibility = "private",
  ownerBeforeWrite,
  purgeFails = false,
}: {
  caller?: string;
  role?: "owner" | "admin" | "member";
  owner?: string | null;
  visibility?: string;
  ownerBeforeWrite?: string;
  purgeFails?: boolean;
} = {}) {
  const agent = {
    id: "agent-id", slug: "shared-agent", name: "Shared agent", tenant_id: "tenant-id",
    owner_user_id: owner, run_visibility: visibility, cloneable: false,
  };
  const effects = { writes: 0, grants: 0, notifications: 0 };
  // Sign-in purges, with who owned the agent at the time — the purge must run
  // while the outgoing owner still holds it, before the ownership write.
  const purges: { slug: string; ownerAtPurge: string | null }[] = [];
  const admin = {
    from(table: string) {
      const filters = new Map<string, unknown>();
      let patch: Record<string, unknown> | undefined;
      const execute = () => {
        if (table === "agents") {
          if (patch && ownerBeforeWrite) agent.owner_user_id = ownerBeforeWrite;
          const matches = [...filters].every(([key, value]) => agent[key as keyof typeof agent] === value);
          if (!matches) return { data: null, error: null };
          if (patch) { Object.assign(agent, patch); effects.writes++; }
          return { data: { ...agent }, error: null };
        }
        if (table === "tenant_members") {
          const id = filters.get("user_id");
          return { data: ["alice", "bob", "carol"].includes(String(id)) ? { user_id: id } : null, error: null };
        }
        assert.equal(table, "agent_members");
        return { data: [{ user_id: "bob", role: "editor" }], error: null };
      };
      const query = {
        select() { return query; },
        eq(key: string, value: unknown) { filters.set(key, value); return query; },
        update(value: Record<string, unknown>) { patch = value; return query; },
        maybeSingle: async () => execute(),
        upsert: async () => { effects.grants++; return { error: null }; },
        then(resolve: (value: ReturnType<typeof execute>) => unknown) { return Promise.resolve(execute()).then(resolve); },
      };
      return query;
    },
  };
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/agents/edit-access": permissions,
    "@/lib/api/current-tenant": { currentTenant: async () => ({ ok: true, tenantId: "tenant-id", userId: caller, role }) },
    "@/lib/supabase/server": { supabaseAdmin: () => admin },
    "@/lib/agents/share-notifications": { notifyAgentOwnerChanged: async () => { effects.notifications++; } },
    "@/lib/api/group-membership": { scheduleAgentGroupSync: () => {} },
    "@/lib/feed/members": { onboardingAgentIsProtected: async () => false },
    "@/lib/connections/shared-key-access": {
      forgetAgentSharedKeyAccess: async () => undefined,
    },
    "@/lib/connections/browser-credentials": {
      purgeAgentBrowserCredentials: async ({ agentSlug }: { agentSlug: string }) => {
        if (purgeFails) throw new Error("agent computer unreachable");
        purges.push({ slug: agentSlug, ownerAtPurge: agent.owner_user_id });
        return { purged: 2 };
      },
    },
  };
  type Handler = (request: Request, context: { params: Promise<{ agentId: string }> }) => Promise<Response>;
  function route(name: "owner" | "access") {
    const source = readFileSync(`src/app/api/agents/[agentId]/${name}/route.ts`, "utf8");
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const exports: Record<string, Handler> = {};
    runInNewContext(compiled.outputText, {
      exports,
      require(id: string) {
        assert.ok(id in modules, `Unexpected route dependency: ${id}`);
        return modules[id];
      },
    });
    return exports;
  }
  const context = { params: Promise.resolve({ agentId: agent.slug }) };
  return {
    agent, effects, purges,
    access: () => route("access").GET(new Request("http://localhost/access"), context),
    transfer: (ownerUserId = "carol") => route("owner").PUT(new Request("http://localhost/owner", {
      method: "PUT", body: JSON.stringify({ ownerUserId }), headers: { "Content-Type": "application/json" },
    }), context),
  };
}

test("shared editors cannot transfer a private agent, including tenant admins and owners", async () => {
  for (const role of ["member", "admin", "owner"] as const) {
    const f = fixture({ role });
    const access = await (await f.access()).json();
    assert.equal(access.can_manage, false);
    assert.equal(access.can_reassign, false);
    assert.equal((await f.transfer()).status, 403);
    assert.equal(f.agent.owner_user_id, "alice");
    assert.deepEqual(f.effects, { writes: 0, grants: 0, notifications: 0 });
    // A refused transfer never touches the owner's sign-ins.
    assert.deepEqual(f.purges, []);
  }
});

test("managing public access does not authorize an admin to transfer ownership", async () => {
  const f = fixture({ visibility: "public" });
  const access = await (await f.access()).json();
  assert.equal(access.can_manage, true);
  assert.equal(access.can_reassign, false);
  assert.equal((await f.transfer()).status, 403);
  assert.equal(f.effects.writes, 0);
});

test("the current owner can transfer to another member and retain editor access", async () => {
  const f = fixture({ caller: "alice", role: "member", visibility: "public" });
  assert.equal((await (await f.access()).json()).can_reassign, true);
  assert.equal((await f.transfer()).status, 200);
  assert.equal(f.agent.owner_user_id, "carol");
  assert.equal(f.agent.run_visibility, "private");
  assert.deepEqual(f.effects, { writes: 1, grants: 1, notifications: 1 });
  assert.equal((await (await f.access()).json()).can_reassign, false);
  assert.equal((await f.transfer("bob")).status, 403);
  assert.equal(f.effects.writes, 1);
});

test("a transfer deletes the agent's saved sign-ins instead of handing them over", async () => {
  const f = fixture({ caller: "alice", role: "member" });
  assert.equal((await f.transfer()).status, 200);
  assert.equal(f.agent.owner_user_id, "carol");
  assert.deepEqual(f.purges, [{ slug: "shared-agent", ownerAtPurge: "alice" }]);
});

test("a failed sign-in purge stops the transfer", async () => {
  const f = fixture({ caller: "alice", role: "member", purgeFails: true });
  assert.equal((await f.transfer()).status, 502);
  assert.equal(f.agent.owner_user_id, "alice");
  assert.deepEqual(f.effects, { writes: 0, grants: 0, notifications: 0 });
});

test("a stale owner request cannot overwrite an intervening ownership transfer", async () => {
  const f = fixture({ caller: "alice", ownerBeforeWrite: "bob" });
  assert.equal((await f.transfer()).status, 403);
  assert.equal(f.agent.owner_user_id, "bob");
  assert.deepEqual(f.effects, { writes: 0, grants: 0, notifications: 0 });
});

test("ownerless agents cannot be claimed through the transfer endpoint", async () => {
  const f = fixture({ owner: null, role: "owner" });
  assert.equal((await (await f.access()).json()).can_reassign, false);
  assert.equal((await f.transfer()).status, 403);
  assert.equal(f.effects.writes, 0);
});

test("ownership cannot be transferred to someone outside the agent computer", async () => {
  const f = fixture({ caller: "alice" });
  assert.equal((await f.transfer("outsider")).status, 400);
  assert.deepEqual(f.effects, { writes: 0, grants: 0, notifications: 0 });
});
