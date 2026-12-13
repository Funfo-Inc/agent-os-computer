import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

import { AGENT_FILE_LINK_MAX_BYTES, parseAgentFileLinkReservation } from "./agent-file-links-core";
import { FILE_LINKS_PER_DAY, PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY } from "../platform-ceilings";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});

type Row = Record<string, unknown>;
const TENANT = "11111111-2222-4333-8444-555555555555";
const OTHER_TENANT = "99999999-2222-4333-8444-555555555555";
let tables: Record<string, Row[]> = {};
let signedInUser: string | null = "member";
let runtimeAuthorized = true;
let storedSize: number | null = 0;
const removed: string[] = [];
const presigned: { key: string; contentType?: string }[] = [];

/** A small in-memory stand-in for the Supabase query builder: eq/lt/in filters, one or many rows. */
const db = {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let operation: "read" | "insert" | "update" | "delete" = "read";
    let values: Row = {};
    const run = (many: boolean) => {
      const rows = (tables[table] ??= []);
      const matches = rows.filter(row => filters.every(filter => filter(row)));
      if (operation === "insert") {
        // The table's defaults, as Postgres would apply them.
        rows.push({ id: `row-${rows.length + 1}`, created_at: new Date().toISOString(), status: "pending", ready_at: null, visibility: "members", ...values });
        return { data: null, error: null };
      }
      if (operation === "update") matches.forEach(row => Object.assign(row, values));
      if (operation === "delete") tables[table] = rows.filter(row => !matches.includes(row));
      const copies = matches.map(row => ({ ...row }));
      return { data: many ? copies : copies[0] ?? null, error: null, count: matches.length };
    };
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
      lt: (key: string, value: string) => { filters.push(row => String(row[key]) < value); return query; },
      gt: (key: string, value: string) => { filters.push(row => String(row[key]) > value); return query; },
      in: (key: string, list: unknown[]) => { filters.push(row => list.includes(row[key])); return query; },
      insert: (value: Row) => { operation = "insert"; values = value; return query; },
      update: (value: Row) => { operation = "update"; values = value; return query; },
      delete: () => { operation = "delete"; return query; },
      maybeSingle: async () => run(false),
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(run(true)).then(resolve, reject),
    };
    return query;
  },
};
stub("../supabase/server", {
  supabaseAdmin: () => db,
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: signedInUser ? { id: signedInUser } : null } }) } }),
});
stub("../r2/client", {
  presignPut: async (key: string, opts: { contentType?: string }) => { presigned.push({ key, contentType: opts.contentType }); return `https://r2.test/${key}?sig=1`; },
  headObject: async () => storedSize === null ? { exists: false, contentLength: null } : { exists: true, contentLength: storedSize },
  deleteObject: async (key: string) => { removed.push(key); },
  getObjectIfExists: async () => new Response("<html><script>parent.document.cookie</script></html>"),
});
stub("./runtime-route-auth", { isRuntimeRequestAuthorized: async () => runtimeAuthorized });

let api: typeof import("./agent-file-links");
let reserveRoute: typeof import("../../app/api/runtime/file-links/route");
let finalizeRoute: typeof import("../../app/api/runtime/file-links/finalize/route");
let lookupRoute: typeof import("../../app/api/runtime/file-links/lookup/route");
let visibilityRoute: typeof import("../../app/api/runtime/file-links/visibility/route");
let contentRoute: typeof import("../../app/api/file-links/[linkId]/route");
before(async () => {
  api = await import("./agent-file-links");
  reserveRoute = await import("../../app/api/runtime/file-links/route");
  finalizeRoute = await import("../../app/api/runtime/file-links/finalize/route");
  lookupRoute = await import("../../app/api/runtime/file-links/lookup/route");
  visibilityRoute = await import("../../app/api/runtime/file-links/visibility/route");
  contentRoute = await import("../../app/api/file-links/[linkId]/route");
});
beforeEach(() => {
  tables = {
    tenant_members: [{ tenant_id: TENANT, user_id: "member" }, { tenant_id: OTHER_TENANT, user_id: "outsider" }],
    agents: [{ tenant_id: TENANT, slug: "guide", name: "Guide" }],
    tenants: [{ id: TENANT, name: "Acme" }],
  };
  signedInUser = "member"; runtimeAuthorized = true; storedSize = 0;
  removed.length = 0; presigned.length = 0;
});

