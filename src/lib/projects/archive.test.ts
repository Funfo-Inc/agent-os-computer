import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let writes: string[];
let syncs: Array<{ tenantId: string; projectId: string; archived: boolean }>;
let canManage: boolean;
const tenant = { ok: true, tenantId: "tenant", userId: "owner", role: "owner" };
const admin = {
  from(table: string) {
    let rows = tables[table];
    let patch: Row | undefined;
    let single = false;
    const query = {
      select: () => query,
      update(value: Row) { patch = value; return query; },
      eq(key: string, value: unknown) { rows = rows.filter(row => row[key] === value); return query; },
      single() { single = true; return query; },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        if (patch) {
          writes.push(table);
          for (const row of rows) Object.assign(row, patch);
        }
        return Promise.resolve({ data: single ? rows[0] : rows, count: rows.length, error: null }).then(resolve, reject);
      },
    };
    return query;
  },
};
stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => admin });
stub("../api/current-tenant", { currentTenant: async () => tenant });
stub("../api/projects", {
  NO_STORE: { "Cache-Control": "no-store" },
  resolveProjectAccess: async () => canManage
    ? { ok: true, access: { tenantId: tenant.tenantId } }
    : { ok: false, response: Response.json({ error: "insufficient role" }, { status: 403 }) },
  projectCapabilitiesForUser: async () => ({ canRead: true, canManage }),
});
stub("../api/project-membership", {
  syncProjectAgentMembers: async (tenantId: string, projectId: string) => {
    const project = tables.task_projects.find(row => row.tenant_id === tenantId && row.id === projectId);
    syncs.push({ tenantId, projectId, archived: Boolean(project?.archived_at) });
  },
});
stub("../runtime/client", {});
const projectRoute = require("../../app/api/projects/[id]/route") as typeof import("../../app/api/projects/[id]/route");
const legacyRoute = require("../../app/api/tasks/projects/[projectId]/route") as typeof import("../../app/api/tasks/projects/[projectId]/route");
const endpoints = [
  { name: "project settings", patch: (request: NextRequest) => projectRoute.PATCH(request, { params: Promise.resolve({ id: "project" }) }) },
  { name: "task board", patch: (request: NextRequest) => legacyRoute.PATCH(request, { params: Promise.resolve({ projectId: "project" }) }) },
];
function request(body: Row) {
  return new NextRequest("http://localhost/api/projects/project", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  tables = {
    task_projects: [
      { id: "project", tenant_id: "tenant", name: "Project", archived_at: null },
      { id: "other", tenant_id: "tenant", name: "Other project", archived_at: null },
    ],
    task_tickets: [
      { id: "pending", tenant_id: "tenant", project_id: "project", status: "todo", cron: "0 9 * * *" },
      { id: "finished", tenant_id: "tenant", project_id: "project", status: "done" },
      { id: "unfiled", tenant_id: "tenant", project_id: null, status: "todo" },
      { id: "other-project", tenant_id: "tenant", project_id: "other", status: "todo" },
      { id: "other-tenant", tenant_id: "other-tenant", project_id: "foreign", status: "todo" },
    ],
  };
  writes = [];
  syncs = [];
  canManage = true;
});

for (const endpoint of endpoints) {
  test(`${endpoint.name}: archive and restore preserve tasks and resync agent access`, async () => {
    const originalTasks = structuredClone(tables.task_tickets);
    for (const archived of [true, true, false]) {
      const response = await endpoint.patch(request({ archived }));
      assert.equal(response.status, 200);
      const { project } = await response.json();
      assert.equal(Boolean(project.archived_at), archived);
      if (endpoint.name === "task board") assert.equal(project.ticket_count, 2);
      assert.deepEqual(tables.task_tickets, originalTasks);
      assert.equal(tables.task_projects[1].archived_at, null);
    }
    assert.deepEqual(writes, ["task_projects", "task_projects", "task_projects"]);
    assert.deepEqual(syncs.map(sync => sync.archived), [true, true, false]);
    assert.ok(syncs.every(sync => sync.tenantId === "tenant" && sync.projectId === "project"));
  });

  test(`${endpoint.name}: denied archive requests leave project and tasks unchanged`, async () => {
    canManage = false;
    const original = structuredClone(tables);
    assert.equal((await endpoint.patch(request({ archived: true }))).status, 403);
    assert.deepEqual(tables, original);
    assert.deepEqual(writes, []);
    assert.deepEqual(syncs, []);
  });
}

test("legacy archived_at requests also preserve task associations", async () => {
  const originalTasks = structuredClone(tables.task_tickets);
  for (const archived_at of ["2026-10-10T13:00:00.000Z", null]) {
    const response = await endpoints[1].patch(request({ archived_at }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).project.archived_at, archived_at);
    assert.deepEqual(tables.task_tickets, originalTasks);
  }
  assert.deepEqual(syncs.map(sync => sync.archived), [true, false]);
});
