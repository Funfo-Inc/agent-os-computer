import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { NextRequest } from "next/server";

import { admin, objects, removed, resetFakes, stub, tables, users } from "../api/mac-sharing.fakes";

/**
 * The Mac's half of free sharing against the cloud's real routes, in one
 * process: every request the Mac sends to Agent OS Cloud is answered by the
 * route handler that answers it in production, over the same fake tables.
 */

const CLOUD = "https://cloud.test";
const FILE = { agent: "leader", path: "users/owner/report.html" };
const SHARER = { tenantId: "t1", userId: "u1", userEmail: "owner@agent-os.local", role: "owner" as const };
const staged = new Map<string, Uint8Array>();
const puts: { url: string; headers: Headers }[] = [];
let fileBytes = new TextEncoder().encode("<h1>Report</h1>");

stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => admin });
stub("../r2/client", {
  presignPut: async (key: string, options: { contentLength?: number }) => `https://r2.test/${key}?length=${options.contentLength}`,
  headObject: async (key: string) => ({ exists: objects.has(key), contentLength: objects.get(key) ?? null }),
  deleteObject: async (key: string) => { objects.delete(key); removed.push(key); },
  getObjectIfExists: async (key: string) => (staged.has(key) ? new Response(Buffer.from(staged.get(key)!)) : null),
});
stub("./workspace-file-access", {
  resolveWorkspaceAccess: async () => ({ ok: true, scope: "own", segments: new Set(["owner"]) }),
});
stub("./workspace-file-relay", {
  stageWorkspaceFile: async () => {
    const tempKey = `relay/t1/leader/${staged.size}`;
    staged.set(tempKey, fileBytes);
    return { ok: true, tempKey, scope: "relay/t1", size: fileBytes.byteLength, md5: "", contentType: "text/html; charset=utf-8", modifiedAt: null };
  },
  discardStagedWorkspaceFile: async ({ tempKey }: { tempKey: string }) => { staged.delete(tempKey); },
});
stub("../local/host-identity", { hostIdentity: async () => ({ computerName: "Wei's MacBook", personName: "Wei", shortName: "wei", locale: "en" }) });

type Handler = (request: NextRequest) => Promise<Response>;
let mac: typeof import("./cloud-sharing");
let cloud: typeof import("../api/mac-sharing");
const routes: Record<string, Partial<Record<string, Handler>>> = {};
const realFetch = globalThis.fetch;

before(async () => {
  process.env.FUNFO_SECRET_ENCRYPTION_KEY = "test-key-for-the-mac";
  process.env.AGENT_OS_CLOUD_URL = CLOUD;
  mac = await import("./cloud-sharing");
  cloud = await import("../api/mac-sharing");
  routes["/api/mac/link/start"] = await import("../../app/api/mac/link/start/route") as unknown as Record<string, Handler>;
  routes["/api/mac/link/poll"] = await import("../../app/api/mac/link/poll/route") as unknown as Record<string, Handler>;
  routes["/api/mac/link"] = await import("../../app/api/mac/link/route") as unknown as Record<string, Handler>;
  routes["/api/mac/shares"] = await import("../../app/api/mac/shares/route") as unknown as Record<string, Handler>;
  routes["/api/mac/shares/upload"] = await import("../../app/api/mac/shares/upload/route") as unknown as Record<string, Handler>;
  // The cloud's routes for the cloud's address, the file store for its upload addresses.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin === "https://r2.test") {
      const headers = new Headers(init?.headers);
      puts.push({ url: url.href, headers });
      const key = url.pathname.slice(1);
      if (headers.get("if-none-match") !== "*" || objects.has(key)) return new Response(null, { status: 412 });
      objects.set(key, (init?.body as Uint8Array).byteLength);
      return new Response(null, { status: 200 });
    }
    assert.equal(url.origin, CLOUD, "the Mac only talks to its cloud");
    const handler = routes[url.pathname]?.[init?.method ?? "GET"];
    assert.ok(handler, `no route ${init?.method} ${url.pathname}`);
    return handler(new NextRequest(url, init as ConstructorParameters<typeof NextRequest>[1]));
  }) as typeof fetch;
});

after(() => { globalThis.fetch = realFetch; });

beforeEach(() => {
  resetFakes();
  staged.clear(); puts.length = 0;
  fileBytes = new TextEncoder().encode("<h1>Report</h1>");
});

/** What the person does on the cloud's page: sign in (or sign up) and approve. */
async function approve(userCode: string, email = "new@example.com") {
  await cloud.prepareMacLinkSignIn({ userCode, email, locale: "en" });
  const user = [...users.values()].find(candidate => candidate.email === email)!;
  assert.equal(await cloud.approveMacLink(userCode, user.id), true);
  return user;
}

