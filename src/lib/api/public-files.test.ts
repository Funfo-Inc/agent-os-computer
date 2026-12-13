import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";
import { canPublishFilePath, normalizePublicationPath, publicFileHeaders } from "./public-files-helpers";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});
type Row = Record<string, unknown>;
let rows: Row[] = [];
let allowed = true;
let authenticated = true;
let usedBytes: number | null = 0;
let size = 120;
let failCommit = false;
let failWrite = false;
let wrongStoredSize = false;
let missingHeadLength = false;
let wrongListingKey = false;
const listingReads: string[] = [];
let afterCommit: (() => void) | undefined;
const removed: string[] = [];
const reads: unknown[] = [];
const byteReads: string[] = [];
const publisherLookups: string[] = [];
let publisherMetadata: Record<string, unknown> | null = {};
let publisherLookupFailure: "error" | "throw" | null = null;
const tenant = { ok: true as const, tenantId: "tenant", userId: "me", userEmail: "me@example.com", role: "member" as const };
const source = { agent: "my-agent", path: "users/me/workspace/thread/Report with spaces.html" };
const db = {
  auth: { admin: { getUserById: async (id: string) => {
    publisherLookups.push(id);
    if (publisherLookupFailure === "throw") throw new Error("profile unavailable");
    return {
      data: { user: publisherMetadata === null ? null : { email: "private@example.com", user_metadata: publisherMetadata } },
      error: publisherLookupFailure === "error" ? new Error("profile unavailable") : null,
    };
  } } },
  from() {
    const filters: [string, unknown][] = [];
    let operation = "read";
    let values: Row = {};
    const result = () => {
      const matches = rows.filter(row => filters.every(([key, value]) => row[key] === value));
      if (operation !== "read" && failWrite) return { data: null, error: { code: "XX000" } };
      if (operation === "insert") {
        if (rows.some(row => ["tenant_id", "owner_user_id", "agent_slug", "path"].every(key => row[key] === values[key]))) return { data: null, error: { code: "23505" } };
        const row = { ...values, id: String(rows.length + 1), created_at: new Date().toISOString() }; rows.push(row);
        return { data: { ...row }, error: null };
      }
      if (operation === "update") matches.forEach(row => Object.assign(row, values));
      if (operation === "delete") rows = rows.filter(row => !matches.includes(row));
      // Real clients get a value snapshot, not a mutable alias into our fake DB.
      return { data: matches[0] ? { ...matches[0] } : null, error: null };
    };
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      is: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      insert: (value: Row) => { operation = "insert"; values = value; return query; },
      update: (value: Row) => { operation = "update"; values = value; return query; },
      delete: () => { operation = "delete"; return query; },
      maybeSingle: async () => result(), single: async () => result(),
    };
    return query;
  },
};
stub("../supabase/server", { supabaseAdmin: () => db });
stub("./current-tenant", { currentTenant: async () => authenticated ? tenant : { ok: false, status: 401, error: "unauthenticated" } });
stub("./workspace-file-access", { resolveWorkspaceAccess: async () => allowed
  ? { ok: true, scope: "own", segments: new Set(["me", "me_example.com"]) }
  : { ok: false, status: 404, error: "agent not found" } });
stub("../storage/cloud-usage", { loadCloudStorage: async () => ({ usedBytes, capGb: 1 }) });
stub("../r2/client", {
  headObject: async () => ({ exists: true, contentLength: missingHeadLength ? null : size + (wrongStoredSize ? 1 : 0) }),
  listObjects: async ({ prefix, maxKeys }: { prefix: string; maxKeys: number }) => {
    assert.equal(maxKeys, 1);
    listingReads.push(prefix);
    return { objects: [{ key: wrongListingKey ? `${prefix}-other` : prefix, size: size + (wrongStoredSize ? 1 : 0) }] };
  },
  deleteObject: async (key: string) => { removed.push(key); },
  getObjectIfExists: async (key: string) => { byteReads.push(key); return new Response("<html><script>window.reportLoaded=true</script></html>"); },
});
stub("./workspace-file-relay", {
  stageWorkspaceFile: async (input: unknown) => { reads.push(input); return { ok: true, tempKey: "staging", size, md5: "md5", contentType: "text/html", scope: "scope" }; },
  commitStagedWorkspaceFile: async (_staged: unknown, key: string) => { afterCommit?.(); return failCommit ? { ok: false, status: 502 } : { ok: true, key }; },
  discardStagedWorkspaceFile: async () => { removed.push("staging"); },
});

