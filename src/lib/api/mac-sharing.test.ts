import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";

import {
  ACCOUNT_SHARE_CAP_BYTES,
  accountShareKey,
  bearerToken,
  cleanMacName,
  cleanShareFilename,
  formatUserCode,
  isAccountShareKeyFor,
  isProgramFilename,
  MAC_LINK_REQUESTS_PER_ADDRESS,
  newUserCode,
  normalizeUserCode,
  overAccountAllowance,
  requesterHash,
} from "./mac-sharing-helpers";
import { publicFileHeaders } from "./public-files-helpers";

import { admin, missingColumns, objects, removed, resetFakes, stub, tables, users } from "./mac-sharing.fakes";

stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => admin });
stub("../r2/client", {
  presignPut: async (key: string, options: { contentLength?: number }) => `https://r2.test/${key}?length=${options.contentLength}`,
  headObject: async (key: string) => ({ exists: objects.has(key), contentLength: objects.get(key) ?? null }),
  deleteObject: async (key: string) => { objects.delete(key); removed.push(key); },
});

let api: typeof import("./mac-sharing");
before(async () => { api = await import("./mac-sharing"); });
const ORIGIN = "https://www.agent-os.sh";
const MAC = "mac-0123456789abcdef";

beforeEach(resetFakes);

/** Link a Mac for `email` the way the Mac and the page do it, and return its token. */
async function linkMac(email: string, macId = MAC): Promise<string> {
  const started = await api.startMacLink({ macId, macName: "Wei's MacBook", origin: ORIGIN });
  await api.prepareMacLinkSignIn({ userCode: started.userCode, email, locale: "en" });
  const user = [...users.values()].find(candidate => candidate.email === email)!;
  assert.equal(await api.approveMacLink(started.userCode, user.id), true);
  const polled = await api.pollMacLink(started.deviceCode);
  assert.equal(polled.status, "linked");
  return (polled as { token: string }).token;
}

// --- Helpers -----------------------------------------------------------------

