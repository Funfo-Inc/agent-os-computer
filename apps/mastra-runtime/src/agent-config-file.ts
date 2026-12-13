// Writing a credential into an agent's own folder without following links.
//
// The sign-in tools (Codex, Claude Code, GitHub, Google, the token CLIs) put a
// token under `<root>/agents/<slug>/.config/<tool>/`, a folder the agent's own
// commands can write. A plain `mkdir` + `writeFile` follows whatever is there:
// a command that replaced `auth.json` (or `.config`, or `.config/codex`) with
// a link to `<root>/config/runtime-secrets.enc.json` had the next sign-in
// overwrite the Keychain with a token file, which wipes every key and stops
// the computer at its next start. Any other file this server can write was
// reachable the same way.
//
// So every folder from the agent's own folder down must be a real folder (one
// that is missing is made, one at a time), and the file is written to a new
// name opened with O_EXCL, then renamed over the target: a rename replaces a
// link instead of writing through it.
//
// Checking a folder and then using its path is not enough: a command that
// swaps the folder for a link between the two wins now and then. On Linux
// (every agent computer) each folder is therefore opened, never through a
// link, and held open; the next step goes through `/proc/self/fd/<n>/<name>`,
// which names an entry of that very folder wherever its path points by then.
// Elsewhere (a developer's Mac) there is no such path and the folders are
// checked one by one, as before.
//
// The same walk says which folder a path is (`pinPlainFolderSync`), for the
// places where this server cannot do the work itself and hands a path on: the
// command sandbox binds an agent's folders by path.

import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  type Stats,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { readdir, rm, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

export class AgentConfigLinkError extends Error {
  constructor(
    /** The folder that was refused. */
    readonly path: string,
    what = "is a link or not a folder",
  ) {
    super(`${path} ${what}, so it was not used.`);
    this.name = "AgentConfigLinkError";
  }
}

/** `<root>/agents/<slug>`: the folder below which links are refused. */
export function agentOwnFolder(root: string, slug: string): string {
  return join(root, "agents", slug);
}

/** `<root>/agents/<slug>` for a `<root>/agents/<slug>/.config/<tool>` folder. */
export function agentOwnFolderOfConfigHome(home: string): string {
  return dirname(dirname(home));
}

const PROC_FD = "/proc/self/fd";
const HOLDS_FOLDERS = process.platform === "linux" && existsSync(PROC_FD);
const FOLDER_NO_LINK = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
/** How deep a folder being removed may go: each level holds one folder open. */
const REMOVE_MAX_DEPTH = 128;
/** A config file read back (a git config) is small; anything larger is not one. */
const READ_MAX_BYTES = 1024 * 1024;

const code = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | null)?.code;
/** What opening a link, or a file, as a folder-not-through-links answers. */
const refusedAsLink = (err: unknown): boolean => ["ELOOP", "ENOTDIR", "EMLINK"].includes(code(err) ?? "");

/** A folder to work in: `ref` names that very folder until `close()`. */
type HeldFolder = { ref: string; fd: number | null; close: () => void };

function partsBelow(base: string, dir: string): string[] | null {
  const rel = relative(base, dir);
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel.split(sep).filter(Boolean);
}

/** How often a folder that vanished between being made and being opened is made again. */
const MAKE_ATTEMPTS = 4;

/** Open the folder at `ref`, making it first when asked. Null when it is missing and not made. */
function openFolder(ref: string, shown: string, create: boolean, mode = 0o700): number | null {
  for (let attempt = 1; ; attempt += 1) {
    if (create) {
      try {
        mkdirSync(ref, { mode });
      } catch (err) {
        if (code(err) !== "EEXIST") throw err;
      }
    }
    try {
      return openSync(ref, FOLDER_NO_LINK);
    } catch (err) {
      if (refusedAsLink(err)) throw new AgentConfigLinkError(shown);
      if (code(err) !== "ENOENT") throw err;
      if (!create) return null;
      // Made, then removed before it was opened: a command is deleting it as fast as it is made.
      if (attempt >= MAKE_ATTEMPTS) throw new AgentConfigLinkError(shown, "is removed as fast as it is made");
    }
  }
}