let api: typeof import("./public-files");
let route: typeof import("../../app/api/workspace/file/share/route");
let publicRoute: typeof import("../../app/api/public/files/[publicId]/route");
before(async () => {
  api = await import("./public-files");
  route = await import("../../app/api/workspace/file/share/route");
  publicRoute = await import("../../app/api/public/files/[publicId]/route");
});
const request = (method: string, values = {}) => new NextRequest(`https://example.test/api/workspace/file/share?${new URLSearchParams(source)}`, {
  method, ...(method === "GET" ? {} : { body: JSON.stringify({ ...source, ...values }), headers: { "Content-Type": "application/json" } }),
});

beforeEach(() => {
  rows = []; removed.length = 0; reads.length = 0; byteReads.length = 0;
  listingReads.length = 0; missingHeadLength = false; wrongListingKey = false;
  allowed = true; authenticated = true; usedBytes = 0; size = 120; failCommit = false; failWrite = false; wrongStoredSize = false; afterCommit = undefined;
  publisherLookups.length = 0; publisherMetadata = {}; publisherLookupFailure = null;
});

test("public attribution resolves the publisher's profile display name", async () => {
  const file = await api.publishWorkspaceFile(tenant, source);
  publisherMetadata = { username: " Wei ", full_name: "Full Name" };
  assert.equal(await api.publicFilePublisherName(file), "Wei");
  assert.deepEqual(publisherLookups, [file.owner_user_id]);
  for (const key of ["full_name", "name", "display_name"]) {
    publisherMetadata = { username: " ", [key]: "蔡偉" };
    assert.equal(await api.publicFilePublisherName(file), "蔡偉");
  }
});

test("public attribution never falls back to an email or malformed profile fields", async () => {
  const file = await api.publishWorkspaceFile(tenant, source);
  assert.equal(await api.publicFilePublisherName(file), null, "email-only accounts have no public attribution");
  publisherMetadata = { username: "private@example.com", full_name: 42, name: {}, display_name: " " };
  assert.equal(await api.publicFilePublisherName(file), null);
  publisherMetadata = { username: "private@example.com", full_name: "Public Name" };
  assert.equal(await api.publicFilePublisherName(file), "Public Name");
});

test("missing profiles and failed profile lookups leave shared files readable", async () => {
  const file = await api.publishWorkspaceFile(tenant, source);
  publisherMetadata = null;
  assert.equal(await api.publicFilePublisherName(file), null);
  publisherMetadata = { username: "Wei" };
  for (const failure of ["error", "throw"] as const) {
    publisherLookupFailure = failure;
    assert.equal(await api.publicFilePublisherName(file), null);
    const response = await publicRoute.GET(new NextRequest(`https://example.test/api/public/files/${file.public_id}`), {
      params: Promise.resolve({ publicId: file.public_id }),
    });
    assert.equal(response.status, 200);
  }
});

test("sharing requires own paths, not shared trees, other members, or traversal aliases", async () => {
  for (const path of ["reference/report.html", "skills/foo.html", "users/alice/report.html", "users/me/../alice/report.html", "users/me/./report.html", "users/me\\report.html", "users/me", "users/me//report.html", "users/me/evil\0.html"]) {
    assert.equal(canPublishFilePath(path, new Set(["me"])), false, path);
    await assert.rejects(api.publishWorkspaceFile(tenant, { ...source, path }), { status: 403 });
  }
  assert.equal(normalizePublicationPath("/users/me/report with spaces.html"), "users/me/report with spaces.html");
  assert.equal(normalizePublicationPath(`users/me/${"月".repeat(700)}.html`), null);
  assert.equal(normalizePublicationPath("users/me/月次レポート.html"), "users/me/月次レポート.html");
  assert.deepEqual(reads, []);
  allowed = false;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 404 });
  assert.deepEqual(reads, []);
});

test("create, load, replace, revoke, and republish use independent revocable snapshots", async () => {
  const created = await api.publishWorkspaceFile(tenant, source);
  assert.match(created.public_id, /^[A-Za-z0-9_-]{32}$/);
  assert.equal((reads[0] as { confinedTo: string }).confinedTo, "users/me");
  const status = await (await route.GET(request("GET"))).json();
  assert.equal(status.publication.publicId, created.public_id);
  assert.equal(JSON.stringify(status).includes("r2_key"), false);
  assert.equal(JSON.stringify(status).includes("owner_user_id"), false);
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 409 });
  const updated = await api.publishWorkspaceFile(tenant, source, created.public_id);
  assert.equal(updated.public_id, created.public_id);
  assert.notEqual(updated.r2_key, created.r2_key);
  assert.ok(removed.includes(created.r2_key));
  allowed = false; // Stopping a share doesn't require the original agent.
  await api.unpublishWorkspaceFile(tenant, source, created.public_id);
  assert.equal(await api.publicFileById(created.public_id), null);
  assert.ok(removed.includes(updated.r2_key));
  allowed = true;
  const republished = await api.publishWorkspaceFile(tenant, source);
  assert.notEqual(republished.public_id, created.public_id);
});