const post = (url: string, body: unknown) => new NextRequest(url, {
  method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
});
const reservation = { tenantId: TENANT, agentSlug: "guide", path: "users/lark-ou_a/workspace/pages/Q3 report.html", sizeBytes: 120, title: " Q3\nreport ", channelPlatform: "lark" };

async function createLink(): Promise<string> {
  const reserved = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
  assert.equal(reserved.status, 200);
  const { linkId } = await reserved.json() as { linkId: string };
  storedSize = 120;
  const finalized = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: TENANT, linkId }));
  assert.equal(finalized.status, 200);
  assert.deepEqual(await finalized.json(), { viewPath: `/app/files/${linkId}` });
  return linkId;
}

test("the reservation rules: pages and the listed file types, bounded, from a well-formed request", () => {
  const ok = parseAgentFileLinkReservation(reservation);
  assert.ok(!("error" in ok));
  assert.equal(ok.filename, "Q3 report.html");
  assert.equal(ok.title, "Q3 report", "titles collapse to one trimmed line");
  for (const [change, reason] of [
    [{ tenantId: "tenant" }, /tenantId/],
    [{ agentSlug: "../x" }, /agentSlug/],
    [{ path: "users/a/../b.html" }, /normalized/],
    [{ path: "users/a/run.exe" }, /\.html/],
    [{ path: "users/a/macros.xlsm" }, /\.html/],
    [{ path: "users/a/constructor" }, /\.html/],
    [{ path: "users/a.xlsx/notes" }, /\.html/],
    [{ sizeBytes: 0 }, /sizeBytes/],
    [{ sizeBytes: 1.5 }, /sizeBytes/],
    [{ sizeBytes: AGENT_FILE_LINK_MAX_BYTES + 1 }, /10 MB/],
  ] as const) {
    const result = parseAgentFileLinkReservation({ ...reservation, ...change });
    assert.ok("error" in result && reason.test(result.error), JSON.stringify(change));
  }
  const odd = parseAgentFileLinkReservation({ ...reservation, title: "  ", channelPlatform: "Not A Platform!" });
  assert.ok(!("error" in odd) && odd.title === null && odd.channelPlatform === null);
});

test("reserve needs the agent computer's gateway secret and signs the HTML content type", async () => {
  runtimeAuthorized = false;
  assert.equal((await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation))).status, 401);
  assert.equal(tables.agent_file_links?.length ?? 0, 0);
  runtimeAuthorized = true;
  const response = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
  const body = await response.json() as { linkId: string; uploadUrl: string; contentType: string };
  assert.match(body.linkId, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(body.contentType, "text/html; charset=utf-8");
  const [row] = tables.agent_file_links!;
  assert.equal(row!.status, "pending");
  assert.match(String(row!.r2_key), new RegExp(`^file-links/${TENANT}/[0-9a-f-]{36}$`));
  assert.deepEqual(presigned, [{ key: row!.r2_key, contentType: "text/html; charset=utf-8" }]);
  assert.equal(body.uploadUrl, `https://r2.test/${row!.r2_key}?sig=1`);
});

test("a pending link serves nothing; finalize checks the upload and is idempotent", async () => {
  const reserved = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
  const { linkId } = await reserved.json() as { linkId: string };
  assert.deepEqual(await api.fileLinkAccess(linkId, "member"), { kind: "not_found" });
  // Another agent computer's secret can't finalize this one's link.
  const foreign = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: OTHER_TENANT, linkId }));
  assert.equal(foreign.status, 404);
  storedSize = 120;
  const first = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: TENANT, linkId }));
  assert.equal(first.status, 200);
  const again = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: TENANT, linkId }));
  assert.deepEqual(await again.json(), { viewPath: `/app/files/${linkId}` });
  assert.equal(tables.agent_file_links![0]!.status, "ready");
});