/** The same walk where folders cannot be held open: each one is checked, then used by path. */
function checkedFolder(path: string, create: boolean, mode = 0o700): boolean {
  let stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat && create) {
    try {
      mkdirSync(path, { mode });
    } catch (err) {
      if (code(err) !== "EEXIST") throw err;
    }
    stat = lstatSync(path, { throwIfNoEntry: false });
  }
  if (!stat && !create) return false;
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw new AgentConfigLinkError(path);
  return true;
}

/**
 * Walk from `base` down to `dir`, refusing a link anywhere on the way
 * (`AgentConfigLinkError`). With `create`, missing folders are made (with
 * `mode`); without, a missing folder answers null.
 */
function holdFolder(base: string, dir: string, create: boolean, mode = 0o700): HeldFolder | null {
  const parts = partsBelow(base, dir);
  if (!parts) throw new Error(`${dir} is outside ${base}`);
  // The agent's own folder is made by this server; its parent is not the agent's.
  if (create) mkdirSync(dirname(base), { recursive: true, mode: 0o700 });

  if (!HOLDS_FOLDERS) {
    let current = base;
    if (!checkedFolder(current, create, mode)) return null;
    for (const part of parts) {
      current = join(current, part);
      if (!checkedFolder(current, create, mode)) return null;
    }
    return { ref: dir, fd: null, close: () => undefined };
  }

  let shown = base;
  let fd = openFolder(base, shown, create, mode);
  if (fd === null) return null;
  for (const part of parts) {
    shown = join(shown, part);
    let next: number | null;
    try {
      next = openFolder(`${PROC_FD}/${fd}/${part}`, shown, create, mode);
    } finally {
      closeSync(fd);
    }
    if (next === null) return null;
    fd = next;
  }
  const held = fd;
  return { ref: `${PROC_FD}/${held}`, fd: held, close: () => closeSync(held) };
}

/** `holdFolder` for the paths that only clear or read: a link on the way means there is nothing to do. */
function holdExistingFolder(base: string, dir: string): HeldFolder | null {
  if (!partsBelow(base, dir)) return null;
  try {
    return holdFolder(base, dir, false);
  } catch (err) {
    if (err instanceof AgentConfigLinkError) return null;
    throw err;
  }
}

/**
 * A folder, and which one it was when this server looked: `id` is
 * `<device>:<inode>`, what `stat -c %d:%i` prints for it.
 */
export type PinnedFolder = { path: string; id: string };

/**
 * `dir` as the folder it is now, reached from `base` through real folders
 * only. Null when it is missing; with `create` it is made instead. A link on
 * the way throws with `create` and answers null without.
 *
 * A path can be re-pointed after it was checked; the folder's number cannot.
 * Whoever uses the path next compares what it got with `id` and so knows
 * whether that is still the folder that was checked: the command sandbox
 * binds by path, and checks inside before the command runs
 * (command-sandbox.ts `pinnedCommand`).
 *
 * A number is only a folder's while the folder exists: once it is deleted the
 * next folder made may be given the same one. So each pin keeps its folder
 * open for `PIN_HOLD_MS`, far longer than a command takes to start, and an
 * open folder keeps its number even after it is deleted. Every pin holds its
 * own: a second command pinning the same path does not end the first one's
 * hold. Past `PIN_HOLD_MAX` held at once, pinning refuses (`PinHoldFullError`)
 * rather than hand out a number nothing holds.
 */
export function pinPlainFolderSync(base: string, dir: string, create: boolean): PinnedFolder | null {
  if (HOLDS_FOLDERS && pinsHeld.size >= PIN_HOLD_MAX) throw new PinHoldFullError();
  const folder = create ? holdFolder(base, dir, true) : holdExistingFolder(base, dir);
  if (!folder) return null;
  let kept = false;
  try {
    const stat = folder.fd === null ? lstatSync(dir, { bigint: true }) : fstatSync(folder.fd, { bigint: true });
    if (folder.fd !== null) {
      keepOpen(folder.fd);
      kept = true;
    }
    return { path: dir, id: `${stat.dev}:${stat.ino}` };
  } finally {
    if (!kept) folder.close();
  }
}

/** Too many folders are held for commands starting right now; the command is not run. */
export class PinHoldFullError extends Error {
  constructor() {
    super("too many commands are starting on this agent computer at once");
    this.name = "PinHoldFullError";
  }
}

/**
 * How long a pinned folder stays open. A command starts in well under a
 * second; one sandbox binding hundreds of people's folders took about 6.
 */