test("owner and tenant predicates protect share status and revocation", async () => {
  const row = await api.publishWorkspaceFile(tenant, source);
  for (const other of [{ ...tenant, userId: "alice" }, { ...tenant, tenantId: "other" }]) {
    assert.equal(await api.ownedFilePublication(other, source), null);
    await api.unpublishWorkspaceFile(other, source, row.public_id);
    assert.notEqual(await api.publicFileById(row.public_id), null);
  }
  authenticated = false;
  for (const method of ["GET", "POST", "PUT", "DELETE"] as const) assert.equal((await route[method](request(method, { publicId: row.public_id }))).status, 401);
});

test("empty files are valid snapshots", async () => {
  size = 0;
  const row = await api.publishWorkspaceFile(tenant, source);
  assert.equal(row.size_bytes, 0);
  assert.equal(await api.publicFileById(row.public_id) !== null, true);
});

test("missing HEAD length uses the exact object's independently reported size", async () => {
  missingHeadLength = true;
  const row = await api.publishWorkspaceFile(tenant, source);
  assert.deepEqual(listingReads, [row.r2_key]);
  await api.unpublishWorkspaceFile(tenant, source, row.public_id);
  size = 0;
  assert.equal((await api.publishWorkspaceFile(tenant, source)).size_bytes, 0);
});

test("the listing fallback still rejects changed bytes and a different object", async () => {
  missingHeadLength = true; wrongStoredSize = true;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 409 });
  wrongStoredSize = false; wrongListingKey = true;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 409 });
  assert.deepEqual(rows, []);
  assert.equal(removed.length, 2);
});

test("an update completing after revocation cannot resurrect the share", async () => {
  const created = await api.publishWorkspaceFile(tenant, source);
  afterCommit = () => { rows = []; };
  await assert.rejects(api.publishWorkspaceFile(tenant, source, created.public_id), { status: 409 });
  assert.equal(await api.publicFileById(created.public_id), null);
  assert.equal(removed.length, 1, "the unreferenced new snapshot is deleted");
});

test("a competing update cannot overwrite the winner or delete its bytes", async () => {
  const created = await api.publishWorkspaceFile(tenant, source);
  afterCommit = () => { rows[0].r2_key = "winner"; };
  await assert.rejects(api.publishWorkspaceFile(tenant, source, created.public_id), { status: 409 });
  assert.equal(rows[0].r2_key, "winner");
  assert.ok(!removed.includes("winner"));
});

test("quota, transfer, and database failures don't leave published partial copies", async () => {
  usedBytes = null;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 503 });
  assert.equal(reads.length, 0);
  usedBytes = 1024 ** 3;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 413 });
  assert.ok(removed.includes("staging"));
  usedBytes = 0; size = 26 * 1024 * 1024;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 413 });
  size = 120; failCommit = true;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 502 });
  failCommit = false; failWrite = true;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 503 });
  failWrite = false; wrongStoredSize = true;
  await assert.rejects(api.publishWorkspaceFile(tenant, source), { status: 409 });
  assert.deepEqual(rows, []);
});

test("public bytes require a live capability and never redirect or cache", async () => {
  const row = await api.publishWorkspaceFile(tenant, source);
  const context = { params: Promise.resolve({ publicId: row.public_id }) };
  const response = await publicRoute.GET(new NextRequest(`https://example.test/api/public/files/${row.public_id}`), context);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /reportLoaded/);
  assert.equal(response.headers.get("location"), null);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.equal(response.headers.get("cdn-cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy")!, /sandbox allow-scripts/);
  assert.doesNotMatch(response.headers.get("content-security-policy")!, /allow-same-origin/);
  assert.match(response.headers.get("content-security-policy")!, /connect-src 'none'/);
  await api.unpublishWorkspaceFile(tenant, source, row.public_id);
  const denied = await publicRoute.GET(new NextRequest(`https://example.test/api/public/files/${row.public_id}?download=1`), context);
  assert.equal(denied.status, 404);
  assert.equal(byteReads.length, 1, "revoked download doesn't fetch R2");
  assert.equal(await api.publicFileById("../../private"), null);
});

test("download filenames preserve Unicode without allowing header injection", () => {
  const headers = publicFileHeaders({ filename: '分析 "report"\r\n.html', mime_type: "text/html" }, true);
  assert.match(headers.get("content-disposition")!, /^attachment;/);
  assert.match(headers.get("content-disposition")!, /filename\*=UTF-8''%E5/);
  assert.doesNotMatch(headers.get("content-disposition")!, /\r|\n/);
  assert.match(publicFileHeaders({ filename: "unknown.bin", mime_type: "application/octet-stream" }, false).get("content-disposition")!, /^attachment;/);
});
