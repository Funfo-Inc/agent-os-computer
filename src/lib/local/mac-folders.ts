import "server-only";

import { bridgeRequest, hostBridge } from "./host-bridge";

/**
 * The folders coding agents work in on the Mac, picked in a browser that came
 * in by the Mac app's remote entrance (docs/mac-coding-folder.md, "From
 * another device"). In the Mac's own window the window's Finder dialog does
 * this, and the page never names a folder.
 *
 * The Mac app decides (local/mac/vm/Sources/agentos-vm/MacFolders.swift): it
 * adds a folder only for the session the remote entrance gave a browser this
 * Mac approved (RemoteAccess.swift), which it checks itself. This side passes
 * the browser's session on as it came and carries the answer back. Anything inside the VM can reach
 * this web app and be signed in as the owner, so a sign-in here proves
 * nothing to the Mac app.
 */

/**
 * The cookie the remote entrance sends an approved browser's session on as
 * (`PASS_ON` in remote_entrance.lua). The browser's own cookie has another
 * name (`__Host-agent_os_remote`) and never gets this far.
 */
export const REMOTE_PASS_COOKIE = "agent_os_remote";

export type MacFolderAction = "list" | "browse" | "add" | "remove";

export type MacFolderEntry = { name: string; path: string; repository: boolean };

export type MacFoldersAnswer =
  | { ok: true; agents: Record<string, string[]>; chosen?: { agent: string; folder: string } }
  | { ok: true; path: string; parent?: string; home: string; canChoose: boolean; entries: MacFolderEntry[]; truncated: boolean }
  | { ok: false; code: string; message?: string };

const UPDATE_MAC = { ok: false as const, code: "update_mac" };

/** Ask the Mac app. A Mac app from before this answers "not found", and the page then says to update it. */
export async function askMacFolders(
  action: MacFolderAction,
  pass: string,
  input: { agent?: string; folder?: string; path?: string; hidden?: boolean } = {},
): Promise<MacFoldersAnswer> {
  if (!hostBridge()) return { ok: false, code: "not_available" };
  try {
    return await bridgeRequest<MacFoldersAnswer>(`/host/coding/folders/${action}`, { pass, ...input }, 15_000);
  } catch (error) {
    if (error instanceof Error && error.message === "not found") return UPDATE_MAC;
    return { ok: false, code: "unreachable", message: error instanceof Error ? error.message : String(error) };
  }
}
