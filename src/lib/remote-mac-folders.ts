import * as React from "react";

import { isMacFolder } from "@/lib/chat/coding-repository";
import { behindFrontDoor } from "@/lib/local-edition";
import { macCodingFoldersAvailable } from "@/lib/mac-app";

/**
 * The folders on the Mac coding agents work in, from a browser on another
 * device that came in by the Mac app's remote entrance
 * (docs/mac-coding-folder.md, "From another device"). The Mac's own window
 * keeps them and opens its Finder dialog (`askMacCodingFolders` in
 * src/lib/mac-app.ts); a browser elsewhere has neither, so it asks the web
 * app (`/api/local/mac-folders`), which asks the Mac app with the pass the
 * entrance gave this browser.
 *
 * One list for the whole page, asked for once: the picker beside each
 * message box and the Settings card show the same folders, and a change made
 * in one is seen in the other. "available" only where the Mac app said yes:
 * never in the cloud, in the Mac's window (which has its own way), or in a
 * browser at the Mac's own address, which has no pass.
 */
export type RemoteMacFoldersState = {
  status: "unknown" | "available" | "unavailable";
  agents: Record<string, string[]>;
};

export type MacFolderEntry = { name: string; path: string; repository: boolean };

export type MacFolderLook =
  | { ok: true; path: string; parent: string | null; home: string; canChoose: boolean; entries: MacFolderEntry[]; truncated: boolean }
  | { ok: false; code: string };

const UNKNOWN: RemoteMacFoldersState = { status: "unknown", agents: {} };
let state: RemoteMacFoldersState = UNKNOWN;
let asking: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: RemoteMacFoldersState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Each agent's folders as the Mac app said them, keeping only folders a message can carry. */
export function readAgents(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const agents: Record<string, string[]> = {};
  for (const [agent, folders] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(folders)) continue;
    const paths = folders.filter(isMacFolder);
    if (paths.length > 0) agents[agent] = paths;
  }
  return agents;
}

/** Whether this page could be one: the Mac app's web app, outside its window. */
export function remoteMacFoldersPossible(): boolean {
  return typeof window !== "undefined" && behindFrontDoor() && !macCodingFoldersAvailable();
}

async function ask(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch("/api/local/mac-folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return null;
    const answer: unknown = await response.json();
    return answer && typeof answer === "object" ? (answer as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Ask the Mac app for the list (once at a time), and whether this browser may pick folders at all. */
export function refreshRemoteMacFolders(): Promise<void> {
  if (!remoteMacFoldersPossible()) return Promise.resolve();
  asking ??= ask({ action: "list" })
    .then((answer) => {
      if (answer?.ok === true) set({ status: "available", agents: readAgents(answer.agents) });
      // A failure after the list was had (the Mac app restarting) keeps what was shown.
      else if (state.status !== "available") set({ status: "unavailable", agents: {} });
    })
    .finally(() => { asking = null; });
  return asking;
}

/** The list, asked for when first used. Unknown on the server's render. */
export function useRemoteMacFolders(): RemoteMacFoldersState {
  const current = React.useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    () => state,
    () => UNKNOWN,
  );
  React.useEffect(() => {
    if (state.status === "unknown") void refreshRemoteMacFolders();
  }, []);
  return current;
}

/** Put a folder on an agent's list. The answer's `code` says why not (`too_wide`, `not_found`, …). */
export async function addRemoteMacFolder(agent: string, folder: string): Promise<{ ok: true; folder: string } | { ok: false; code: string }> {
  const answer = await ask({ action: "add", agent, folder });
  if (answer?.ok !== true) return { ok: false, code: typeof answer?.code === "string" ? answer.code : "unreachable" };
  set({ status: "available", agents: readAgents(answer.agents) });
  const chosen = answer.chosen as { folder?: unknown } | undefined;
  return isMacFolder(chosen?.folder) ? { ok: true, folder: chosen.folder } : { ok: false, code: "bad_folder" };
}

export async function removeRemoteMacFolder(agent: string, folder: string): Promise<boolean> {
  const answer = await ask({ action: "remove", agent, folder });
  if (answer?.ok !== true) return false;
  set({ status: "available", agents: readAgents(answer.agents) });
  return true;
}

/** The folders in one folder on the Mac (`path`, else the person's home). */
export async function lookInMacFolder(path?: string, hidden = false): Promise<MacFolderLook> {
  const answer = await ask({ action: "browse", ...(path ? { path } : {}), hidden });
  if (!answer || answer.ok !== true) return { ok: false, code: typeof answer?.code === "string" ? answer.code : "unreachable" };
  if (typeof answer.path !== "string" || typeof answer.home !== "string" || !Array.isArray(answer.entries)) {
    return { ok: false, code: "unreachable" };
  }
  const entries = (answer.entries as unknown[]).flatMap((entry) => {
    const said = entry as { name?: unknown; path?: unknown; repository?: unknown } | null;
    return said && typeof said.name === "string" && typeof said.path === "string"
      ? [{ name: said.name, path: said.path, repository: said.repository === true }]
      : [];
  });
  return {
    ok: true,
    path: answer.path,
    parent: typeof answer.parent === "string" ? answer.parent : null,
    home: answer.home,
    canChoose: answer.canChoose === true,
    entries,
    truncated: answer.truncated === true,
  };
}

/** For tests: forget what was asked. */
export function resetRemoteMacFolders() {
  state = UNKNOWN;
  asking = null;
}
