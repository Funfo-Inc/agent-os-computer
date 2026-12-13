import { promises as fs } from "node:fs";
import path from "node:path";

import {
  agentWorkspaceRoot,
  allowedLanding,
  lexicalWorkspacePath,
  LINKS_OUTSIDE,
  realRootsFor,
} from "./workspace-path-guard.js";

/**
 * Read-only agent workspace tree listing, served over HTTP for the control
 * plane's workspace panel.
 *
 * This replaces the control plane's exec-based listing (a cloud host
 * management-API exec session spawning bash + node took 3-5s per call; an
 * in-process walk answers in milliseconds). The shape and limits mirror the
 * old exec script exactly so the control plane can fall back to exec on
 * runtimes older than this endpoint.
 */

export type WorkspaceTreeEntry = {
  name: string;
  path: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string | null;
  children?: WorkspaceTreeEntry[];
};

export type WorkspaceTreeResult =
  | { root: string; path: string; entries: WorkspaceTreeEntry[] }
  | { error: string };

const MAX_DEPTH = 12;
const MAX_ENTRIES = 1000;
const SKIP = new Set([".git", "node_modules", ".DS_Store"]);

export async function listAgentWorkspaceTree(
  rootDir: string,
  agentSlug: string,
  subPath: string,
): Promise<WorkspaceTreeResult> {
  const agentRoot = agentWorkspaceRoot(rootDir, agentSlug);
  const target = agentRoot ? lexicalWorkspacePath(agentRoot, subPath) : null;
  if (!agentRoot || !target) {
    return { error: "path escapes agent workspace" };
  }
  const root: string = agentRoot;

  try {
    const info = await fs.stat(target);
    if (!info.isDirectory()) return { error: "path is not a directory" };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { root, path: "", entries: [] };
    }
    throw error;
  }
  // This walk runs in the server, outside the sandbox the agent's commands run
  // in. A link the agent made must not carry the listing anywhere else: the
  // directory asked for, and every link met on the way down, has to really be
  // one of the agent's own files (or a Project the runtime linked in).
  const realRoots = await realRootsFor(root);
  if (!realRoots || !(await allowedLanding(root, realRoots, target))) {
    return { error: LINKS_OUTSIDE };
  }
  const roots: NonNullable<typeof realRoots> = realRoots;

  const rel = (p: string) => path.relative(root, p).split(path.sep).join("/");
  let count = 0;

  async function listTree(dir: string, depth: number): Promise<WorkspaceTreeEntry[]> {
    if (depth > MAX_DEPTH || count >= MAX_ENTRIES) return [];
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    names.sort((a, b) => a.localeCompare(b));
    const entries: WorkspaceTreeEntry[] = [];
    for (const name of names) {
      if (SKIP.has(name) || count >= MAX_ENTRIES) continue;
      const absolute = path.join(dir, name);
      let info;
      try {
        info = await fs.lstat(absolute);
        if (info.isSymbolicLink()) {
          if (!(await allowedLanding(root, roots, absolute))) continue;
          info = await fs.stat(absolute);
        }
      } catch {
        continue;
      }
      // Dot-directories are tool internals, never work product, and the panel
      // hides them anyway — so don't spend the entry budget walking them. A
      // browser agent's Chromium profile (`.config/browser/profile`) alone holds
      // more files than MAX_ENTRIES and sorts before `users/`, which left the
      // panel reading "Empty" for every browsing agent; `.venv` trees are the
      // same story. Dot-FILES stay: one entry each, and harmless.
      if (info.isDirectory() && name.startsWith(".")) continue;
      count += 1;
      const item: WorkspaceTreeEntry = {
        name,
        path: rel(absolute),
        type: info.isDirectory() ? "directory" : "file",
        size: info.isDirectory() ? null : info.size,
        modifiedAt: info.mtime.toISOString(),
      };
      if (info.isDirectory()) item.children = await listTree(absolute, depth + 1);
      if (info.isDirectory() || info.isFile()) entries.push(item);
    }
    // Order each level newest-first by last-modified time so the freshest files
    // surface at the top of the workspace panel; fall back to name for ties or
    // missing timestamps. (`names` was pre-sorted only to give a stable stat
    // order before this final ordering.)
    entries.sort((a, b) => {
      const ta = a.modifiedAt ? Date.parse(a.modifiedAt) : 0;
      const tb = b.modifiedAt ? Date.parse(b.modifiedAt) : 0;
      if (tb !== ta) return tb - ta;
      return a.name.localeCompare(b.name);
    });
    return entries;
  }

  return { root, path: rel(target), entries: await listTree(target, 0) };
}