test("an upload that doesn't match the reservation is discarded", async () => {
  for (const stored of [119, null]) {
    const reserved = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
    const { linkId } = await reserved.json() as { linkId: string };
    const key = tables.agent_file_links!.at(-1)!.r2_key;
    storedSize = stored;
    const response = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: TENANT, linkId }));
    assert.equal(response.status, 409);
    assert.ok(removed.includes(String(key)));
    assert.equal(tables.agent_file_links!.some(row => row.link_id === linkId), false);
  }
});

test("every member of the agent computer can open the page; nobody else can", async () => {
  const linkId = await createLink();
  const access = await api.fileLinkAccess(linkId, "member");
  assert.equal(access.kind, "ok");
  if (access.kind === "ok") {
    assert.equal(access.member, true);
    assert.equal(access.agentName, "Guide");
    assert.equal(access.computerName, "Acme");
    assert.equal(access.link.title, "Q3 report");
    assert.equal(access.link.visibility, "members");
  }
  assert.deepEqual(await api.fileLinkAccess(linkId, "outsider"), { kind: "forbidden" });
  assert.deepEqual(await api.fileLinkAccess(linkId, null), { kind: "sign_in" });
  assert.deepEqual(await api.fileLinkAccess("x".repeat(32), "member"), { kind: "not_found" });
  assert.deepEqual(await api.fileLinkAccess("not-a-link-id", "member"), { kind: "not_found" });

  const get = () => contentRoute.GET(new NextRequest(`https://app.test/api/file-links/${linkId}`), { params: Promise.resolve({ linkId }) });
  const ok = await get();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(ok.headers.get("content-security-policy") ?? "", /^sandbox allow-scripts /);
  assert.doesNotMatch(ok.headers.get("content-security-policy") ?? "", /allow-same-origin/);
  assert.match(ok.headers.get("content-security-policy") ?? "", /connect-src 'none'/);
  assert.match(ok.headers.get("cache-control") ?? "", /no-store/);
  assert.match(ok.headers.get("content-disposition") ?? "", /^inline;/);
  // A non-member gets the same answer as for a missing link; a signed-out visitor is told to sign in.
  signedInUser = "outsider";
  assert.equal((await get()).status, 404);
  signedInUser = null;
  assert.equal((await get()).status, 401);
  // Leaving the agent computer revokes access at once.
  signedInUser = "member";
  tables.tenant_members = tables.tenant_members!.filter(row => row.user_id !== "member");
  assert.equal((await get()).status, 404);
});

const patch = (linkId: string, visibility: unknown) => contentRoute.PATCH(
  new NextRequest(`https://app.test/api/file-links/${linkId}`, { method: "PATCH", body: JSON.stringify({ visibility }), headers: { "Content-Type": "application/json" } }),
  { params: Promise.resolve({ linkId }) },
);
const getAs = (linkId: string) => contentRoute.GET(new NextRequest(`https://app.test/api/file-links/${linkId}`), { params: Promise.resolve({ linkId }) });

test("any member can make a page public from the page, and back; the URL doesn't change", async () => {
  const linkId = await createLink();
  signedInUser = "outsider";
  assert.equal((await patch(linkId, "public")).status, 404, "a non-member can't change sharing");
  signedInUser = null;
  assert.equal((await patch(linkId, "public")).status, 401);
  signedInUser = "member";
  assert.equal((await patch(linkId, "everyone")).status, 400);
  const made = await patch(linkId, "public");
  assert.equal(made.status, 200);
  assert.deepEqual(await made.json(), { visibility: "public" });
  const row = tables.agent_file_links![0]!;
  assert.equal(row.visibility_changed_by, "member");
  assert.equal(row.visibility_changed_by_user_id, "member");
  assert.equal(row.public_request, null);

  // Now anyone with the link opens it: signed out, or signed in elsewhere.
  for (const viewer of [null, "outsider"]) {
    signedInUser = viewer;
    assert.equal((await getAs(linkId)).status, 200, String(viewer));
    const access = await api.fileLinkAccess(linkId, viewer);
    assert.ok(access.kind === "ok" && !access.member);
    // Outsiders see the agent's name, never the agent computer's.
    assert.ok(access.kind === "ok" && access.agentName === "Guide" && access.computerName === null);
  }
  signedInUser = "member";
  assert.equal((await patch(linkId, "members")).status, 200);
  signedInUser = null;
  assert.equal((await getAs(linkId)).status, 401, "members-only again: outsiders are shut out at once");
});