export const PIN_HOLD_MS = 15_000;
/** No more pins than this are held at once (each is one open folder). */
export const PIN_HOLD_MAX = 4096;

const pinsHeld = new Map<number, NodeJS.Timeout>();

/** Keep `fd` open for `PIN_HOLD_MS`, then close it. */
function keepOpen(fd: number): void {
  const timer = setTimeout(() => {
    pinsHeld.delete(fd);
    closeSync(fd);
  }, PIN_HOLD_MS);
  // Never what keeps the server (or a test) from ending.
  timer.unref();
  pinsHeld.set(fd, timer);
}

/** How many pins are held open right now. */
export function pinnedFoldersHeld(): number {
  return pinsHeld.size;
}

/** Test seam: close every folder a pin still holds open. */
export function releasePinnedFoldersForTests(): void {
  for (const [fd, timer] of pinsHeld) {
    clearTimeout(timer);
    closeSync(fd);
  }
  pinsHeld.clear();
}

/** True when `path` (below `base`) is a real file, reached through real folders only. */
export function isAgentConfigFileSync(base: string, path: string): boolean {
  const folder = holdExistingFolder(base, dirname(path));
  if (!folder) return false;
  try {
    return lstatSync(`${folder.ref}/${basename(path)}`, { throwIfNoEntry: false })?.isFile() ?? false;
  } finally {
    folder.close();
  }
}

/** Make `dir` and every folder between `base` and it (with `mode`), refusing any that is a link. */
export function ensurePlainFolderSync(base: string, dir: string, mode = 0o700): void {
  holdFolder(base, dir, true, mode)?.close();
}

/**
 * The names in `dir` (below `base`), read from that folder itself: null when
 * it is missing or a link is on the way. Listing by path would list whatever
 * a link left at `dir` points at.
 */
export function listAgentFolderSync(base: string, dir: string): string[] | null {
  const folder = holdExistingFolder(base, dir);
  if (!folder) return null;
  try {
    return readdirSync(folder.ref);
  } finally {
    folder.close();
  }
}

export async function ensurePlainFolder(base: string, dir: string): Promise<void> {
  ensurePlainFolderSync(base, dir);
}

/**
 * Write `data` to `path` (somewhere below `base`) as a new file with `mode`,
 * replacing what is there, a link included, without writing through it.
 */
export function writeAgentConfigFileSync(
  base: string,
  path: string,
  data: string,
  mode = 0o600,
  /** Who the file belongs to; left as this server's when it may not give files away. */
  owner?: { uid: number; gid: number },
): void {
  writeAgentFileSync(base, path, data, { mode, owner });
}

/**
 * `writeAgentConfigFileSync` for any file of the agent's: `folderMode` is what
 * missing folders on the way are made with (0700 by default; files the agent's
 * commands read, its skills, need 0755).
 */
export function writeAgentFileSync(
  base: string,
  path: string,
  data: string | Buffer,
  options: { mode?: number; folderMode?: number; owner?: { uid: number; gid: number } } = {},
): void {
  const { mode = 0o600, folderMode = 0o700, owner } = options;
  const folder = holdFolder(base, dirname(path), true, folderMode);
  if (!folder) throw new Error(`${dirname(path)} could not be made`);
  try {
    const name = basename(path);
    const temp = `${folder.ref}/.${name}.${randomUUID()}.tmp`;
    try {
      const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode);
      try {
        writeFileSync(fd, data);
        if (owner) {
          try {
            fchownSync(fd, owner.uid, owner.gid);
          } catch (err) {
            // Not root: the server owns the file, as it does everything else here.
            if (code(err) !== "EPERM") throw err;
          }
        }
      } finally {
        closeSync(fd);
      }
      renameSync(temp, `${folder.ref}/${name}`);
    } catch (err) {
      rmSync(temp, { force: true });
      throw err;
    }
  } finally {
    folder.close();
  }
}

/** A credential is a few hundred bytes, so the write itself is the synchronous one. */
export async function writeAgentConfigFile(
  base: string,
  path: string,
  data: string,
  mode = 0o600,
): Promise<void> {
  writeAgentConfigFileSync(base, path, data, mode);
}

/**
 * The text of the file at `path` (below `base`), or null when there is none.
 * A link, on the way or at the file itself, also answers null: its target is
 * not the agent's file to hand back.
 */