async function linkThisMac(email?: string) {
  const started = await mac.startCloudLink();
  await approve(started.userCode, email);
  assert.deepEqual(await mac.pollCloudLink(), { status: "linked", email: email ?? "new@example.com" });
}

test("linking: a code, the cloud's page for it, then the token kept sealed on the Mac", async () => {
  assert.deepEqual(await mac.cloudLinkState(), { linked: false, cloud: CLOUD, pending: null });
  const started = await mac.startCloudLink();
  assert.match(started.userCode, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(started.verificationUrl, `${CLOUD}/auth/mac?code=${started.userCode}`);
  assert.equal(tables.mac_link_requests[0].mac_name, "Wei's MacBook");
  assert.deepEqual(await mac.pollCloudLink(), { status: "pending" });
  const pending = await mac.cloudLinkState();
  assert.equal(pending.linked, false);
  assert.equal(pending.linked === false && pending.pending?.userCode, started.userCode, "the panel can show the code again");

  await approve(started.userCode);
  // Coming back to the Mac: Share asks once, and finds it linked.
  assert.deepEqual(await mac.cloudLinkState(), { linked: true, email: "new@example.com", cloud: CLOUD });
  const row = tables.mac_cloud_link[0];
  assert.equal(row.pending, null);
  assert.ok(!JSON.stringify(row.token).includes(tables.mac_links[0].token_hash as string), "only the cloud keeps the hash");
  assert.equal(typeof (row.token as { ct?: unknown }).ct, "string", "the token is sealed");
  assert.equal(tables.mac_links[0].mac_id, row.mac_id, "the cloud knows the Mac by the Mac's own id");
});

test("an expired or used-up request ends the wait", async () => {
  await mac.startCloudLink();
  tables.mac_link_requests[0].expires_at = new Date(Date.now() - 1000).toISOString();
  const ended = await mac.pollCloudLink();
  assert.equal(ended.status, "ended");
  assert.equal(tables.mac_cloud_link[0].pending, null);
  assert.deepEqual(await mac.cloudLinkState(), { linked: false, cloud: CLOUD, pending: null });
});

test("sharing: upload straight to the file store at the signed size, then the link", async () => {
  await linkThisMac();
  assert.equal((await mac.macShareState(FILE)).publication, null);
  const shared = await mac.shareFromMac(SHARER, FILE);
  assert.equal(shared.filename, "report.html");
  assert.equal(shared.sizeBytes, fileBytes.byteLength);
  assert.equal(puts.length, 1);
  assert.match(puts[0].url, new RegExp(`length=${fileBytes.byteLength}$`));
  assert.equal(puts[0].headers.get("if-none-match"), "*");
  assert.equal(staged.size, 0, "the staged copy is discarded");
  assert.equal(mac.sharedFileUrl(shared.publicId), `${CLOUD}/p/files/${shared.publicId}`);
  const state = await mac.macShareState(FILE);
  assert.equal(state.publication?.publicId, shared.publicId);
  assert.equal(state.usedBytes, fileBytes.byteLength);
  assert.equal(tables.account_file_shares[0].source, "leader/users/owner/report.html");

  // Update keeps the link and replaces the bytes; stop ends it.
  fileBytes = new TextEncoder().encode("<h1>Report v2</h1>");
  const updated = await mac.shareFromMac(SHARER, FILE, shared.publicId);
  assert.equal(updated.publicId, shared.publicId);
  assert.equal(updated.sizeBytes, fileBytes.byteLength);
  await mac.stopMacShare(FILE, shared.publicId);
  assert.equal((await mac.macShareState(FILE)).publication, null);
  assert.equal(objects.size, 0);
});

test("sharing: the link is on the cloud's share domain when it names one", async () => {
  process.env.PUBLIC_SHARE_ORIGIN = "https://files.agent-os.link";
  try {
    await linkThisMac();
    const shared = await mac.shareFromMac(SHARER, FILE);
    const page = `https://files.agent-os.link/p/files/${shared.publicId}`;
    assert.equal(shared.url, page);
    assert.equal(mac.sharedFileUrl(shared.publicId, shared.url), page);
    assert.equal((await mac.macShareState(FILE)).publication?.url, page);
  } finally {
    delete process.env.PUBLIC_SHARE_ORIGIN;
  }
});

test("a link from the cloud is used only if it is that file's page", () => {
  const id = "a".repeat(32);
  for (const given of [`javascript:alert(1)//p/files/${id}`, `http://files.example/p/files/${id}`,
    `https://files.example/p/files/${"b".repeat(32)}`, `https://files.example/p/files/${id}?x=1`, "not a url"]) {
    assert.equal(mac.sharedFileUrl(id, given), `${CLOUD}/p/files/${id}`, given);
  }
});

test("only files in the person's own area, and only while linked", async () => {
  await assert.rejects(mac.shareFromMac(SHARER, FILE), { status: 401 });
  await linkThisMac();
  await assert.rejects(mac.shareFromMac(SHARER, { agent: "leader", path: "skills/secret.md" }), { status: 403 });
  assert.equal(puts.length, 0);
});

test("unlinked in the cloud: the Mac forgets its token and asks to link again", async () => {
  await linkThisMac();
  tables.mac_links = [];
  await assert.rejects(mac.macShareState(FILE), { status: 401, message: "This Mac is no longer linked. Link it again to share." });
  assert.equal(tables.mac_cloud_link[0].token, null);
  assert.equal((await mac.cloudLinkState()).linked, false);
});

test("unlinking here unlinks in the cloud; files shared stay up", async () => {
  await linkThisMac();
  await mac.shareFromMac(SHARER, FILE);
  await mac.unlinkCloud();
  assert.equal(tables.mac_links.length, 0);
  assert.equal(tables.account_file_shares.length, 1);
  assert.equal((await mac.cloudLinkState()).linked, false);
});

test("the cloud's refusals reach the person in its words", async () => {
  await linkThisMac();
  fileBytes = new Uint8Array(30 * 1024 * 1024);
  // Staging allows 25 MB; a bigger answer is refused before anything is sent.
  await assert.rejects(mac.shareFromMac(SHARER, FILE), { status: 413 });
  assert.equal(puts.length, 0);
  fileBytes = new TextEncoder().encode("x");
  tables.account_file_shares = [{ owner_user_id: [...users.values()][0].id, mac_id: "other-mac-000000000", source: "big",
    public_id: "x".repeat(32), filename: "big", mime_type: "text/plain", size_bytes: 1024 ** 3, r2_key: "account-shares/x", taken_down_at: null }];
  await assert.rejects(mac.shareFromMac(SHARER, FILE), { status: 413, message: "You can share up to 1 GB at a time. Stop sharing some files first." });
});

test("the cloud address: the window's, else ours", () => {
  process.env.AGENT_OS_CLOUD_URL = "javascript:alert(1)";
  assert.equal(mac.cloudOrigin(), "https://www.agent-os.sh");
  process.env.AGENT_OS_CLOUD_URL = "http://evil.example";
  assert.equal(mac.cloudOrigin(), "https://www.agent-os.sh");
  process.env.AGENT_OS_CLOUD_URL = "http://127.0.0.1:3000/";
  assert.equal(mac.cloudOrigin(), "http://127.0.0.1:3000");
  process.env.AGENT_OS_CLOUD_URL = CLOUD;
});

test("Account can import a one-time profile after a sharing-only link, including on return to the Mac", async () => {
  await linkThisMac("member@example.com");
  const started = await mac.startCloudLink(true);
  assert.equal(new URL(started.verificationUrl).searchParams.get("profile"), "1");
  const waiting = await mac.cloudLinkState();
  assert.equal(!waiting.linked && waiting.pending?.userCode, started.userCode);
  const user = [...users.values()][0];
  const profile = { username: "Mika", avatarUrl: "https://example.com/picture.png" };
  await cloud.approveMacLink(started.userCode, user.id, profile);
  const [first, second] = await Promise.all([mac.pollCloudLink(), mac.pollCloudLink()]);
  assert.deepEqual(first, { status: "linked", email: user.email, profile });
  assert.deepEqual(second, first);
  assert.deepEqual(await mac.cloudLinkState(), { linked: true, cloud: CLOUD, email: user.email, profile });
  assert.equal(tables.mac_link_requests.length, 0);
  assert.ok(!JSON.stringify(tables.mac_cloud_link).includes("Mika"));
  assert.ok(!("profile" in await cloud.macLinkInfo({ linkId: "l", macId: "mac", macName: "Mac", userId: user.id })));
  await mac.unlinkCloud();
  assert.deepEqual(await mac.cloudLinkState(), { linked: false, cloud: CLOUD, pending: null });
});

test("a new account can link with an empty profile without replacing any local fields", async () => {
  const started = await mac.startCloudLink(true);
  const { data: { user } } = await admin.auth.admin.createUser({ email: "new@example.com" });
  await cloud.approveMacLink(started.userCode, user!.id, {});
  assert.deepEqual(await mac.cloudLinkState(), { linked: true, email: user!.email, profile: {}, cloud: CLOUD });
});

test("approving a different account releases the previous account's sharing grant", async () => {
  await linkThisMac("first@example.com");
  const next = await mac.startCloudLink(true);
  await approve(next.userCode, "second@example.com");
  assert.equal((await mac.pollCloudLink()).status, "linked");
  const user = [...users.values()].find(entry => entry.email === "second@example.com")!;
  assert.deepEqual(tables.mac_links.map(row => row.user_id), [user.id]);
});
