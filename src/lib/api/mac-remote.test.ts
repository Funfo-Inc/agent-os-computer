import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";

import { admin, resetFakes, stub, tables, users } from "./mac-sharing.fakes";

stub("server-only", {});
stub("../supabase/server", { supabaseAdmin: () => admin });
stub("../r2/client", { presignPut: async () => "", headObject: async () => ({ exists: false }), deleteObject: async () => {} });

let remote: typeof import("./mac-remote");
before(async () => { remote = await import("./mac-remote"); });

const ACCOUNT = "a".repeat(32);
const ZONE = "b".repeat(32);
const ENV = {
  CLOUDFLARE_MAC_API_TOKEN: "test-token",
  CLOUDFLARE_MAC_ACCOUNT_ID: ACCOUNT,
  CLOUDFLARE_MAC_ZONE_ID: ZONE,
  MAC_REMOTE_DOMAIN: "agent-os.computer",
};

// --- A Cloudflare in memory -------------------------------------------------------

type FakeTunnel = { id: string; name: string; status: string; deleted?: boolean; connections: number };
const cf = {
  tunnels: new Map<string, FakeTunnel>(),
  records: new Map<string, { name: string; content: string; proxied: boolean }>(),
  calls: [] as string[],
  failNext: null as string | null,
};
let counter = 0;
const hex32 = () => (++counter).toString(16).padStart(32, "0");
const uuid = () => { const h = hex32(); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };

function reply(status: number, result: unknown, errors: { code: number; message: string }[] = []) {
  return new Response(JSON.stringify({ success: status < 400, result, errors }), { status, headers: { "Content-Type": "application/json" } });
}

async function fakeCloudflare(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const path = url.pathname.replace("/client/v4", "");
  cf.calls.push(`${method} ${path}`);
  assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-token");
  if (cf.failNext && `${method} ${path}`.startsWith(cf.failNext)) {
    cf.failNext = null;
    return reply(500, null, [{ code: 1000, message: "broken" }]);
  }
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  let match: RegExpMatchArray | null;
  if (method === "POST" && path === `/accounts/${ACCOUNT}/cfd_tunnel`) {
    assert.equal(body.config_src, "local");
    const tunnel = { id: uuid(), name: body.name, status: "inactive", connections: 0 };
    cf.tunnels.set(tunnel.id, tunnel);
    return reply(200, { id: tunnel.id, name: tunnel.name });
  }
  if ((match = path.match(new RegExp(`^/accounts/${ACCOUNT}/cfd_tunnel/([0-9a-f-]+)(/token|/connections)?$`)))) {
    const tunnel = cf.tunnels.get(match[1]);
    if (!tunnel || tunnel.deleted) return reply(404, null, [{ code: 1003, message: "not found" }]);
    if (match[2] === "/token" && method === "GET") return reply(200, `eyJ${tunnel.id}-secret-token`);
    if (match[2] === "/connections" && method === "DELETE") { tunnel.connections = 0; return reply(200, null); }
    if (!match[2] && method === "GET") return reply(200, { id: tunnel.id, status: tunnel.status, deleted_at: null });
    if (!match[2] && method === "DELETE") {
      if (tunnel.connections > 0) return reply(400, null, [{ code: 1022, message: "active connections" }]);
      tunnel.deleted = true;
      return reply(200, { id: tunnel.id });
    }
  }
  if (method === "POST" && path === `/zones/${ZONE}/dns_records`) {
    assert.equal(body.type, "CNAME");
    assert.equal(body.proxied, true);
    const id = hex32();
    cf.records.set(id, { name: body.name, content: body.content, proxied: body.proxied });
    return reply(200, { id });
  }
  if ((match = path.match(new RegExp(`^/zones/${ZONE}/dns_records/([0-9a-f]{32})$`)))) {
    if (!cf.records.has(match[1])) return reply(404, null, [{ code: 81044, message: "not found" }]);
    if (method === "GET") return reply(200, { id: match[1] });
    if (method === "DELETE") { cf.records.delete(match[1]); return reply(200, { id: match[1] }); }
  }
  return reply(400, null, [{ code: 7003, message: `unexpected ${method} ${path}` }]);
}

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

