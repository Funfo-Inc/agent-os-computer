import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { NextRequest } from "next/server";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});
const ROLES = ["owner", "admin", "member"] as const;
let role: (typeof ROLES)[number] = "admin";
let shared = false;
let runtimeAuthorized = true;
const fetched: string[] = [];
const rows = [
  { id: "own", tenant_id: "tenant", parent_id: null, owner_user_id: "bob", kind: "file", filename: "own.txt", r2_key: "own", status: "ready", trashed_at: null, onboarding_id: null },
  { id: "folder", tenant_id: "tenant", parent_id: null, owner_user_id: "alice", kind: "folder", filename: "personal", r2_key: null, status: "ready", trashed_at: null, onboarding_id: null },
  { id: "other", tenant_id: "tenant", parent_id: "folder", owner_user_id: "alice", kind: "file", filename: "private.txt", r2_key: "private", status: "ready", trashed_at: null, onboarding_id: null },
];
const db = {
  auth: { admin: { getUserById: async () => ({ data: { user: { email: "alice@example.com" } } }) } },
  from(table: string) {
    let matches: Record<string, unknown>[] = table === "drive_objects" ? rows : table === "tenant_members"
      ? [{ tenant_id: "tenant", user_id: "bob", role }]
      : shared ? [{ object_id: "folder", user_id: "bob", "drive_objects.kind": "folder", "drive_objects.trashed_at": null }] : [];
    const query = {
      select: () => query, order: () => query, or: () => query,
      eq: (key: string, value: unknown) => { matches = matches.filter((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => query.eq(key, value),
      in: (key: string, values: unknown[]) => { matches = matches.filter((row) => values.includes(row[key])); return query; },
      maybeSingle: async () => ({ data: matches[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: matches, error: null }).then(resolve),
    };
    return query;
  },
};
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../api/current-tenant", { currentTenant: async () => ({ ok: true, tenantId: "tenant", userId: "bob", role }) });
stub("../api/runtime-route-auth", { isRuntimeRequestAuthorized: async () => runtimeAuthorized });
stub("../r2/client", {
  presignGet: async (key: string) => { fetched.push(key); return `https://example.com/${key}`; },
  getObject: async (key: string) => { fetched.push(key); return new Response("file bytes"); },
});
const req = (path = "", body?: object) => new NextRequest(`https://example.com/api/drive/objects${path}`, body ? { method: "POST", body: JSON.stringify(body) } : undefined);

test("owner/admin roles cannot bypass Drive listing, metadata, preview, download, ZIP, or agent downloads", async () => {
  const listing = await import("../../app/api/drive/objects/route");
  const metadata = await import("../../app/api/drive/objects/[objectId]/route");
  const preview = await import("../../app/api/drive/objects/[objectId]/preview/route");
  const download = await import("../../app/api/drive/objects/[objectId]/download/route");
  const zip = await import("../../app/api/drive/objects/download-zip/route");
  const agentDownload = await import("../../app/api/runtime/drive/download/route");
  for (role of ROLES) {
    shared = false; fetched.length = 0;
    const root = await (await listing.GET(req())).json();
    assert.deepEqual(root.rows.map((row: { id: string }) => row.id), ["own"]);
    assert.equal((await listing.GET(req("?parentId=folder"))).status, 404);
    for (const route of [metadata, preview, download]) {
      assert.equal((await route.GET(req(), { params: Promise.resolve({ objectId: "other" }) })).status, 404);
    }
    assert.equal((await zip.POST(req("/download-zip", { objectIds: ["other"] }))).status, 404);
    assert.equal((await agentDownload.POST(req("", { tenantId: "tenant", actingUserId: "bob", objectId: "other" }))).status, 404);
    assert.deepEqual(fetched, [], "denied calls never sign or fetch bytes");
    const mixed = await zip.POST(req("/download-zip", { objectIds: ["own", "other"] }));
    await mixed.arrayBuffer();
    assert.deepEqual(fetched, ["own"]);

    shared = true;
    const folder = await (await listing.GET(req("?parentId=folder"))).json();
    assert.equal(folder.folderWritable, false);
    assert.deepEqual(folder.rows.map((row: { id: string }) => row.id), ["other"]);
    assert.equal((await download.GET(req(), { params: Promise.resolve({ objectId: "other" }) })).status, 200);
    assert.equal((await agentDownload.POST(req("", { tenantId: "tenant", actingUserId: "bob", objectId: "other" }))).status, 200);
  }
  runtimeAuthorized = false;
  assert.equal((await agentDownload.POST(req("", { tenantId: "tenant", actingUserId: "bob", objectId: "own" }))).status, 401);
});
