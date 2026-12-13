import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { before, beforeEach, test } from "node:test";

/**
 * The Mac web app's side of using this Mac from other devices: it asks the
 * Mac app (the bridge) first, the cloud only after a yes there, and hands the
 * cloud's answer back to the Mac app with the ticket from that yes.
 */

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

class CloudSharingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Call = { path: string; body?: unknown; timeout?: number };
const bridge = {
  calls: [] as Call[],
  status: { on: false, waiting: false, tunnel: { state: "off" }, devices: [] } as Record<string, unknown> | null,
  turnOn: { ok: true, ticket: "ticket-1" } as Record<string, unknown>,
};
const cloud = {
  calls: [] as { path: string; method: string; body?: unknown }[],
  answer: { status: 200, body: { address: "https://mac-abcdefghijkl.agent-os.computer", token: "eyJ-tunnel-key" } } as { status: number; body: Record<string, unknown> },
  linked: true,
};

stub("server-only", {});
stub("./host-bridge", {
  hostBridge: () => (bridge.status ? { url: "unix:/bridge", secret: "s" } : null),
  bridgeRequest: async (path: string, body?: unknown, timeout?: number) => {
    bridge.calls.push({ path, body, timeout });
    if (!bridge.status) throw new Error("not found");
    if (path === "/remote/turn-on") return bridge.turnOn;
    if (path === "/remote/tunnel") {
      bridge.status = { ...bridge.status, on: true, address: (body as { address: string }).address, tunnel: { state: "connecting" } };
      return bridge.status;
    }
    if (path === "/remote/turn-off") { bridge.status = { ...bridge.status, on: false, address: undefined }; return { ok: true }; }
    if (path === "/remote/devices/remove") throw new Error("There is no such browser.");
    return bridge.status;
  },
});
stub("./cloud-sharing", {
  CloudSharingError,
  cloudLinkState: async () => ({ linked: cloud.linked }),
  askCloudAsThisMac: async (path: string, method: string, body?: unknown) => {
    cloud.calls.push({ path, method, body });
    if (cloud.answer.status === 401) throw new CloudSharingError(401, "This Mac is no longer linked.");
    return cloud.answer;
  },
  cloudRefusal: (answer: { status: number; body: Record<string, unknown> }, fallback: string) =>
    new CloudSharingError(answer.status, typeof answer.body.error === "string" ? answer.body.error : fallback),
});
stub("./host-identity", { hostIdentity: async () => ({ computerName: "Wei's MacBook Pro" }) });

let remote: typeof import("./remote-access");
before(async () => { remote = await import("./remote-access"); });

beforeEach(() => {
  bridge.calls.length = 0;
  bridge.status = { on: false, waiting: false, tunnel: { state: "off" }, devices: [] };
  bridge.turnOn = { ok: true, ticket: "ticket-1" };
  cloud.calls.length = 0;
  cloud.answer = { status: 200, body: { address: "https://mac-abcdefghijkl.agent-os.computer", token: "eyJ-tunnel-key" } };
  cloud.linked = true;
});

async function refusal(promise: Promise<unknown>) {
  try { await promise; } catch (error) { return { status: (error as CloudSharingError).status, message: (error as Error).message }; }
  assert.fail("expected a refusal");
}

test("a Mac app from before this: not available, and nothing to turn on", async () => {
  bridge.status = null;
  const state = await remote.remoteAccessState();
  assert.equal(state.available, false);
  assert.equal((await refusal(remote.turnOnRemoteAccess())).message, "Update Agent OS on this Mac to use it from other devices.");
  assert.equal(cloud.calls.length, 0);
});

test("on: the Mac is asked first, the cloud after a yes, and the Mac gets the key with the ticket", async () => {
  const state = await remote.turnOnRemoteAccess();
  assert.deepEqual(bridge.calls.map((call) => call.path), ["/remote", "/remote/turn-on", "/remote/tunnel"]);
  assert.ok((bridge.calls[1].timeout ?? 0) >= 120_000, "waits for the person to answer");
  assert.deepEqual(cloud.calls, [{ path: "/api/mac/remote", method: "POST", body: { macName: "Wei's MacBook Pro" } }]);
  assert.deepEqual(bridge.calls[2].body, { ticket: "ticket-1", address: "https://mac-abcdefghijkl.agent-os.computer", token: "eyJ-tunnel-key" });
  assert.equal(state.on, true);
  assert.equal(state.address, "https://mac-abcdefghijkl.agent-os.computer");
  assert.ok(!JSON.stringify(state).includes("eyJ-tunnel-key"), "the key never reaches the page");
});

test("on: a no on the Mac, or a question already open, asks the cloud nothing", async () => {
  bridge.turnOn = { ok: false, why: "refused" };
  assert.equal((await refusal(remote.turnOnRemoteAccess())).message, "It wasn't turned on: it was cancelled on the Mac.");
  bridge.turnOn = { ok: false, why: "busy" };
  assert.equal((await refusal(remote.turnOnRemoteAccess())).message, "Agent OS is already asking on this Mac. Answer there.");
  assert.equal(cloud.calls.length, 0);
});

test("on: not linked, refused by the cloud, or unlinked there", async () => {
  cloud.linked = false;
  assert.equal((await refusal(remote.turnOnRemoteAccess())).message, "Link this Mac to an Agent OS Cloud account first.");
  assert.ok(!bridge.calls.some((call) => call.path === "/remote/turn-on"), "not asked on the Mac");
  cloud.linked = true;

  cloud.answer = { status: 403, body: { error: "Using a Mac from other devices is open to invited accounts for now." } };
  assert.deepEqual(await refusal(remote.turnOnRemoteAccess()), {
    status: 403, message: "Using a Mac from other devices is open to invited accounts for now.",
  });
  assert.ok(!bridge.calls.some((call) => call.path === "/remote/tunnel"));

  cloud.answer = { status: 401, body: {} };
  assert.equal((await refusal(remote.turnOnRemoteAccess())).message, "This Mac is no longer linked. Link it again, then turn this on.");
});

test("off: the Mac first, then the cloud, which may fail without keeping it on", async () => {
  await remote.turnOnRemoteAccess();
  cloud.calls.length = 0;
  cloud.answer = { status: 503, body: {} };
  const state = await remote.turnOffRemoteAccess();
  assert.equal(state.on, false);
  assert.deepEqual(cloud.calls, [{ path: "/api/mac/remote", method: "DELETE", body: undefined }]);
  assert.ok(bridge.calls.findIndex((call) => call.path === "/remote/turn-off") >= 0);
});

test("remove: only an id the Mac could have made", async () => {
  assert.equal((await refusal(remote.removeRemoteDevice("../../x"))).status, 400);
  assert.deepEqual(await refusal(remote.removeRemoteDevice("0123456789abcdef")), { status: 404, message: "There is no such browser." });
});
