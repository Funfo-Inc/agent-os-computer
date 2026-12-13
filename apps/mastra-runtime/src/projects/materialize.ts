/**
 * Materialize a member agent's Project bundles into its workspace *by reference*
 * (docs/architecture/projects.md §5; spike:
 * spikes/2026-07-02-symlink-materialization.md).
 *
 * Two parts, and the order matters:
 *  1. The **grant** is the `allowedPaths` entry on the agent's `LocalFilesystem`
 *     (done in `workspaceFor`). A bare symlink fails the realpath containment
 *     check, so without the grant the link is dead.
 *  2. The **symlink** `agents/<slug>/projects/<id>` → `<root>/projects/<id>` is a
 *     UX layer on top: relative-path ergonomics + workspace-tree visibility.
 *
 * NEVER copy (the design is by-reference), and NEVER delete *through* a link —
 * the sweep `unlink`s the link itself so removing a membership can't wipe the
 * canonical bundle.
 */

import { lstat, mkdir, readdir, stat, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";

import { projectBundleDir } from "./store.js";

/** Directory under an agent's workspace where Project symlinks live. */
function agentProjectsDir(root: string, slug: string): string {
  return join(root, "agents", slug, "projects");
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Reconcile the agent's `projects/<id>` symlinks to exactly its member set.
 * Creates links for member projects whose bundle exists on the volume, and
 * sweeps links for projects the agent is no longer a member of. Returns the
 * canonical bundle paths to grant via `allowedPaths` (granted even when the
 * bundle does not exist yet, so a later first-write is reachable immediately).
 */
export async function materializeMemberProjects(
  root: string,
  slug: string,
  projectIds: string[],
): Promise<string[]> {
  const linksDir = agentProjectsDir(root, slug);
  const wanted = new Set(projectIds);
  const grants: string[] = [];

  // Nothing to do and nothing to sweep if the agent has no memberships and no
  // pre-existing links dir — avoid creating an empty dir on every build.
  const linksDirExists = await isDirectory(linksDir);
  if (projectIds.length === 0 && !linksDirExists) return grants;

  await mkdir(linksDir, { recursive: true });

  for (const id of projectIds) {
    const bundle = projectBundleDir(root, id);
    grants.push(bundle);
    if (!(await isDirectory(bundle))) continue; // grant now, link once it exists
    const link = join(linksDir, id);
    try {
      const info = await lstat(link);
      // Already present. Leave symlinks as-is; never clobber a non-symlink entry.
      if (!info.isSymbolicLink()) continue;
      continue;
    } catch {
      // Missing → create the link. `dir` type keeps Windows happy; harmless on POSIX.
      try {
        await symlink(bundle, link, "dir");
      } catch {
        // Best-effort: a racing build may have created it.
      }
    }
  }

  // Sweep links the agent should no longer have — unlink the LINK only.
  let entries: string[] = [];
  try {
    entries = await readdir(linksDir);
  } catch {
    entries = [];
  }
  for (const name of entries) {
    if (wanted.has(name)) continue;
    const link = join(linksDir, name);
    try {
      const info = await lstat(link);
      if (info.isSymbolicLink()) await unlink(link);
      // A non-symlink entry here is not ours — never remove it.
    } catch {
      // Already gone.
    }
  }

  return grants;
}
