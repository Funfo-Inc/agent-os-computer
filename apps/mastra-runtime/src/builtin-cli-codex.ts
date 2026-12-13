import { readFile, rename, rm, stat, unlink } from "node:fs/promises";
import { join } from "node:path";

/**
 * Codex follows the newest copy on this agent computer.
 *
 * Two copies can exist: the one built into the image (Dockerfile →
 * builtin-clis, the newest release on the day the image was built) and one on
 * the volume, left by Settings → CLI's install or Update. PATH puts the volume
 * first, so a volume copy from months ago kept every `codex` run on that old
 * release however many images shipped since. At boot the volume copy is
 * removed when the built-in one is as new or newer; `codex` then resolves to
 * the built-in copy, and the volume gets its space back (~440 MB). A volume
 * copy that is ahead of the image (someone pressed Update) is left alone until
 * an image catches up.
 *
 * Only Codex: the Lark and Google Workspace CLIs ship skill packs that the
 * volume keeps a copy of, and swapping the binary under those is a separate
 * decision.
 */

/** Where the image build lays the built-in CLIs down, with the volume's layout. */
export const BUILT_IN_CLI_ROOT = process.env.AGENT_OS_BUILTIN_CLI_ROOT ?? "/opt/agent-os/cli";

/**
 * An install moves the old copy to `codex.prev` while it works and deletes it
 * when it ends. One this fresh means an install may still be running in the
 * container (it outlives a restart of this process), so the volume is left to
 * it. Older than this and it is what a killed install left behind.
 */
const INSTALL_IN_FLIGHT_MS = 60 * 60 * 1000;

/** What the on-volume `codex` wrapper execs; anything else there is not ours to remove. */
const WRAPPER_TARGET = "opt/codex/node_modules/.bin/codex";

export type CodexCopyResult =
  | {
      action: "kept";
      reason:
        | "no-built-in-copy"
        | "no-volume-copy"
        | "volume-unreadable"
        | "volume-newer"
        | "install-in-flight"
        | "foreign-wrapper";
      builtIn: string | null;
      volume: string | null;
    }
  | {
      action: "retired";
      builtIn: string;
      volume: string;
      /** False when the old files couldn't be deleted yet; the next container start deletes them. */
      spaceFreed: boolean;
    };

/** The release under `<root>/opt/codex`, read from the npm package; null when there is none. */
export async function codexVersionAt(root: string): Promise<string | null> {
  const manifest = join(root, "opt", "codex", "node_modules", "@openai", "codex", "package.json");
  try {
    const parsed: unknown = JSON.parse(await readFile(manifest, "utf8"));
    const version = (parsed as { version?: unknown } | null)?.version;
    return typeof version === "string" && parseRelease(version) ? version : null;
  } catch {
    return null;
  }
}

function parseRelease(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Negative when `a` is the older release, 0 when the same, positive when newer. Null on a version it can't read. */
export function compareCodexReleases(a: string, b: string): number | null {
  const left = parseRelease(a);
  const right = parseRelease(b);
  if (!left || !right) return null;
  const [major, minor, patch] = left;
  const [otherMajor, otherMinor, otherPatch] = right;
  return major - otherMajor || minor - otherMinor || patch - otherPatch;
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null)) !== null;
}

/**
 * Delete a tree, reporting instead of throwing when it is refused. Settings →
 * CLI's Update runs as root, and the entrypoint hands those files to the
 * server's user only when the container starts; if the server restarts inside
 * a running container before that, the delete is refused until the next start.
 */
async function removeTree(path: string): Promise<boolean> {
  try {
    await rm(path, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove the volume's Codex when the built-in copy is as new or newer.
 * Nothing is removed unless both versions can be read: an agent computer on an
 * image with no built-in copy, or a volume copy this can't identify, stays
 * exactly as it is.
 */
export async function retireOlderVolumeCodex(input: {
  /** The volume root (`MASTRA_ROOT`). */
  root: string;
  builtInRoot?: string;
  now?: () => number;
}): Promise<CodexCopyResult> {
  const builtInRoot = input.builtInRoot ?? BUILT_IN_CLI_ROOT;
  const now = input.now ?? Date.now;
  const wrapper = join(input.root, "bin", "codex");
  const copy = join(input.root, "opt", "codex");
  const previous = join(input.root, "opt", "codex.prev");
  const retired = join(input.root, "opt", "codex.retired");

  // A removal an earlier boot couldn't finish.
  await removeTree(retired);

  const builtIn = await codexVersionAt(builtInRoot);
  if (!builtIn || !(await exists(join(builtInRoot, "bin", "codex")))) {
    return { action: "kept", reason: "no-built-in-copy", builtIn: null, volume: null };
  }
  if (!(await exists(copy)) && !(await exists(wrapper))) {
    return { action: "kept", reason: "no-volume-copy", builtIn, volume: null };
  }

  // ctime, not mtime: moving the old copy aside keeps the directory's mtime
  // from the day it was installed, while the move itself stamps its ctime.
  const previousStat = await stat(previous).catch(() => null);
  if (previousStat && now() - previousStat.ctimeMs < INSTALL_IN_FLIGHT_MS) {
    return { action: "kept", reason: "install-in-flight", builtIn, volume: await codexVersionAt(input.root) };
  }

  const volume = await codexVersionAt(input.root);
  if (!volume) return { action: "kept", reason: "volume-unreadable", builtIn, volume: null };
  const order = compareCodexReleases(volume, builtIn);
  if (order === null) return { action: "kept", reason: "volume-unreadable", builtIn, volume };
  if (order > 0) return { action: "kept", reason: "volume-newer", builtIn, volume };

  const wrapperText = await readFile(wrapper, "utf8").catch(() => null);
  if (wrapperText !== null && !wrapperText.includes(WRAPPER_TARGET)) {
    return { action: "kept", reason: "foreign-wrapper", builtIn, volume };
  }

  // The wrapper goes first: from that moment a new `codex` resolves to the
  // built-in copy. A run that already started keeps its open binary. The
  // rename takes the copy out of use even if deleting it has to wait.
  if (wrapperText !== null) await unlink(wrapper);
  await rename(copy, retired);
  const removedCopy = await removeTree(retired);
  const removedPrevious = await removeTree(previous);
  return { action: "retired", builtIn, volume, spaceFreed: removedCopy && removedPrevious };
}