test("the agent makes a link public only with the sender's request, and it is kept", async () => {
  const linkId = await createLink();
  const lookup = await lookupRoute.POST(post("https://app.test/api/runtime/file-links/lookup", { tenantId: TENANT, linkId }));
  assert.deepEqual(await lookup.json(), { agentSlug: "guide", path: reservation.path, visibility: "members", viewPath: `/app/files/${linkId}` });
  assert.equal((await lookupRoute.POST(post("https://app.test/api/runtime/file-links/lookup", { tenantId: OTHER_TENANT, linkId }))).status, 404);

  const change = (body: Record<string, unknown>) => visibilityRoute.POST(post("https://app.test/api/runtime/file-links/visibility", { tenantId: TENANT, linkId, ...body }));
  assert.equal((await change({ visibility: "public" })).status, 400, "no request, no public link");
  assert.equal((await change({ visibility: "public", publicRequest: { quote: "公開して" } })).status, 400, "who asked is required");
  runtimeAuthorized = false;
  assert.equal((await change({ visibility: "public", publicRequest: { quote: "公開して", senderId: "ou_a" } })).status, 401);
  runtimeAuthorized = true;
  const made = await change({ visibility: "public", publicRequest: { quote: "  取引先にも\n見せたいので公開して ", senderId: "ou_a" } });
  assert.equal(made.status, 200);
  assert.deepEqual(await made.json(), { visibility: "public", viewPath: `/app/files/${linkId}` });
  const row = tables.agent_file_links![0]!;
  assert.equal(row.visibility, "public");
  assert.equal(row.visibility_changed_by, "agent");
  assert.equal(row.public_request, "取引先にも 見せたいので公開して");
  assert.equal(row.public_requested_by, "ou_a");
  // Members-only again clears the request.
  assert.equal((await change({ visibility: "members" })).status, 200);
  assert.equal(tables.agent_file_links![0]!.public_request, null);
  assert.equal((await visibilityRoute.POST(post("https://app.test/api/runtime/file-links/visibility", { tenantId: OTHER_TENANT, linkId, visibility: "members" }))).status, 404);
});

test("a page can be public from the start, with the request that asked for it", async () => {
  assert.equal((await reserveRoute.POST(post("https://app.test/api/runtime/file-links", { ...reservation, visibility: "public" }))).status, 400);
  const reserved = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", {
    ...reservation, visibility: "public", publicRequest: { quote: "公開リンクで", senderId: "ou_a" },
  }));
  assert.equal(reserved.status, 200);
  const row = tables.agent_file_links![0]!;
  assert.equal(row.visibility, "public");
  assert.equal(row.public_request, "公開リンクで");
  assert.equal(row.visibility_changed_by, "agent");
  // Members-only creations record no change at all.
  await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
  const plain = tables.agent_file_links![1]!;
  assert.equal(plain.visibility, "members");
  assert.equal(plain.visibility_changed_by, undefined);
  assert.equal(plain.public_request, undefined);
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DAY_MS = 24 * 60 * 60 * 1000;
const workbook = { ...reservation, path: "users/lark-ou_a/workspace/sales-october.xlsx", title: undefined };

async function createFileLink(): Promise<string> {
  const reserved = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", workbook));
  assert.equal(reserved.status, 200);
  const body = await reserved.json() as { linkId: string; contentType: string };
  assert.equal(body.contentType, XLSX, "the upload is signed for the file's own type");
  storedSize = 120;
  const finalized = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: TENANT, linkId: body.linkId }));
  assert.equal(finalized.status, 200);
  const result = await finalized.json() as { viewPath: string; expiresAt?: string };
  assert.equal(result.viewPath, `/app/files/${body.linkId}`);
  assert.equal(result.expiresAt, tables.agent_file_links!.at(-1)!.expires_at, "the agent is told when it expires");
  return body.linkId;
}
const expire = (linkId: string) => {
  tables.agent_file_links!.find(row => row.link_id === linkId)!.expires_at = new Date(Date.now() - 1000).toISOString();
};

