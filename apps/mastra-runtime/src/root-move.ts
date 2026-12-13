/**
 * The agent computer's folder (its volume, `MASTRA_ROOT`) used to sit at
 * `/home/mastra` everywhere. That name is the framework's, and a person or an
 * agent looking around (`pwd`, a path in a chat, the terminal) saw it. On the
 * Mac app and the Docker local edition the folder now sits at `/home/agentos`;
 * Agent OS Cloud stays at `/home/mastra` for now (its volumes would each need
 * their mount moved).
 *
 * What was written down under the old path still has to work, because chats,
 * coding sessions, git worktrees, installed tools and MCP settings all wrote it
 * out in full:
 *
 *  - The image's entrypoint keeps `/home/mastra` as a link to the new folder
 *    (Dockerfile, `start-mastra-runtime`), and the command sandbox shows that
 *    same link to agent commands (`legacyRootLink`, command-sandbox.ts). It
 *    also points the account's home in /etc/passwd at the new folder, which
 *    ssh reads instead of HOME.
 *  - A link is not enough for Claude Code, which files a session under a
 *    folder named after the directory it ran from, read from the real path
 *    even when the run was started through a link (checked on 2.1.337).
 *    `moveClaudeProjects` gives each such folder the name the new path gives
 *    it, so `claude -p --resume <id>` from the same agent folder still finds
 *    the session. Codex finds a session by its id alone.
 *  - Saved coding-session directories are read through `fromLegacyRoot`
 *    (coding-sessions.ts), so the note that names a chat's session shows the
 *    new path.
 *
 * Nothing here merges or deletes: when both names already exist, both stay.
 */
import { existsSync, lstatSync, readdirSync, realpathSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { agentClaudeHome } from "./config.js";

/** Where every agent computer's folder sat before the move, and where the cloud's still does. */
export const LEGACY_ROOT = "/home/mastra";

/** `path` with a leading `/home/mastra` swapped for `root`; anything else unchanged. */
export function fromLegacyRoot(path: string, root: string): string {
  if (root === LEGACY_ROOT) return path;
  if (path === LEGACY_ROOT) return root;
  return path.startsWith(`${LEGACY_ROOT}/`) ? root + path.slice(LEGACY_ROOT.length) : path;
}

/**
 * `/home/mastra` when this computer keeps it as a link to `root` (the image's
 * entrypoint makes it where the folder has moved), else null.
 */
export function legacyRootLink(root: string): string | null {
  if (root === LEGACY_ROOT) return null;
  try {
    if (!lstatSync(LEGACY_ROOT).isSymbolicLink()) return null;
    return realpathSync(LEGACY_ROOT) === realpathSync(root) ? LEGACY_ROOT : null;
  } catch {
    return null;
  }
}

/** Claude Code's folder name for a working directory: every character but a letter or a digit becomes `-`. */
export function claudeProjectName(directory: string): string {
  return directory.replace(/[^a-zA-Z0-9]/g, "-");
}

/** The new name for a Claude Code project folder made under the old path, or null when it wasn't. */
export function movedClaudeProjectName(name: string, root: string): string | null {
  if (root === LEGACY_ROOT) return null;
  const legacy = claudeProjectName(LEGACY_ROOT);
  const current = claudeProjectName(root);
  if (name === legacy) return current;
  return name.startsWith(`${legacy}-`) ? current + name.slice(legacy.length) : null;
}

function directories(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Claude Code's `projects` folders on the volume.
 *
 * An agent's runs go through the `claude` front (shims/claude), which points
 * Claude Code at the agent's own config folder: `CLAUDE_CONFIG_DIR` is
 * `agents/<slug>/.config/claude-code/config`, so that is where its sessions
 * are. A `claude` started without the front keeps them under `.claude` in its
 * HOME instead: the volume itself when commands run unsandboxed, else an agent
 * HOME (`agents/<slug>/.home` and `agents/<slug>/.home/<scope>`,
 * command-sandbox.ts).
 */
export function claudeProjectFolders(root: string): string[] {
  const folders = [join(root, ".claude", "projects")];
  const agents = join(root, "agents");
  for (const slug of directories(agents)) {
    folders.push(join(agentClaudeHome(root, slug), "config", "projects"));
    const home = join(agents, slug, ".home");
    for (const each of [home, ...directories(home).map((scope) => join(home, scope))]) {
      folders.push(join(each, ".claude", "projects"));
    }
  }
  return folders.filter((folder) => existsSync(folder));
}

/**
 * Rename each Claude Code project folder made under the old path to the name
 * the new path gives it, and leave the old name as a link to it. Returns how
 * many were moved. Never throws.
 */
export function moveClaudeProjects(root: string): number {
  if (root === LEGACY_ROOT) return 0;
  let moved = 0;
  for (const folder of claudeProjectFolders(root)) {
    for (const name of directories(folder)) {
      const next = movedClaudeProjectName(name, root);
      if (!next || existsSync(join(folder, next))) continue;
      try {
        renameSync(join(folder, name), join(folder, next));
        moved += 1;
      } catch (error) {
        console.warn(`[root-move] could not move ${join(folder, name)}:`, error instanceof Error ? error.message : error);
        continue;
      }
      try {
        symlinkSync(next, join(folder, name));
      } catch {
        // The session is under its new name, which is the one a run looks for.
      }
    }
  }
  return moved;
}

/** At boot: carry what the old path named over to the new one. Never throws. */
export function adoptMovedRoot(root: string): void {
  if (root === LEGACY_ROOT) return;
  try {
    const moved = moveClaudeProjects(root);
    if (moved) console.log(`[root-move] ${moved} Claude Code session folder(s) now named for ${root}`);
  } catch (error) {
    console.warn("[root-move] could not carry the old folder's sessions over:", error instanceof Error ? error.message : error);
  }
}