export function readAgentConfigFileSync(base: string, path: string, maxBytes = READ_MAX_BYTES): string | null {
  return readAgentFileBytesSync(base, path, maxBytes)?.toString("utf8") ?? null;
}

/**
 * `readAgentConfigFileSync` as bytes (a key file is not text). Null as well
 * for a file larger than `maxBytes`, and for anything that is not a regular
 * file (a named pipe, a device such as /dev/zero).
 */
export function readAgentFileBytesSync(base: string, path: string, maxBytes = READ_MAX_BYTES): Buffer | null {
  const folder = holdExistingFolder(base, dirname(path));
  if (!folder) return null;
  try {
    // O_NONBLOCK: a named pipe planted here must not hang the server.
    const fd = openSync(
      `${folder.ref}/${basename(path)}`,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      if (!fstatSync(fd).isFile()) return null;
      // Read to the limit and no further: a file can grow after its size was looked at.
      const buffer = Buffer.allocUnsafe(maxBytes + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = readSync(fd, buffer, length, buffer.length - length, null);
        if (read === 0) break;
        length += read;
      }
      return length > maxBytes ? null : Buffer.from(buffer.subarray(0, length));
    } finally {
      closeSync(fd);
    }
  } catch (err) {
    if (code(err) === "ENOENT" || refusedAsLink(err)) return null;
    throw err;
  } finally {
    folder.close();
  }
}

/**
 * What is at `path` (below `base`) itself, a link included (`lstat`), reached
 * through real folders only. Null when nothing is there, or a link is on the way.
 */
export function lstatAgentEntrySync(base: string, path: string): Stats | null {
  const folder = holdExistingFolder(base, dirname(path));
  if (!folder) return null;
  try {
    return lstatSync(`${folder.ref}/${basename(path)}`, { throwIfNoEntry: false }) ?? null;
  } finally {
    folder.close();
  }
}

/**
 * Put a new file at `path` (below `base`) unless something is there already,
 * a link included: false then, and nothing is changed. The file appears whole,
 * with its `mode` and `owner`: it is written under a new name first and then
 * linked in, and a link is never made over an existing name.
 */
export function createAgentFileSync(
  base: string,
  path: string,
  data: string | Buffer,
  options: { mode?: number; folderMode?: number; owner?: { uid: number; gid: number } } = {},
): boolean {
  const { mode = 0o600, folderMode = 0o700, owner } = options;
  const folder = holdFolder(base, dirname(path), true, folderMode);
  if (!folder) throw new Error(`${dirname(path)} could not be made`);
  try {
    const name = basename(path);
    const temp = `${folder.ref}/.${name}.${randomUUID()}.tmp`;
    const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try {
      try {
        writeFileSync(fd, data);
        if (owner) {
          try {
            fchownSync(fd, owner.uid, owner.gid);
          } catch (err) {
            // Not root: the server owns the file, as it does everything else here.
            if (code(err) !== "EPERM") throw err;
          }
        }
        fchmodSync(fd, mode);
      } finally {
        closeSync(fd);
      }
      try {
        linkSync(temp, `${folder.ref}/${name}`);
        return true;
      } catch (err) {
        if (code(err) === "EEXIST") return false;
        throw err;
      }
    } finally {
      try {
        unlinkSync(temp);
      } catch {
        // Already gone, or swapped for something this server leaves alone.
      }
    }
  } finally {
    folder.close();
  }
}

/**
 * Open a new, empty file at `path` (below `base`) for writing, in place of
 * whatever is there (a link is replaced, not written through). The caller
 * closes the returned descriptor; a child process can be handed it as output.
 */
export function openNewAgentFileSync(base: string, path: string, mode = 0o600): number {
  const folder = holdFolder(base, dirname(path), true);
  if (!folder) throw new Error(`${dirname(path)} could not be made`);
  try {
    const name = basename(path);
    const temp = `${folder.ref}/.${name}.${randomUUID()}.tmp`;
    const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode);
    try {
      renameSync(temp, `${folder.ref}/${name}`);
      return fd;
    } catch (err) {
      closeSync(fd);
      rmSync(temp, { force: true });
      throw err;
    }
  } finally {
    folder.close();
  }
}

/**
 * Remove the one file at `path` (below `base`). A link there is removed as a
 * link; with a link on the way to it, nothing is removed.
 */