test("user codes avoid look-alike characters and read either way", () => {
  for (let i = 0; i < 50; i++) assert.match(newUserCode(), /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(normalizeUserCode("abcd-efgh"), "ABCDEFGH");
  assert.equal(normalizeUserCode("ABCD EFGH"), "ABCDEFGH");
  assert.equal(normalizeUserCode("ABCD-EFG0"), null, "0 is never issued");
  assert.equal(formatUserCode("ABCDEFGH"), "ABCD-EFGH");
});

test("names from the Mac are cleaned to one line, file names to their last part", () => {
  assert.equal(cleanMacName("  Wei's\nMacBook\tPro  "), "Wei's MacBook Pro");
  assert.equal(cleanMacName("   "), null);
  assert.equal(cleanShareFilename("users/me/workspace/report.html"), "report.html");
  assert.equal(cleanShareFilename("..\\..\\evil.txt"), "evil.txt");
  assert.equal(cleanShareFilename(".."), null);
});

test("an upload key belongs to one account only", () => {
  const me = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  const key = accountShareKey(me, "11111111-1111-4111-8111-111111111111");
  assert.equal(isAccountShareKeyFor(me, key), true);
  assert.equal(isAccountShareKeyFor(other, key), false);
  assert.equal(isAccountShareKeyFor(me, `public-files/${me}/x`), false);
  assert.equal(isAccountShareKeyFor(me, `account-shares/${me}/../${other}/x`), false);
});

test("bearer tokens and the 1 GB allowance", () => {
  assert.equal(bearerToken(`Bearer ${"a".repeat(43)}`), "a".repeat(43));
  assert.equal(bearerToken("Bearer short"), null);
  assert.equal(bearerToken(null), null);
  assert.equal(overAccountAllowance(ACCOUNT_SHARE_CAP_BYTES - 10, 0, 10), false);
  assert.equal(overAccountAllowance(ACCOUNT_SHARE_CAP_BYTES - 10, 0, 11), true);
  assert.equal(overAccountAllowance(ACCOUNT_SHARE_CAP_BYTES, 100, 100), false, "replacing a file counts only the difference");
});

test("a free share's HTML shows only inside the share page; a member's as before", () => {
  const html = { filename: "page.html", mime_type: "text/html" };
  assert.match(publicFileHeaders({ ...html, kind: "account" }, false).get("content-disposition")!, /^attachment;/);
  assert.match(publicFileHeaders({ ...html, kind: "account" }, false, true).get("content-disposition")!, /^inline;/);
  assert.match(publicFileHeaders({ ...html, kind: "member" }, false).get("content-disposition")!, /^inline;/);
  assert.match(publicFileHeaders({ filename: "a.png", mime_type: "image/png", kind: "account" }, false).get("content-disposition")!, /^inline;/);
  const svg = { filename: "a.svg", mime_type: "image/svg+xml", kind: "account" as const };
  assert.match(publicFileHeaders(svg, false).get("content-disposition")!, /^attachment;/);
  assert.match(publicFileHeaders(svg, false, true).get("content-disposition")!, /^inline;/);
});

test("a free share's page is framed with scripts only; a member's keeps links that open windows", () => {
  const html = { filename: "page.html", mime_type: "text/html" };
  const account = publicFileHeaders({ ...html, kind: "account" }, false, true).get("content-security-policy")!;
  assert.match(account, /^sandbox allow-scripts;/);
  assert.doesNotMatch(account, /allow-popups|allow-modals|allow-downloads|allow-forms/);
  assert.match(account, /connect-src 'none'/);
  const member = publicFileHeaders({ ...html, kind: "member" }, false).get("content-security-policy")!;
  assert.match(member, /^sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals;/);
  assert.equal(publicFileHeaders(html, false).get("content-security-policy"), member, "an agent's file link is served as before");
});

test("programs and installers are recognised by their last extension", () => {
  for (const name of ["setup.exe", "Setup.EXE", "setup.exe. ", "a.tar.dmg", "app.apk", "macro.xlsm", "run.ps1", "x.msi", "Thing.pkg"]) {
    assert.equal(isProgramFilename(name), true, name);
  }
  for (const name of ["report.html", "data.csv", "code.js", "build.sh", "archive.zip", "photo.jpg", "notes", "exe", "a.exe.txt", "deck.pptx"]) {
    assert.equal(isProgramFilename(name), false, name);
  }
});

test("a requester is a keyed hash of the address, never the address", () => {
  const one = requesterHash("203.0.113.7", "secret-a");
  assert.match(one!, /^[0-9a-f]{64}$/);
  assert.equal(requesterHash(" 203.0.113.7 ", "secret-a"), one);
  assert.notEqual(requesterHash("203.0.113.7", "secret-b"), one, "another key, another hash");
  assert.notEqual(requesterHash("203.0.113.8", "secret-a"), one);
  assert.equal(requesterHash("", "secret-a"), null);
  assert.equal(requesterHash("unknown", "secret-a"), null);
});

// --- Linking -----------------------------------------------------------------

test("linking: one network address gets its own share of requests", async () => {
  const mine = requesterHash("203.0.113.7", "k");
  for (let i = 0; i < MAC_LINK_REQUESTS_PER_ADDRESS; i++) {
    await api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN, requester: mine });
  }
  await assert.rejects(api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN, requester: mine }),
    (error: { status: number }) => error.status === 429);
  await api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN, requester: requesterHash("198.51.100.1", "k") });
  await api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN, requester: null });
  assert.equal(tables.mac_link_requests.filter(row => row.requester === mine).length, MAC_LINK_REQUESTS_PER_ADDRESS);
});

test("linking: before the requester column exists, requests still start", async () => {
  missingColumns.add("mac_link_requests.requester");
  const started = await api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN, requester: requesterHash("203.0.113.7", "k") });
  assert.match(started.userCode, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(tables.mac_link_requests.length, 1);
  assert.equal(tables.mac_link_requests[0].requester, undefined);
});

test("linking: the token comes once, after approval, for the approving account", async () => {
  const started = await api.startMacLink({ macId: MAC, macName: "Wei's MacBook", origin: ORIGIN });
  assert.equal(started.verificationUrl, `${ORIGIN}/auth/mac?code=${started.userCode}`);
  assert.deepEqual(await api.pollMacLink(started.deviceCode), { status: "pending" });
  await api.prepareMacLinkSignIn({ userCode: started.userCode, email: "new@example.com", locale: "ja" });
  const user = [...users.values()][0];
  assert.equal(user.email, "new@example.com", "an address with no account gets a free one");
  assert.equal(await api.approveMacLink(started.userCode, user.id), true);
  assert.equal(await api.approveMacLink(started.userCode, user.id), false, "a code is approved once");
  const linked = await api.pollMacLink(started.deviceCode);
  assert.equal(linked.status, "linked");
  assert.equal((linked as { email: string }).email, "new@example.com");
  await assert.rejects(api.pollMacLink(started.deviceCode), (error: { status: number }) => error.status === 410, "the token is handed out once");
  const link = await api.macLinkFromHeader(`Bearer ${(linked as { token: string }).token}`);
  assert.equal(link?.userId, user.id);
  assert.equal(link?.macId, MAC);
  assert.equal(await api.macLinkFromHeader(`Bearer ${"x".repeat(43)}`), null);
});

