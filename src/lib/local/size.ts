import "server-only";

import { bridgeRequest, hostBridge } from "@/lib/local/host-bridge";
import type { LocalSizeStatus } from "@/lib/local/size-status";

/**
 * The Mac app's VM size, asked of the process that runs the VM (the host
 * bridge, `Bridge.swift`). It saves the choice and restarts into it; this
 * side only reads what it says and passes the owner's two requests on.
 *
 * Null where there is no size to change: no bridge (the cloud, or
 * `local/up.sh`), or a Mac app from before sizes could be chosen, whose
 * bridge does not know the route. The web app can be newer than the Mac app
 * around it: a release replaces the web app, and only downloading the app
 * again replaces the VM tool.
 */
export async function localSizeStatus(): Promise<LocalSizeStatus | null> {
  if (!hostBridge()) return null;
  try {
    return await bridgeRequest<LocalSizeStatus>("/size");
  } catch (error) {
    if (error instanceof Error && error.message === "not found") return null;
    throw error;
  }
}

/** Save the size the next start uses. Throws with the bridge's words for a size this Mac is not offered. */
export async function chooseLocalSize(memoryGb: number): Promise<LocalSizeStatus> {
  return await bridgeRequest<LocalSizeStatus>("/size", { memoryGb });
}

/** Stop the VM cleanly and start it again at the chosen size. Answers before it stops. */
export async function restartLocalAtSize(): Promise<LocalSizeStatus> {
  return await bridgeRequest<LocalSizeStatus>("/size/restart", {});
}
