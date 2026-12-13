// Where a workspace path REALLY leads, for the file APIs that run in the server.
//
// Agent commands run in a sandbox that shows them only their own agent's folder
// (and, per person, only their own `users/<name>/`). The server does not run in
// that sandbox. So when the server reads a path on an agent's behalf and
// follows a symbolic link the agent made (`ln -s /home/mastra/data/mastra.db x`
// costs one command), the sandbox is bypassed: the link's target is resolved
// with the SERVER's view of the disk.
//
// The agent tools already guard against this (`resolveContainedWorkspacePath`
// in tools/common.ts). The HTTP file APIs the web app's Files panel uses did
// not: they checked the path's text and then followed links anywhere. This
// module is their guard, and it goes one step further than a check: a file is
// OPENED first and the open file is what gets judged and read, so swapping a
// link between the check and the read gains nothing.

import { constants, promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { relative, resolve, sep } from "node:path";

import { agentProjectRoots } from "./tools/common.js";

const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,127}$/i;

/** Trees that belong to one person or one conversation each (`<tree>/<key>/…`). */
const PERSONAL_TREES = new Set(["users", ".home"]);

/** Where the runtime links an agent's Projects in (projects/materialize.ts). */
const PROJECTS_TREE = "projects";

export const LINKS_OUTSIDE = "path links outside the agent's files";

/** `<root>/agents/<slug>`, or null for a slug that could name anything else. */
export function agentWorkspaceRoot(root: string, agentSlug: string): string | null {
  return AGENT_SLUG_RE.test(agentSlug) ? resolve(root, "agents", agentSlug) : null;
}

/** A requested path joined under the agent root, or null when its text escapes. */
export function lexicalWorkspacePath(agentRoot: string, requested: string): string | null {
  const target = resolve(agentRoot, requested.replace(/^[/\\]+/, ""));
  return target === agentRoot || target.startsWith(agentRoot + sep) ? target : null;
}

function inside(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent + sep);
}

