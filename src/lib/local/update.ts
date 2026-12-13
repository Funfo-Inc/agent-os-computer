import "server-only";

import { bridgeRequest, hostBridge } from "@/lib/local/host-bridge";
import { LOCAL_UPDATE_OFF, type LocalUpdateStatus } from "@/lib/local/update-status";

/**
 * Updates of the Mac app, asked of the process that runs the VM (the host
 * bridge). Everything an update does happens out there: it fetches the new
 * version, makes it ready beside the one in use, and restarts into it when
 * told to. This side only reads what it says and passes the person's three
 * requests on.
 *
 * Without a bridge (the cloud, or `local/up.sh`) there is nothing to update
 * from here, and the answer is `off`.
 */
export async function localUpdateStatus(): Promise<LocalUpdateStatus> {
  if (!hostBridge()) return LOCAL_UPDATE_OFF;
  return await bridgeRequest<LocalUpdateStatus>("/update");
}

/** Look for a newer version now. Answers once the look is done. */
export async function checkLocalUpdate(): Promise<LocalUpdateStatus> {
  return await bridgeRequest<LocalUpdateStatus>("/update/check", {}, 60_000);
}

/**
 * Install: restart into the new version when it is ready, or fetch it and
 * restart then. Throws with the bridge's own words when there is nothing to
 * install.
 */
export async function applyLocalUpdate(): Promise<LocalUpdateStatus> {
  return await bridgeRequest<LocalUpdateStatus>("/update/apply", {});
}

export async function setLocalUpdateAutomatic(automatic: boolean): Promise<LocalUpdateStatus> {
  return await bridgeRequest<LocalUpdateStatus>("/update/settings", { automatic });
}
