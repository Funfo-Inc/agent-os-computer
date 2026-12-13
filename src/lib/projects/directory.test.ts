import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

type Row = Record<string, unknown>;
const agent = (id: string, visibility: string | null = "public", owner = "someone-else") => ({
  id, slug: id, name: id, description: null, status: "idle", tenant_id: "tenant",
  run_visibility: visibility, owner_user_id: owner,
});
let tables: Record<string, Row[]>;
let reads: string[];
let failGrants: boolean;
const admin = {
  from(table: string) {
    reads.push(table);
    let rows = tables[table] ?? [];
    let single = false;
    const query = {
      select: () => query,
      eq(key: string, value: unknown) { rows = rows.filter((row) => row[key] === value); return query; },
      in(key: string, values: unknown[]) { rows = rows.filter((row) => values.includes(row[key])); return query; },
      order: () => query,
      maybeSingle() { single = true; return query; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        const result = failGrants && table === "agent_members"
          ? Promise.reject(new Error("unavailable"))
          : Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null });
        return result.then(resolve, reject);
      },
    };
    return query;
  },
  auth: { admin: { getUserById: async () => ({ data: { user: { user_metadata: { name: "Reader" } } } }) } },
};
stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => admin });
const { loadProjectDirectory, runnableMentionAgents, directoryNameMap } = require("./directory") as typeof import("./directory");
const { filterRunnableAgents } = require("../agents/run-access") as typeof import("../agents/run-access");
const db = admin as unknown as Parameters<typeof loadProjectDirectory>[0];

beforeEach(() => {
  const agents = [
    agent("public"), agent("legacy", null), agent("mine", "private", "reader"),
    agent("granted", "private"), agent("private", "private"), agent("admins", "admins"),
    { ...agent("deleted"), status: "deleted" },
    { ...agent("foreign"), tenant_id: "other-tenant" },
  ];
  tables = {
    agents,
    project_members: [...agents, agent("missing")].map((a) => ({
      tenant_id: "tenant", project_id: "project", member_kind: "agent", agent_slug: a.slug, role: "contributor",
    })),
    agent_members: [
      { tenant_id: "tenant", user_id: "reader", agent_id: "granted" },
      { tenant_id: "tenant", user_id: "other-user", agent_id: "private" },
      { tenant_id: "other-tenant", user_id: "reader", agent_id: "private" },
    ],
    tenant_members: [{ tenant_id: "tenant", user_id: "reader", role: "admin" }],
  };
  reads = [];
  failGrants = false;
});

test("mentionable roster checks ownership and grants in bulk without exposing access fields", async () => {
  const result = await loadProjectDirectory(db, "tenant", "project", { userId: "reader", tenantRole: "member" });
  assert.deepEqual(result.agents.map((a) => a.slug), ["public", "legacy", "mine", "granted"]);
  assert.deepEqual(reads, ["project_members", "agents", "agent_members"]);
  for (const a of result.agents) {
    assert.deepEqual(Object.keys(a).sort(), ["agentId", "slug", "name", "description", "role"].sort());
  }
});

test("admin access allows admin-tier agents but never someone else's private agent", async () => {
  const result = await loadProjectDirectory(db, "tenant", "project", { userId: "reader", tenantRole: "admin" });
  assert.deepEqual(result.agents.map((a) => a.slug), ["public", "legacy", "mine", "granted", "admins"]);
  assert.ok(!reads.includes("tenant_members"), "reuse the authenticated caller's role");
});

test("historical mentions keep private agent names, but no deleted, missing or foreign agents", async () => {
  const result = await loadProjectDirectory(db, "tenant", "project");
  assert.deepEqual(result.agents.map((a) => a.slug), ["public", "legacy", "mine", "granted", "private", "admins"]);
  assert.equal(directoryNameMap(result).get("agent:private"), "private");
  assert.deepEqual(reads, ["project_members", "agents"]);
});

test("the send-path gate batches agent lookups and resolves an unknown caller role once", async () => {
  const directory = await loadProjectDirectory(db, "tenant", "project");
  reads = [];
  const unknown = { agentId: "unknown", slug: "unknown", name: "Unknown", description: null, role: "contributor" };
  const allowed = await runnableMentionAgents([...directory.agents, unknown], "tenant", "reader");
  assert.deepEqual(allowed.map((a) => a.slug), ["public", "legacy", "mine", "granted", "admins"]);
  assert.deepEqual(reads, ["agents", "agent_members", "tenant_members"]);
});

test("failed grant lookup denies restricted agents while preserving public and owner access", async () => {
  failGrants = true;
  const result = await loadProjectDirectory(db, "tenant", "project", { userId: "reader", tenantRole: "member" });
  assert.deepEqual(result.agents.map((a) => a.slug), ["public", "legacy", "mine"]);
});

test("a public or owned roster needs no permission queries, regardless of size", async () => {
  const agents = Array.from({ length: 100 }, (_, i) => agent(String(i), "private", "reader"));
  assert.equal((await filterRunnableAgents(agents, "tenant", "reader", "member")).length, 100);
  assert.deepEqual(reads, []);
  assert.deepEqual(await runnableMentionAgents([], "tenant", "reader"), []);
  assert.deepEqual(reads, []);
});