function parts(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

/**
 * May a path that was ASKED FOR as `lexicalRel` (relative to the agent root)
 * really be the file at `landing`?
 *
 *  - It must land inside the agent's own folder, or inside one of the Projects
 *    the agent is a member of, and then only when it was asked for through
 *    `projects/…`, which is where the runtime itself links them.
 *  - A personal tree stays personal: `users/<name>/…` must land under the same
 *    `users/<name>/`, and nothing asked for elsewhere may land in someone's
 *    `users/` or `.home/`. The control plane decides who may ask for
 *    `users/<name>/…`; this stops a link from turning that answer into a
 *    different person's files.
 *
 * Pure: all paths are already real (links resolved) and absolute.
 */
export function landingAllowed(input: {
  realAgentRoot: string;
  lexicalRel: string;
  landing: string;
  realProjectRoots: readonly string[];
}): boolean {
  const asked = parts(input.lexicalRel);
  if (inside(input.realAgentRoot, input.landing)) {
    const landed = parts(relative(input.realAgentRoot, input.landing));
    const askedTree = asked[0] !== undefined && PERSONAL_TREES.has(asked[0]) ? asked[0] : null;
    const landedTree = landed[0] !== undefined && PERSONAL_TREES.has(landed[0]) ? landed[0] : null;
    if (askedTree === null) return landedTree === null;
    if (landedTree !== askedTree) return false;
    // `users` itself (a listing) must be `users` itself; `users/<name>/…` must
    // stay under the same `<name>`.
    if (asked.length === 1) return landed.length === 1;
    return landed[1] === asked[1];
  }
  if (asked[0] !== PROJECTS_TREE) return false;
  return input.realProjectRoots.some((root) => inside(root, input.landing));
}

async function realOrNull(path: string): Promise<string | null> {
  try {
    return await fs.realpath(path);
  } catch {
    return null;
  }
}

/** The agent's real root and the real roots of its Projects, for `landingAllowed`. */
export async function realRootsFor(agentRoot: string): Promise<{ realAgentRoot: string; realProjectRoots: string[] } | null> {
  const realAgentRoot = await realOrNull(agentRoot);
  if (!realAgentRoot) return null;
  const projects = await Promise.all(agentProjectRoots(agentRoot).map((root) => realOrNull(root)));
  return { realAgentRoot, realProjectRoots: projects.filter((root): root is string => root !== null) };
}

/**
 * The real path of an OPEN file. On Linux this asks the kernel which file the
 * descriptor refers to, so it cannot be raced by re-pointing a link after the
 * open. Elsewhere (a developer's Mac, the tests) it resolves the path again.
 */
async function realPathOfOpenFile(handle: FileHandle, openedPath: string): Promise<string | null> {
  if (process.platform === "linux") return realOrNull(`/proc/self/fd/${handle.fd}`);
  return realOrNull(openedPath);
}

export type OpenedWorkspaceFile = {
  handle: FileHandle;
  /** The path as asked for, joined under the agent root (links NOT resolved). */
  target: string;
  agentRoot: string;
  /** Size and times of the open file itself. */
  info: BigIntStats;
};

export type OpenWorkspaceFileResult =
  | { ok: true; file: OpenedWorkspaceFile }
  | { ok: false; error: string };

/**
 * Open a file in an agent's workspace for reading, or say why not.
 *
 * Order matters: open, THEN ask where the open file really is, THEN decide.
 * Everything the caller does afterwards must go through `file.handle`, never
 * back through the path. The caller closes the handle.
 *
 * `confinedTo` (public sharing) additionally requires the file to be under
 * that subtree of the agent root.
 */
export async function openWorkspaceFile(
  root: string,
  agentSlug: string,
  requested: string,
  options: { confinedTo?: string } = {},
): Promise<OpenWorkspaceFileResult> {
  const agentRoot = agentWorkspaceRoot(root, agentSlug);
  if (!agentRoot) return { ok: false, error: "path escapes agent workspace" };
  const target = lexicalWorkspacePath(agentRoot, requested);
  if (!target) return { ok: false, error: "path escapes agent workspace" };

  let handle: FileHandle;
  try {
    // O_NONBLOCK: a FIFO or device a link points at must not hang the server.
    handle = await fs.open(target, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { ok: false, error: "file not found" };
    if (code === "ELOOP") return { ok: false, error: LINKS_OUTSIDE };
    if (code === "EISDIR") return { ok: false, error: "path is a directory" };
    if (code === "ENXIO" || code === "EACCES" || code === "EPERM") return { ok: false, error: "file cannot be read" };
    throw error;
  }
  try {
    const info = await handle.stat({ bigint: true });
    if (info.isDirectory()) {
      await handle.close();
      return { ok: false, error: "path is a directory" };
    }
    if (!info.isFile()) {
      await handle.close();
      return { ok: false, error: "file cannot be read" };
    }
    const [roots, landing] = await Promise.all([realRootsFor(agentRoot), realPathOfOpenFile(handle, target)]);
    const lexicalRel = relative(agentRoot, target);
    const allowed =
      roots !== null &&
      landing !== null &&
      landingAllowed({ ...roots, lexicalRel, landing }) &&
      (!options.confinedTo || confinedLandingAllowed(roots.realAgentRoot, options.confinedTo, landing));
    if (!allowed) {
      await handle.close();
      return { ok: false, error: options.confinedTo ? "path escapes own file area" : LINKS_OUTSIDE };
    }
    return { ok: true, file: { handle, target, agentRoot, info } };
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

function confinedLandingAllowed(realAgentRoot: string, confinedTo: string, landing: string): boolean {
  const allowedRoot = resolve(realAgentRoot, confinedTo);
  return allowedRoot.startsWith(realAgentRoot + sep) && landing.startsWith(allowedRoot + sep);
}

/**
 * For LISTINGS: where a directory (or an entry in one) really is, when the
 * caller may see it, else null. A listing returns names, sizes and times, not
 * contents, so it resolves the path rather than holding it open.
 */
export async function allowedLanding(
  agentRoot: string,
  roots: { realAgentRoot: string; realProjectRoots: string[] },
  absolute: string,
): Promise<string | null> {
  const landing = await realOrNull(absolute);
  if (!landing) return null;
  return landingAllowed({ ...roots, lexicalRel: relative(agentRoot, absolute), landing }) ? landing : null;
}