function setUp(env: Record<string, string> = ENV) {
  resetFakes();
  cf.tunnels.clear(); cf.records.clear(); cf.calls.length = 0; cf.failNext = null;
  for (const key of [...Object.keys(ENV), "WORKSPACE_CREATOR_EMAILS"]) {
    if (!(key in savedEnv)) savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, env);
  process.env.WORKSPACE_CREATOR_EMAILS = "invited@example.com";
  globalThis.fetch = fakeCloudflare as typeof fetch;
}

beforeEach(() => setUp());
test.after(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

function account(email: string) {
  const id = `00000000-0000-4000-8000-${String(users.size + 1).padStart(12, "0")}`;
  users.set(id, { id, email });
  return id;
}
function linkFor(userId: string, macId = "mac-0123456789abcdef") {
  return { linkId: "link-1", userId, macId, macName: "Wei's MacBook" };
}

async function refusal(promise: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await promise;
  } catch (error) {
    const { status, message } = error as { status: number; message: string };
    return { status, message };
  }
  assert.fail("expected a refusal");
}

// --- Tests ------------------------------------------------------------------------

test("settings: all four or nothing, and ids that look like Cloudflare's", () => {
  assert.deepEqual(remote.macRemoteConfig(ENV), { apiToken: "test-token", accountId: ACCOUNT, zoneId: ZONE, domain: "agent-os.computer" });
  assert.equal(remote.macRemoteConfig({ ...ENV, MAC_REMOTE_DOMAIN: "" }), null);
  assert.equal(remote.macRemoteConfig({ ...ENV, CLOUDFLARE_MAC_ZONE_ID: "zone" }), null);
  assert.equal(remote.macRemoteConfig({ ...ENV, MAC_REMOTE_DOMAIN: "https://agent-os.computer" }), null);
  assert.equal(remote.macRemoteConfig({}), null);
});

test("an address is mac- and 12 random letters and digits", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const label = remote.newMacLabel();
    assert.match(label, /^mac-[a-z0-9]{12}$/);
    seen.add(label);
  }
  assert.equal(seen.size, 200);
});

test("not set up: the Mac is told so, and nothing is listed", async () => {
  setUp({} as Record<string, string>);
  const user = account("invited@example.com");
  assert.deepEqual(await refusal(remote.openMacRemote(linkFor(user))), {
    status: 503, message: "Using a Mac from other devices isn't set up on Agent OS Cloud yet.",
  });
  assert.deepEqual(await remote.listMacs(user), []);
  await remote.closeMacRemote(linkFor(user));
  assert.equal(cf.calls.length, 0);
});

test("an account that wasn't invited gets no address", async () => {
  const user = account("someone@example.com");
  const answer = await refusal(remote.openMacRemote(linkFor(user)));
  assert.equal(answer.status, 403);
  assert.equal(cf.calls.length, 0, "nothing made in Cloudflare");
  // A member of an agent computer was invited by its team.
  tables.tenant_members = [{ tenant_id: "t1", user_id: user, role: "member" }];
  const grant = await remote.openMacRemote(linkFor(user));
  assert.match(grant.address, /^https:\/\/mac-[a-z0-9]{12}\.agent-os\.computer$/);
});

test("turning on makes one tunnel and one address, and the same ones after", async () => {
  const user = account("invited@example.com");
  const first = await remote.openMacRemote(linkFor(user), { macName: "  Wei's\nMacBook Pro " });
  assert.match(first.address, /^https:\/\/mac-[a-z0-9]{12}\.agent-os\.computer$/);
  assert.equal(cf.tunnels.size, 1);
  const [tunnel] = [...cf.tunnels.values()];
  assert.equal(tunnel.name, `agent-os-${new URL(first.address).hostname.split(".")[0]}`);
  assert.equal(first.token, `eyJ${tunnel.id}-secret-token`);
  const [record] = [...cf.records.values()];
  assert.deepEqual(record, { name: new URL(first.address).hostname, content: `${tunnel.id}.cfargotunnel.com`, proxied: true });
  const [row] = tables.mac_remote_tunnels;
  assert.equal(row.mac_name, "Wei's MacBook Pro");
  assert.equal(row.tunnel_id, tunnel.id);
  assert.ok(row.dns_record_id);

  const again = await remote.openMacRemote(linkFor(user));
  assert.deepEqual(again, first, "the same address, so approved browsers still work");
  assert.equal(cf.tunnels.size, 1);
  assert.equal(cf.records.size, 1);

  // The address deleted by hand is made again for the same tunnel.
  cf.records.clear();
  const remade = await remote.openMacRemote(linkFor(user));
  assert.equal(remade.address, first.address);
  assert.equal(cf.records.size, 1);

  // The tunnel deleted by hand: a new address and tunnel, the old address gone.
  tunnel.deleted = true;
  const fresh = await remote.openMacRemote(linkFor(user));
  assert.notEqual(fresh.address, first.address);
  assert.equal(tables.mac_remote_tunnels.length, 1);
  assert.equal([...cf.records.values()].filter((r) => r.name === new URL(first.address).hostname).length, 0);
});