test("linking: an existing account is used as it is, and emailed codes are capped per request", async () => {
  await admin.auth.admin.createUser({ email: "member@example.com" });
  const started = await api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN });
  for (let i = 0; i < 5; i++) await api.prepareMacLinkSignIn({ userCode: started.userCode, email: "member@example.com", locale: "en" });
  assert.equal(users.size, 1);
  await assert.rejects(api.prepareMacLinkSignIn({ userCode: started.userCode, email: "member@example.com", locale: "en" }),
    (error: { status: number }) => error.status === 429);
  await assert.rejects(api.prepareMacLinkSignIn({ userCode: "ZZZZZZZZ", email: "x@example.com", locale: "en" }),
    (error: { status: number }) => error.status === 410, "no account is made without an open request");
  assert.equal(users.size, 1);
});

test("linking: an expired request can't be approved or polled", async () => {
  const started = await api.startMacLink({ macId: MAC, macName: "Mac", origin: ORIGIN });
  tables.mac_link_requests[0].expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal(await api.approveMacLink(started.userCode, "someone"), false);
  await assert.rejects(api.pollMacLink(started.deviceCode), (error: { status: number }) => error.status === 410);
  await assert.rejects(api.startMacLink({ macId: "short", macName: "Mac", origin: ORIGIN }), (error: { status: number }) => error.status === 400);
});

test("linking the same Mac again replaces its token", async () => {
  const first = await linkMac("me@example.com");
  const second = await linkMac("me@example.com");
  assert.equal(tables.mac_links.length, 1);
  assert.equal(await api.macLinkFromHeader(`Bearer ${first}`), null);
  assert.notEqual(await api.macLinkFromHeader(`Bearer ${second}`), null);
});

// --- Sharing -----------------------------------------------------------------

async function share(token: string, source: string, size: number, publicId?: string) {
  const link = (await api.macLinkFromHeader(`Bearer ${token}`))!;
  const reserved = await api.reserveAccountShareUpload(link, { source, filename: `${source}.txt`, sizeBytes: size, publicId });
  assert.match(reserved.uploadUrl, new RegExp(`length=${size}$`), "the upload address is signed for the declared size");
  objects.set(reserved.key, size);
  return { link, reserved, publication: await api.finishAccountShare(link, { source, filename: `${source}.txt`, key: reserved.key, publicId }) };
}