export function removeAgentConfigFileSync(base: string, path: string): void {
  const folder = holdExistingFolder(base, dirname(path));
  if (!folder) return;
  try {
    unlinkSync(`${folder.ref}/${basename(path)}`);
  } catch (err) {
    if (code(err) !== "ENOENT") throw err;
  } finally {
    folder.close();
  }
}

/**
 * Remove `path` (below `base`) the way `rm -rf` would, but only when every
 * folder between `base` and it is a real folder. Through a link, `rm` would
 * delete whatever the link points at: another agent's sign-ins, or this
 * server's own files. A link at `path` itself is removed as a link.
 */
export async function removeAgentConfigPath(base: string, path: string): Promise<void> {
  const folder = holdExistingFolder(base, dirname(path));
  if (!folder) return;
  try {
    if (!HOLDS_FOLDERS) {
      await rm(join(folder.ref, basename(path)), { recursive: true, force: true });
      return;
    }
    if (folder.fd !== null) ownerMayChange(folder.fd);
    const left = await removeEntry(folder.ref, Buffer.from(basename(path)), 0);
    if (left.length > 0) throw new Error(`${path} was not removed whole: ${left.slice(0, 3).join("; ")}`);
  } finally {
    folder.close();
  }
}

/**
 * `rm -rf` of one entry of a held folder. `rm` itself walks by path, so a
 * folder swapped for a link while it is being emptied would have the link's
 * target emptied. Here a folder is held open before anything in it is
 * touched, and `unlink` and `rmdir` never follow a link.
 *
 * Returns what could not be removed (nothing, normally). Whatever it meets,
 * it goes on with the rest: a folder nested too deep, or one refilled as fast
 * as it is emptied, must not leave the credential beside it in place. So the
 * files of a folder go first and its folders after. Names are bytes, because
 * a name that is not valid text cannot be given back to `unlink` as text.
 */
async function removeEntry(parentRef: string, name: Buffer, depth: number): Promise<string[]> {
  const ref = Buffer.concat([Buffer.from(`${parentRef}/`), name]);
  const shown = name.toString("utf8");
  // The entry can change kind under us (that is the attack), so each kind is tried again.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await removedAsFile(ref)) return [];
    if (depth >= REMOVE_MAX_DEPTH) return [`${shown} is nested too deep to remove`];
    let fd: number;
    try {
      fd = openSync(ref, FOLDER_NO_LINK);
    } catch (err) {
      if (code(err) === "ENOENT") return [];
      if (refusedAsLink(err)) continue;
      throw err;
    }
    const left: string[] = [];
    try {
      ownerMayChange(fd);
      const held = `${PROC_FD}/${fd}`;
      const folders: Buffer[] = [];
      for (const entry of await readdir(held, { encoding: "buffer" })) {
        if (!(await removedAsFile(Buffer.concat([Buffer.from(`${held}/`), entry])))) folders.push(entry);
      }
      for (const entry of folders) left.push(...(await removeEntry(held, entry, depth + 1)));
    } finally {
      closeSync(fd);
    }
    if (left.length > 0) return left;
    try {
      await rmdir(ref);
      return [];
    } catch (err) {
      if (code(err) === "ENOENT") return [];
      if (code(err) !== "ENOTDIR" && code(err) !== "ENOTEMPTY") throw err;
    }
  }
  return [`${shown} kept changing while it was being removed`];
}

/**
 * Let the owner change the held folder, so a folder an agent's command made
 * read-only (`chmod 555`) can still be emptied: without this the credential in
 * it outlives a sign-out. Through the folder itself, never its path. A server
 * that does not own the folder leaves it as it is.
 */
function ownerMayChange(fd: number): void {
  try {
    const { mode } = fstatSync(fd);
    if ((mode & 0o700) !== 0o700) fchmodSync(fd, (mode & 0o7777) | 0o700);
  } catch (err) {
    if (code(err) !== "EPERM") throw err;
  }
}

/** Remove the entry at `ref` unless it is a folder. True when it is gone. */
async function removedAsFile(ref: Buffer): Promise<boolean> {
  try {
    await unlink(ref);
    return true;
  } catch (err) {
    if (code(err) === "ENOENT") return true;
    // A folder: EISDIR on Linux, EPERM by POSIX.
    if (code(err) === "EISDIR" || code(err) === "EPERM") return false;
    throw err;
  }
}