test("a file link gets its own content type and 30 days; a page gets neither", () => {
  const now = Date.parse("2026-11-04T00:00:00.000Z");
  const file = parseAgentFileLinkReservation(workbook, now);
  assert.ok(!("error" in file));
  assert.equal(file.contentType, XLSX);
  assert.equal(file.expiresAt, "2026-12-04T00:00:00.000Z");
  const page = parseAgentFileLinkReservation(reservation, now);
  assert.ok(!("error" in page));
  assert.equal(page.contentType, "text/html; charset=utf-8");
  assert.equal(page.expiresAt, null);
  for (const [path, type] of [
    ["a/b.XLSX", XLSX], ["a/b.xls", "application/vnd.ms-excel"], ["a/b.csv", "text/csv"], ["a/b.pdf", "application/pdf"],
    ["a/b.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["a/b.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ] as const) {
    const parsed = parseAgentFileLinkReservation({ ...workbook, path });
    assert.ok(!("error" in parsed) && parsed.contentType === type, path);
  }
  // Public from the start needs the request that asked for it, and still expires.
  const unasked = parseAgentFileLinkReservation({ ...workbook, visibility: "public" });
  assert.ok("error" in unasked && /sender's request/.test(unasked.error));
  const asked = parseAgentFileLinkReservation({ ...workbook, visibility: "public", publicRequest: { quote: "公開して", senderId: "ou_a" } }, now);
  assert.ok(!("error" in asked) && asked.visibility === "public" && asked.expiresAt === "2026-12-04T00:00:00.000Z");
});

test("a file link opens for members only by default and always downloads", async () => {
  const linkId = await createFileLink();
  const row = tables.agent_file_links![0]!;
  assert.equal(row.mime_type, XLSX);
  const untilExpiry = Date.parse(String(row.expires_at)) - Date.now();
  assert.ok(Math.abs(untilExpiry - 30 * DAY_MS) < 60_000, "30 days from now");
  assert.deepEqual(presigned, [{ key: row.r2_key, contentType: XLSX }]);

  const ok = await getAs(linkId);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), XLSX);
  assert.match(ok.headers.get("content-disposition") ?? "", /^attachment;/);
  signedInUser = "outsider";
  assert.equal((await getAs(linkId)).status, 404);
  assert.deepEqual(await api.fileLinkAccess(linkId, "outsider"), { kind: "forbidden" });
  signedInUser = null;
  assert.equal((await getAs(linkId)).status, 401);
  assert.deepEqual(await api.fileLinkAccess(linkId, null), { kind: "sign_in" });
});

test("any member can make a file public from the page, and back, on the same URL", async () => {
  const linkId = await createFileLink();
  const expiresAt = tables.agent_file_links![0]!.expires_at;
  signedInUser = "outsider";
  assert.equal((await patch(linkId, "public")).status, 404, "a non-member can't change sharing");
  signedInUser = "member";
  assert.equal((await patch(linkId, "public")).status, 200);
  const row = tables.agent_file_links![0]!;
  assert.equal(row.visibility, "public");
  assert.equal(row.visibility_changed_by, "member");
  assert.equal(row.expires_at, expiresAt, "going public doesn't extend it");

  for (const viewer of [null, "outsider"]) {
    signedInUser = viewer;
    const ok = await getAs(linkId);
    assert.equal(ok.status, 200, String(viewer));
    assert.match(ok.headers.get("content-disposition") ?? "", /^attachment;/);
    const access = await api.fileLinkAccess(linkId, viewer);
    // Outsiders see the agent's name, never the agent computer's.
    assert.ok(access.kind === "ok" && !access.member && access.agentName === "Guide" && access.computerName === null);
  }
  signedInUser = "member";
  assert.equal((await patch(linkId, "members")).status, 200);
  signedInUser = null;
  assert.equal((await getAs(linkId)).status, 401, "members-only again: outsiders are shut out at once");
});

