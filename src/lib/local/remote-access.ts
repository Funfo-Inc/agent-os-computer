import "server-only";

import { askCloudAsThisMac, cloudLinkState, cloudRefusal, CloudSharingError } from "./cloud-sharing";
import { bridgeRequest, hostBridge } from "./host-bridge";
import { hostIdentity } from "./host-identity";

/**
 * Using this Mac from other devices: the Settings side, in the Mac's own web
 * app (docs/plans/mac-remote-access.md, step 3).
 *
 * The Mac app keeps everything that decides who gets in
 * (local/mac/vm/Sources/agentos-vm/RemoteAccess.swift): the address, the
 * tunnel's key and the browsers it approved. This side reads that through the
 * bridge and does the one thing the Mac app cannot: ask Agent OS Cloud, with
 * this Mac's link, for its address and tunnel. Turning it on is asked on the
 * Mac itself first, and the cloud is asked only after a yes there: this web
 * app is reachable from inside the VM, so its own say-so proves nothing.
 */

export type RemoteDevice = { id: string; name: string; approvedAt: string; lastSeen: string };

export type RemoteAccessState = {
  /** The Mac app can do this (a Mac app from before it cannot). */
  available: boolean;
  /** Linked to an Agent OS Cloud account, which gives the address. */
  linked: boolean;
  on: boolean;
  address?: string;
  /** off, fetching (the tunnel's program, once), connecting, connected, failed. */
  tunnel: { state: string; detail?: string | null };
  devices: RemoteDevice[];
  /** A browser is waiting for an answer on the Mac. */
  waiting: boolean;
};

type BridgeStatus = {
  on: boolean;
  address?: string;
  waiting: boolean;
  tunnel: { state: string; detail?: string | null };
  devices: RemoteDevice[];
};

const UNAVAILABLE: Omit<RemoteAccessState, "linked"> = {
  available: false, on: false, tunnel: { state: "off" }, devices: [], waiting: false,
};

/** How long the Mac app gives the person to answer, and a little more. */
const ASK_WAITS_MS = 130_000;

function fromBridge(status: BridgeStatus, linked: boolean): RemoteAccessState {
  return {
    available: true,
    linked,
    on: status.on === true,
    ...(typeof status.address === "string" ? { address: status.address } : {}),
    tunnel: status.tunnel ?? { state: "off" },
    devices: Array.isArray(status.devices) ? status.devices : [],
    waiting: status.waiting === true,
  };
}

async function bridgeStatus(): Promise<BridgeStatus | null> {
  if (!hostBridge()) return null;
  try {
    return await bridgeRequest<BridgeStatus>("/remote");
  } catch (error) {
    // A Mac app from before this has no such route.
    if (error instanceof Error && error.message === "not found") return null;
    throw new CloudSharingError(503, "Agent OS on this Mac didn't answer. Try again.");
  }
}

async function isLinked(): Promise<boolean> {
  return (await cloudLinkState().catch(() => null))?.linked === true;
}

export async function remoteAccessState(): Promise<RemoteAccessState> {
  const [status, linked] = await Promise.all([bridgeStatus(), isLinked()]);
  return status ? fromBridge(status, linked) : { ...UNAVAILABLE, linked };
}

/**
 * Asks on the Mac, then the cloud for this Mac's address and tunnel, then
 * hands both to the Mac app, which starts the tunnel.
 */
export async function turnOnRemoteAccess(): Promise<RemoteAccessState> {
  if (!(await bridgeStatus())) throw new CloudSharingError(409, "Update Agent OS on this Mac to use it from other devices.");
  if (!(await isLinked())) throw new CloudSharingError(409, "Link this Mac to an Agent OS Cloud account first.");
  const asked = await bridgeRequest<{ ok: boolean; ticket?: string; why?: string }>("/remote/turn-on", {}, ASK_WAITS_MS);
  if (!asked.ok || !asked.ticket) {
    throw new CloudSharingError(409, asked.why === "busy"
      ? "Agent OS is already asking on this Mac. Answer there."
      : "It wasn't turned on: it was cancelled on the Mac.");
  }
  const macName = (await hostIdentity().catch(() => null))?.computerName || "Mac";
  let answer: Awaited<ReturnType<typeof askCloudAsThisMac>>;
  try {
    answer = await askCloudAsThisMac("/api/mac/remote", "POST", { macName });
  } catch (error) {
    if (error instanceof CloudSharingError && error.status === 401) {
      throw new CloudSharingError(409, "This Mac is no longer linked. Link it again, then turn this on.");
    }
    throw error;
  }
  const address = answer.body.address;
  const token = answer.body.token;
  if (answer.status !== 200 || typeof address !== "string" || typeof token !== "string") {
    throw cloudRefusal(answer, "Agent OS Cloud couldn't give this Mac an address. Try again.");
  }
  const status = await bridgeRequest<BridgeStatus>("/remote/tunnel", { ticket: asked.ticket, address, token });
  return fromBridge(status, true);
}

/**
 * Off at once on this Mac (no browser gets in from here on), then the cloud
 * deletes the address and the tunnel. An unreachable cloud does not keep it
 * on: the Mac no longer runs the tunnel either way.
 */
export async function turnOffRemoteAccess(): Promise<RemoteAccessState> {
  if (!(await bridgeStatus())) throw new CloudSharingError(409, "Update Agent OS on this Mac to use it from other devices.");
  await bridgeRequest<{ ok: boolean; address?: string | null }>("/remote/turn-off", {});
  await askCloudAsThisMac("/api/mac/remote", "DELETE").catch(() => null);
  return remoteAccessState();
}

export async function removeRemoteDevice(id: string): Promise<RemoteAccessState> {
  if (!/^[0-9a-f]{16}$/.test(id)) throw new CloudSharingError(400, "There is no such browser.");
  try {
    const status = await bridgeRequest<BridgeStatus>("/remote/devices/remove", { id });
    return fromBridge(status, await isLinked());
  } catch (error) {
    if (error instanceof Error && error.message === "There is no such browser.") {
      throw new CloudSharingError(404, error.message);
    }
    throw error;
  }
}