test("sharing: reserve, upload, finish; update replaces the bytes; stop removes them", async () => {
  const token = await linkMac("me@example.com");
  const { link, reserved, publication } = await share(token, "agent/notes", 100);
  assert.equal(publication?.sizeBytes, 100);
  assert.equal(publication?.filename, "agent/notes.txt".split("/").pop());
  assert.match(reserved.key, /^account-shares\//);
  const found = await api.accountShareForSource(link, "agent/notes");
  assert.equal(found?.publicId, publication?.publicId);

  await assert.rejects(share(token, "agent/notes", 50), (error: { status: number }) => error.status === 409, "a second share of the same file needs its publicId");
  const updated = await share(token, "agent/notes", 200, publication!.publicId);
  assert.equal(updated.publication?.publicId, publication?.publicId, "the link stays the same");
  assert.equal(updated.publication?.sizeBytes, 200);
  assert.ok(removed.includes(reserved.key), "the replaced snapshot is deleted");

  await api.stopAccountShare(link, { source: "agent/notes", publicId: publication!.publicId });
  assert.equal(await api.accountShareForSource(link, "agent/notes"), null);
  assert.ok(removed.includes(updated.reserved.key));
});

test("sharing: the size and allowance are checked against what arrived", async () => {
  const token = await linkMac("me@example.com");
  const link = (await api.macLinkFromHeader(`Bearer ${token}`))!;
  await assert.rejects(api.reserveAccountShareUpload(link, { source: "a", filename: "a.bin", sizeBytes: 26 * 1024 * 1024 }),
    (error: { status: number }) => error.status === 413);
  const reserved = await api.reserveAccountShareUpload(link, { source: "a", filename: "a.bin", sizeBytes: 10 });
  objects.set(reserved.key, 30 * 1024 * 1024);
  await assert.rejects(api.finishAccountShare(link, { source: "a", filename: "a.bin", key: reserved.key }),
    (error: { status: number }) => error.status === 409);
  assert.ok(removed.includes(reserved.key), "an oversized upload is deleted");
  tables.account_file_shares = [{ owner_user_id: link.userId, mac_id: "other-mac-000000000", source: "big", public_id: "x".repeat(32),
    size_bytes: ACCOUNT_SHARE_CAP_BYTES - 5, r2_key: "k", taken_down_at: null, updated_at: new Date(0).toISOString() }];
  await assert.rejects(api.reserveAccountShareUpload(link, { source: "b", filename: "b.txt", sizeBytes: 6 }),
    (error: { status: number }) => error.status === 413, "1 GB across the account, every Mac together");
});

test("sharing: a key from another account is refused, and nothing is shared without a link", async () => {
  const mine = await linkMac("me@example.com");
  const theirs = await linkMac("them@example.com", "mac-fedcba9876543210");
  const theirLink = (await api.macLinkFromHeader(`Bearer ${theirs}`))!;
  const reserved = await api.reserveAccountShareUpload(theirLink, { source: "x", filename: "x.txt", sizeBytes: 5 });
  objects.set(reserved.key, 5);
  const myLink = (await api.macLinkFromHeader(`Bearer ${mine}`))!;
  await assert.rejects(api.finishAccountShare(myLink, { source: "x", filename: "x.txt", key: reserved.key }),
    (error: { status: number }) => error.status === 400);
  await api.unlinkMac(myLink);
  assert.equal(await api.macLinkFromHeader(`Bearer ${mine}`), null);
});

test("sharing: a taken-down file can't be shared again from the same source", async () => {
  const token = await linkMac("me@example.com");
  const { link, publication } = await share(token, "agent/page", 10);
  tables.account_file_shares[0].taken_down_at = new Date().toISOString();
  await assert.rejects(api.reserveAccountShareUpload(link, { source: "agent/page", filename: "page.html", sizeBytes: 10, publicId: publication!.publicId }),
    (error: { status: number }) => error.status === 403);
  assert.equal((await api.accountShareUsage(link.userId)).usedBytes, 0, "taken-down files don't count against the allowance");
});

test("sharing: programs and installers are refused before and after the upload", async () => {
  const token = await linkMac("me@example.com");
  const link = (await api.macLinkFromHeader(`Bearer ${token}`))!;
  await assert.rejects(api.reserveAccountShareUpload(link, { source: "a", filename: "Setup.exe", sizeBytes: 10 }),
    (error: { status: number; message: string }) => error.status === 415 && error.message === "Programs and installers can't be shared.");
  const reserved = await api.reserveAccountShareUpload(link, { source: "a", filename: "notes.txt", sizeBytes: 10 });
  objects.set(reserved.key, 10);
  await assert.rejects(api.finishAccountShare(link, { source: "a", filename: "notes.dmg", key: reserved.key }),
    (error: { status: number }) => error.status === 415, "renamed between the two steps");
  assert.ok(removed.includes(reserved.key), "the refused upload is deleted");
  assert.equal(await api.accountShareForSource(link, "a"), null);
});

test("sharing: with a share domain, the cloud names the link there", async () => {
  const before = process.env.PUBLIC_SHARE_ORIGIN;
  try {
    delete process.env.PUBLIC_SHARE_ORIGIN;
    const token = await linkMac("me@example.com");
    const plain = await share(token, "agent/one", 10);
    assert.equal((plain.publication as { url?: string }).url, undefined, "without one, the Mac uses its cloud's address");
    process.env.PUBLIC_SHARE_ORIGIN = "https://files.agent-os.link";
    const found = await api.accountShareForSource(plain.link, "agent/one");
    assert.equal(found?.url, `https://files.agent-os.link/p/files/${plain.publication!.publicId}`);
  } finally {
    if (before === undefined) delete process.env.PUBLIC_SHARE_ORIGIN; else process.env.PUBLIC_SHARE_ORIGIN = before;
  }
});