test("the agent makes a file public only with the sender's request, and it is kept", async () => {
  const linkId = await createFileLink();
  const lookup = await lookupRoute.POST(post("https://app.test/api/runtime/file-links/lookup", { tenantId: TENANT, linkId }));
  const found = await lookup.json() as { expiresAt?: string };
  assert.equal(found.expiresAt, tables.agent_file_links![0]!.expires_at, "the agent can say when it stops working");
  const change = (body: Record<string, unknown>) => visibilityRoute.POST(post("https://app.test/api/runtime/file-links/visibility", { tenantId: TENANT, linkId, ...body }));
  assert.equal((await change({ visibility: "public" })).status, 400, "no request, no public link");
  assert.equal((await change({ visibility: "public", publicRequest: { quote: "公開してください", senderId: "ou_a" } })).status, 200);
  const row = tables.agent_file_links![0]!;
  assert.equal(row.visibility, "public");
  assert.equal(row.visibility_changed_by, "agent");
  assert.equal(row.public_request, "公開してください");
  assert.equal(row.public_requested_by, "ou_a");
});

test("a file can be public from the start, with the request that asked for it", async () => {
  const reserved = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", {
    ...workbook, visibility: "public", publicRequest: { quote: "公開リンクで", senderId: "ou_a" },
  }));
  assert.equal(reserved.status, 200);
  const row = tables.agent_file_links![0]!;
  assert.equal(row.visibility, "public");
  assert.equal(row.public_request, "公開リンクで");
  assert.ok(row.expires_at, "still expires");
});

test("a public file stops working after 30 days too, for everyone, and can't be reopened", async () => {
  const linkId = await createFileLink();
  assert.equal((await patch(linkId, "public")).status, 200);
  expire(linkId);
  for (const viewer of [null, "outsider", "member"]) {
    signedInUser = viewer;
    assert.equal((await getAs(linkId)).status, 410, String(viewer));
    assert.deepEqual(await api.fileLinkAccess(linkId, viewer), { kind: "expired" });
  }
  // A members-only link past its time can't be switched to public to revive it.
  const other = await createFileLink();
  expire(other);
  const change = await visibilityRoute.POST(post("https://app.test/api/runtime/file-links/visibility", {
    tenantId: TENANT, linkId: other, visibility: "public", publicRequest: { quote: "公開してください", senderId: "ou_a" },
  }));
  assert.equal(change.status, 410);
  signedInUser = "member";
  assert.equal((await patch(other, "public")).status, 404);
  assert.equal(tables.agent_file_links!.find(row => row.link_id === other)!.visibility, "members");
});

test("after 30 days a members-only file link stops working for members, and tells nobody else", async () => {
  const linkId = await createFileLink();
  expire(linkId);
  assert.deepEqual(await api.fileLinkAccess(linkId, "member"), { kind: "expired" });
  assert.equal((await getAs(linkId)).status, 410);
  // A non-member learns nothing they didn't already: same answers as a live link.
  assert.deepEqual(await api.fileLinkAccess(linkId, "outsider"), { kind: "forbidden" });
  assert.deepEqual(await api.fileLinkAccess(linkId, null), { kind: "sign_in" });
  signedInUser = "outsider";
  assert.equal((await getAs(linkId)).status, 404);
  signedInUser = null;
  assert.equal((await getAs(linkId)).status, 401);
});

test("pages never expire: nothing changes for them", async () => {
  const linkId = await createLink();
  const row = tables.agent_file_links![0]!;
  assert.equal(row.expires_at, undefined);
  assert.equal((await api.fileLinkAccess(linkId, "member")).kind, "ok");
  const lookup = await finalizeRoute.POST(post("https://app.test/api/runtime/file-links/finalize", { tenantId: TENANT, linkId }));
  assert.deepEqual(await lookup.json(), { viewPath: `/app/files/${linkId}` }, "no expiry reported");
  assert.equal((await patch(linkId, "public")).status, 200, "a page can still go public");
});