test("a failure half way leaves nothing behind in Cloudflare or here", async () => {
  const user = account("invited@example.com");
  cf.failNext = `POST /zones/${ZONE}/dns_records`;
  const answer = await refusal(remote.openMacRemote(linkFor(user)));
  assert.deepEqual(answer, { status: 503, message: "Agent OS Cloud couldn't give this Mac an address. Try again." });
  assert.equal([...cf.tunnels.values()].filter((t) => !t.deleted).length, 0);
  assert.equal(cf.records.size, 0);
  assert.equal((tables.mac_remote_tunnels ?? []).length, 0);
});

test("turning off deletes the address and the tunnel, even one still connected", async () => {
  const user = account("invited@example.com");
  await remote.openMacRemote(linkFor(user));
  const [tunnel] = [...cf.tunnels.values()];
  tunnel.status = "healthy";
  tunnel.connections = 2;
  await remote.closeMacRemote(linkFor(user));
  assert.equal(tunnel.deleted, true);
  assert.equal(cf.records.size, 0);
  assert.equal(tables.mac_remote_tunnels.length, 0);
  // Twice is fine.
  await remote.closeMacRemote(linkFor(user));

  // Cloudflare failing keeps the row, to try again.
  await remote.openMacRemote(linkFor(user));
  cf.failNext = `DELETE /zones/${ZONE}/dns_records/`;
  assert.equal((await refusal(remote.closeMacRemote(linkFor(user)))).status, 503);
  assert.equal(tables.mac_remote_tunnels.length, 1);
  await remote.closeMacRemote(linkFor(user));
  assert.equal(tables.mac_remote_tunnels.length, 0);
});

test("the computer menu lists the person's own Macs, online first", async () => {
  const user = account("invited@example.com");
  const other = account("other@example.com");
  process.env.WORKSPACE_CREATOR_EMAILS = "invited@example.com,other@example.com";
  const office = await remote.openMacRemote(linkFor(user, "mac-office-0000000000"), { macName: "Office iMac" });
  const laptop = await remote.openMacRemote(linkFor(user, "mac-laptop-0000000000"), { macName: "MacBook" });
  await remote.openMacRemote(linkFor(other), { macName: "Someone else's" });
  const laptopTunnel = [...cf.tunnels.values()].find((t) => laptop.token.includes(t.id))!;
  laptopTunnel.status = "healthy";

  const macs = await remote.listMacs(user);
  assert.deepEqual(macs.map(({ name, address, online }) => ({ name, address, online })), [
    { name: "MacBook", address: laptop.address, online: true },
    { name: "Office iMac", address: office.address, online: false },
  ]);
  assert.ok(macs.every((mac) => !("token" in mac)), "never the tunnel's key");

  // A tunnel deleted in Cloudflare is not listed.
  laptopTunnel.deleted = true;
  assert.deepEqual((await remote.listMacs(user)).map((mac) => mac.name), ["Office iMac"]);
});

test("ten Macs per account at most", async () => {
  const user = account("invited@example.com");
  for (let i = 0; i < remote.MACS_PER_ACCOUNT; i++) {
    await remote.openMacRemote(linkFor(user, `mac-${String(i).padStart(16, "0")}`));
  }
  const answer = await refusal(remote.openMacRemote(linkFor(user, "mac-one-too-many-000")));
  assert.equal(answer.status, 409);
  // One already open still gets its address.
  await remote.openMacRemote(linkFor(user, `mac-${"0".repeat(16)}`));
});
