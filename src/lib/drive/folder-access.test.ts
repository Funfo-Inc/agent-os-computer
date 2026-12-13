import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { resolveReadAccess } from "./folder-access";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = {
  id: guard,
  filename: guard,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

type Row = Record<string, unknown>;
function database(options: { shared?: boolean; onboarding?: boolean; trashed?: boolean; error?: boolean } = {}) {
  const rows: Row[] = [
    { id: "file", tenant_id: "tenant", owner_user_id: "alice", parent_id: "shared", kind: "file", onboarding_id: options.onboarding ? "tour" : null, trashed_at: options.trashed ? "today" : null },
    { id: "shared", tenant_id: "tenant", owner_user_id: "alice", parent_id: "private-parent", kind: "folder", trashed_at: null },
    { id: "private-parent", tenant_id: "tenant", owner_user_id: "alice", parent_id: null, kind: "folder", trashed_at: null },
  ];
  const tables: string[] = [];
  const client = {
    from(table: string) {
      tables.push(table);
      let matches = table === "drive_objects" ? rows : options.shared ? [{ object_id: "shared", user_id: "bob", "drive_objects.kind": "folder", "drive_objects.trashed_at": null }] : [];
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { matches = matches.filter((row) => row[key] === value); return query; },
        in: (key: string, values: unknown[]) => { matches = matches.filter((row) => values.includes(row[key])); return query; },
        is: (key: string, value: unknown) => query.eq(key, value),
        maybeSingle: async () => ({ data: matches[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: matches, error: options.error ? { message: "database unavailable" } : null }).then(resolve),
      };
      return query;
    },
  } as unknown as Parameters<typeof resolveReadAccess>[0];
  return { client, tables };
}

test("private Drive files need ownership or an explicit share", async () => {
  const { resolveReadAccess } = await import("./folder-access");
  const input = { tenantId: "tenant", userId: "bob", objectId: "file" };
  assert.deepEqual(await resolveReadAccess(database().client, input), { ok: false, status: 404, error: "object not found" });
  // Even a stale JavaScript caller sending the removed bypass cannot grant access.
  assert.equal((await resolveReadAccess(database().client, { ...input, ...{ canViewAllFiles: true } })).ok, false);
  const shared = await resolveReadAccess(database({ shared: true }).client, input);
  assert.equal(shared.ok, true);
  if (shared.ok) {
    assert.equal(shared.access.role, "viewer");
    assert.equal(shared.access.sharedRootId, "shared");
  }
});

test("onboarding and trashed files never inherit shares", async () => {
  const { resolveReadAccess } = await import("./folder-access");
  for (const options of [{ onboarding: true }, { trashed: true }]) {
    const { client, tables } = database({ shared: true, ...options });
    assert.equal((await resolveReadAccess(client, { tenantId: "tenant", userId: "bob", objectId: "file" })).ok, false);
    assert.deepEqual(tables, ["drive_objects"]);
    const owner = await resolveReadAccess(client, { tenantId: "tenant", userId: "alice", objectId: "file" });
    assert.equal(owner.ok, true);
    if (owner.ok) assert.equal(owner.access.role, "owner");
  }
});

test("a shared breadcrumb never reveals its private ancestors", async () => {
  const { getReadableBreadcrumb } = await import("./folder-access");
  const chain = await getReadableBreadcrumb(database({ shared: true }).client, { tenantId: "tenant", objectId: "file", sharedRootId: "shared" });
  assert.deepEqual(chain.map((row) => row.id), ["shared", "file"]);
});

test("another tenant and failed sharing lookups cannot grant access", async () => {
  const { resolveReadAccess } = await import("./folder-access");
  assert.equal((await resolveReadAccess(database({ shared: true }).client, { tenantId: "elsewhere", userId: "bob", objectId: "file" })).ok, false);
  const result = await resolveReadAccess(database({ error: true }).client, { tenantId: "tenant", userId: "bob", objectId: "file" });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 500);
});