test("cleanup reclaims an expired link's bytes, keeps live ones, and keeps the row", async () => {
  const live = await createFileLink();
  const expired = await createFileLink();
  const page = await createLink();
  expire(expired);
  const key = (linkId: string) => String(tables.agent_file_links!.find(row => row.link_id === linkId)!.r2_key);
  const kept = await api.liveFileLinkKeys([key(live), key(expired), key(page), "file-links/orphan"]);
  assert.deepEqual([...kept].sort(), [key(live), key(page)].sort());
  assert.equal(tables.agent_file_links!.some(row => row.link_id === expired), true, "the row stays so the link can say it expired");
  assert.deepEqual(await api.fileLinkAccess(expired, "member"), { kind: "expired" });
});

test("unfinished reservations expire after a day", async () => {
  tables.agent_file_links = [
    { id: "old", status: "pending", created_at: new Date(Date.now() - 25 * 3600_000).toISOString() },
    { id: "fresh", status: "pending", created_at: new Date(Date.now() - 3600_000).toISOString() },
    { id: "done", status: "ready", created_at: new Date(Date.now() - 48 * 3600_000).toISOString() },
  ];
  assert.equal(await api.expireStalePendingFileLinks(), 1);
  assert.deepEqual(tables.agent_file_links.map(row => row.id), ["fresh", "done"]);
});

test("an agent computer's agents can make a set number of links a day, and fewer public ones", async () => {
  const now = new Date().toISOString();
  const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  // A link id in the shape the real ones have (32 URL-safe characters).
  const linkIdOf = (i: number) => `seedlink${String(i).padStart(24, "0")}`;
  const link = (i: number, extra: Row = {}): Row => ({
    id: `seed-${i}`, tenant_id: TENANT, link_id: linkIdOf(i), agent_slug: "guide", status: "ready", visibility: "members", created_at: now, ...extra,
  });

  // Links from before the window don't count.
  tables.agent_file_links = Array.from({ length: FILE_LINKS_PER_DAY }, (_, i) => link(i, { created_at: yesterday }));
  const allowed = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
  assert.equal(allowed.status, 200);

  // The day's links are used up: the next one is refused, with a sentence for the agent.
  tables.agent_file_links = Array.from({ length: FILE_LINKS_PER_DAY }, (_, i) => link(i));
  const refused = await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation));
  assert.equal(refused.status, 429);
  assert.match(((await refused.json()) as { error: string }).error, /links in the last 24 hours/);
  assert.equal(tables.agent_file_links.length, FILE_LINKS_PER_DAY, "nothing was reserved");

  // Another agent computer's links are its own.
  tables.agent_file_links = Array.from({ length: FILE_LINKS_PER_DAY }, (_, i) => link(i, { tenant_id: OTHER_TENANT }));
  assert.equal((await reserveRoute.POST(post("https://app.test/api/runtime/file-links", reservation))).status, 200);

  // Public links made by agents have their own, lower ceiling. A member's own "make public" is not counted.
  const madePublic = (i: number, by: string): Row =>
    link(i, { visibility: "public", visibility_changed_by: by, visibility_changed_at: now });
  tables.agent_file_links = [
    ...Array.from({ length: PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY - 1 }, (_, i) => madePublic(i, "agent")),
    ...Array.from({ length: 30 }, (_, i) => madePublic(100 + i, "member")),
    link(900),
  ];
  const request = { quote: "make it public", senderId: "ou_a" };
  await api.setAgentFileLinkVisibility({ tenantId: TENANT, linkId: linkIdOf(900), visibility: "public", actor: { kind: "agent", request } });
  tables.agent_file_links.push(link(901));
  await assert.rejects(
    api.setAgentFileLinkVisibility({ tenantId: TENANT, linkId: linkIdOf(901), visibility: "public", actor: { kind: "agent", request } }),
    /links public in the last 24 hours/,
  );
  // The member can still do it from the page.
  const byMember = await api.setAgentFileLinkVisibility({
    tenantId: TENANT, linkId: linkIdOf(901), visibility: "public", actor: { kind: "member", userId: "member" },
  });
  assert.equal(byMember.visibility, "public");
});
