/**
 * Puts a personal Lark sign-in back when lark-cli deleted it over an HTTP 429.
 *
 * lark-cli renews a person's sign-in at accounts.larksuite.com/oauth/v3/token.
 * When that endpoint answers 429, the body isn't JSON, and the CLI treats an
 * unreadable answer as "the refresh token may be spent": it tries once more,
 * then deletes the sign-in (larksuite/cli internal/auth/uat_client.go,
 * `refreshRetryAndClear`). A 429 is a refusal, so nothing was spent and the
 * deleted sign-in was still good.
 *
 * It is not rare, and it is not our traffic. On one agent computer, an agent whose task
 * uses its owner's sign-in every night met a 429 on 2 of 3 nightly renewals
 * (2026-11-08 and 11-10; the second deleted it), and a member lost theirs in
 * the middle of a document edit on 11-11. Each time that run was the only one
 * in progress on the whole fleet. The watch (lark-signin-watch.ts) only tells
 * the owner afterwards; this keeps the sign-in.
 *
 * How:
 *   - While a sign-in is in the keyring, the runtime keeps a copy of that
 *     keyring (a few small files) in `.lark-data/signin-backup/<store>/`,
 *     refreshed whenever the sign-in's file changes: before and after each
 *     command of an agent with lark-cli set up, and at the hourly check.
 *   - When the sign-in's file is gone, and every renewal lark-cli logged since
 *     the copy was taken was answered 429, the files that went missing are put
 *     back: the sign-in, the key it is bound to, and that key's record
 *     (`deleteStoredToken` removes all three). Nothing that still exists is
 *     overwritten.
 *
 * The keyring is the agent's to change (the sandbox binds its store
 * read-write), so a command can leave a link anywhere in it. Followed out
 * here, a link to another agent's keyring had this copy take that agent's
 * sign-in, and the restore hand it to this agent as files of its own. So the
 * keyring is reached from the store's real folder through real folders only,
 * only regular files are copied, each opened without following a link, and a
 * file is put back only where nothing is (agent-config-file.ts).
 *
 * It restores in that case only. A renewal that got any other answer means the
 * copy is out of date (a 200 replaced the refresh token) or Lark really
 * rejected the sign-in, and then the copy is dropped and the watch reports the
 * sign-in as ended.
 *
 * The copy is a person's credential, so it never outlives the sign-in: it is
 * removed when the sign-in ends for real, when nobody on that store has the
 * person signed in any more (`lark-cli auth logout`, Disconnect), with the
 * store (lark-store.ts `removeAgentLarkStore`), and by the hourly sweep for
 * anything those missed. It sits beside the stores, not inside one, so no
 * command's sandbox can see it, and it is readable by the server only.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  agentOwnFolder,
  createAgentFileSync,
  listAgentFolderSync,
  lstatAgentEntrySync,
  readAgentConfigFileSync,
  readAgentFileBytesSync,
} from "./agent-config-file.js";
import { agentLarkConfigHome } from "./config.js";
import {
  agentLarkStoreDir,
  agentLarkStoreId,
  agentsOnLarkStore,
  larkDataRoot,
  larkKeyringIn,
  larkSignInBackupDir,
} from "./lark-store.js";

/** Lark keeps a refresh token for 7 days from its last use; an older copy can't be good. */
const REFRESH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** A keyring is a handful of small files; anything bigger isn't one. */
const MAX_FILES = 200;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_DEPTH = 4;
/** lark-cli writes one line per answer; a day's auth log is a few KB. */
const LOG_MAX_BYTES = 4 * 1024 * 1024;

/** The personal sign-in lark-cli's config names for an agent. */
export type ListedSignIn = { appId: string; userOpenId: string; userName: string };

type Manifest = {
  /** When the copy was taken (epoch ms): renewals logged after this decide a restore. */
  takenAt: number;
  /** The sign-in's file in the keyring, and what it looked like when copied. */
  tokenFile: string;
  tokenMtimeMs: number;
  tokenSize: number;
  files: Array<{ path: string; uid: number; gid: number; mode: number }>;
};

export type LarkSignInGuardDeps = { now?: () => number };

/** The one personal sign-in the agent's lark-cli config names; null when there is none. */
export function listedSignIn(root: string, slug: string): ListedSignIn | null {
  try {
    // The agent's commands write this file: never read through a link (or a pipe) there.
    const text = readAgentConfigFileSync(agentOwnFolder(root, slug), join(agentLarkConfigHome(root, slug), "config.json"));
    if (text === null) return null;
    const parsed = JSON.parse(text) as {
      apps?: Array<{ appId?: unknown; users?: Array<{ userOpenId?: unknown; userName?: unknown }> }>;
    };
    const apps = Array.isArray(parsed.apps) ? parsed.apps : [];
    const app = apps.length === 1 ? apps[0] : null;
    const user = Array.isArray(app?.users) ? app.users[0] : null;
    if (typeof app?.appId !== "string" || typeof user?.userOpenId !== "string") return null;
    return {
      appId: app.appId,
      userOpenId: user.userOpenId,
      userName: typeof user.userName === "string" ? user.userName : "",
    };
  } catch {
    return null;
  }
}

/** The sign-in's file name in lark-cli's keyring: the app and the user, anything outside `[A-Za-z0-9._-]` as `_`. */
export function signInTokenFile(listed: ListedSignIn): string {
  return `${`${listed.appId}_${listed.userOpenId}`.replace(/[^a-zA-Z0-9._-]/g, "_")}.enc`;
}

/** The agent's keyring: `store` is its store's real folder, where every walk into `dir` starts. */
type Keyring = { store: string; dir: string };

function keyringOf(root: string, slug: string): Keyring | null {
  const store = agentLarkStoreDir(root, slug);
  return store ? { store, dir: larkKeyringIn(store) } : null;
}

/**
 * Whether the listed user's token is still in the agent's keyring; null when
 * the agent has no keyring of its own to look in (lark-store.ts makes one on
 * first use), or a link stands where its keyring folder should be.
 */
export function signInTokenPresent(root: string, slug: string, listed: ListedSignIn): boolean | null {
  const keyring = keyringOf(root, slug);
  if (!keyring || !lstatAgentEntrySync(keyring.store, keyring.dir)?.isDirectory()) return null;
  // Anything at the name counts, a link included: a restore never puts a file over it.
  return lstatAgentEntrySync(keyring.store, join(keyring.dir, signInTokenFile(listed))) !== null;
}

function readManifest(backup: string): Manifest | null {
  try {
    const parsed = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8")) as Partial<Manifest>;
    if (
      typeof parsed.takenAt !== "number" ||
      typeof parsed.tokenFile !== "string" ||
      typeof parsed.tokenMtimeMs !== "number" ||
      typeof parsed.tokenSize !== "number" ||
      !Array.isArray(parsed.files)
    ) {
      return null;
    }
    const files = parsed.files.filter(
      (file) =>
        file &&
        typeof file.path === "string" &&
        safeRelative(file.path) &&
        typeof file.uid === "number" &&
        typeof file.gid === "number" &&
        typeof file.mode === "number",
    );
    return { takenAt: parsed.takenAt, tokenFile: parsed.tokenFile, tokenMtimeMs: parsed.tokenMtimeMs, tokenSize: parsed.tokenSize, files };
  } catch {
    return null;
  }
}

/** A path that stays inside the keyring: no absolute path, no `..`. */
function safeRelative(path: string): boolean {
  return path.length > 0 && !path.startsWith("/") && !path.split("/").some((part) => part === "" || part === "." || part === "..");
}

/**
 * The keyring's regular files, relative, without lark-cli's lock and temp
 * files. Each folder is listed from that folder itself, reached through real
 * folders; a link, a pipe or a device in it is left out. Null when the walk
 * meets too much, or a folder turns into a link while it is walked.
 */
function keyringFiles(keyring: Keyring): string[] | null {
  const out: string[] = [];
  let bytes = 0;
  const walk = (relative: string, depth: number): boolean => {
    const names = listAgentFolderSync(keyring.store, relative ? join(keyring.dir, relative) : keyring.dir);
    if (names === null) return false;
    for (const name of names) {
      const path = relative ? `${relative}/${name}` : name;
      const entry = lstatAgentEntrySync(keyring.store, join(keyring.dir, path));
      if (entry?.isDirectory()) {
        if (depth >= MAX_DEPTH || !walk(path, depth + 1)) return false;
        continue;
      }
      if (!entry?.isFile() || name.endsWith(".lock") || name.endsWith(".tmp")) continue;
      bytes += entry.size;
      out.push(path);
      if (out.length > MAX_FILES || bytes > MAX_BYTES) return false;
    }
    return true;
  };
  try {
    return walk("", 0) ? out.sort() : null;
  } catch {
    return null;
  }
}

/**
 * Keep the copy current: taken again whenever the sign-in's file has changed
 * (lark-cli rewrites it at each renewal, about every 2 hours of use). Does
 * nothing while the sign-in's file is absent, so a copy that may be needed for
 * a restore is never replaced by an empty one. Never throws.
 */
export function snapshotLarkSignIn(root: string, slug: string, deps: LarkSignInGuardDeps = {}): void {
  try {
    const listed = listedSignIn(root, slug);
    const storeId = agentLarkStoreId(root, slug);
    const keyring = keyringOf(root, slug);
    if (!listed || !storeId || !keyring) return;
    const tokenFile = signInTokenFile(listed);
    const tokenPath = join(keyring.dir, tokenFile);
    const token = lstatAgentEntrySync(keyring.store, tokenPath);
    if (!token?.isFile()) return;
    const backup = larkSignInBackupDir(root, storeId);
    const current = readManifest(backup);
    if (current && current.tokenFile === tokenFile && current.tokenMtimeMs === token.mtimeMs && current.tokenSize === token.size) {
      return;
    }
    const files = keyringFiles(keyring);
    if (!files) return;

    const staging = `${backup}.${process.pid}.tmp`;
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(join(staging, "files"), { recursive: true, mode: 0o700 });
    const manifest: Manifest = {
      takenAt: (deps.now ?? Date.now)(),
      tokenFile,
      tokenMtimeMs: token.mtimeMs,
      tokenSize: token.size,
      files: [],
    };
    for (const path of files) {
      const source = join(keyring.dir, path);
      const stat = lstatAgentEntrySync(keyring.store, source);
      const bytes = stat?.isFile() ? readAgentFileBytesSync(keyring.store, source, MAX_BYTES) : null;
      // Gone, or no longer a regular file, since the listing: not a copy to keep.
      if (!stat || !bytes) {
        rmSync(staging, { recursive: true, force: true });
        return;
      }
      const target = join(staging, "files", path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { mode: 0o600 });
      manifest.files.push({ path, uid: stat.uid, gid: stat.gid, mode: stat.mode & 0o777 });
    }
    // lark-cli may have renewed while the files were being read: a copy that
    // straddles a renewal pairs one sign-in with another's key, so drop it and
    // let the next command take a clean one.
    const after = lstatAgentEntrySync(keyring.store, tokenPath);
    if (!after?.isFile() || after.mtimeMs !== token.mtimeMs || after.size !== token.size) {
      rmSync(staging, { recursive: true, force: true });
      return;
    }
    writeFileSync(join(staging, "manifest.json"), JSON.stringify(manifest), { mode: 0o600 });
    rmSync(backup, { recursive: true, force: true });
    renameSync(staging, backup);
  } catch (error) {
    console.warn(`[lark-signin] ${slug}: couldn't keep a copy of the sign-in`, error);
  }
}

/** One renewal lark-cli logged: when, and what Lark's token endpoint answered. */
export type LoggedRenewal = { at: number; status: number };

/**
 * The renewals in an agent's lark-cli auth log (`logs/auth-<date>.log`, one
 * `auth-response:` line per answer), oldest first. Only the two newest files:
 * a restore looks at what happened since the copy, which is recent.
 */
export function loggedRenewals(root: string, slug: string): LoggedRenewal[] {
  // The agent's own folder: listed and read without following a link.
  const own = agentOwnFolder(root, slug);
  const dir = join(agentLarkConfigHome(root, slug), "logs");
  let names: string[];
  try {
    names = (listAgentFolderSync(own, dir) ?? [])
      .filter((name) => /^auth-\d{4}-\d{2}-\d{2}\.log$/.test(name))
      .sort()
      .slice(-2);
  } catch {
    return [];
  }
  const out: LoggedRenewal[] = [];
  for (const name of names) {
    let text: string | null;
    try {
      text = readAgentConfigFileSync(own, join(dir, name), LOG_MAX_BYTES);
    } catch {
      continue;
    }
    if (text === null) continue;
    for (const line of text.split("\n")) {
      const match = /\btime=(\S+) path=\/oauth\/v3\/token status=(\d{3})\b/.exec(line);
      if (!match) continue;
      const [, time = "", status = ""] = match;
      // lark-cli writes nanoseconds; Date.parse is only promised milliseconds.
      const at = Date.parse(time.replace(/(\.\d{3})\d*(Z|[+-]\d{2}:\d{2})$/, "$1$2"));
      if (Number.isFinite(at)) out.push({ at, status: Number(status) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Put the sign-in back when lark-cli deleted it over a 429. True when it is
 * back. Restores only what is missing, the sign-in's own file last, so the
 * CLI never finds a sign-in whose key isn't there yet. Never throws.
 */
export function restoreLarkSignIn(root: string, slug: string, deps: LarkSignInGuardDeps = {}): boolean {
  try {
    const listed = listedSignIn(root, slug);
    const storeId = agentLarkStoreId(root, slug);
    if (!listed || !storeId || signInTokenPresent(root, slug, listed) !== false) return false;
    const backup = larkSignInBackupDir(root, storeId);
    const manifest = readManifest(backup);
    const tokenFile = signInTokenFile(listed);
    if (!manifest || manifest.tokenFile !== tokenFile) return false;
    const now = (deps.now ?? Date.now)();
    if (now - manifest.tokenMtimeMs >= REFRESH_WINDOW_MS) return false;
    const since = loggedRenewals(root, slug).filter((renewal) => renewal.at > manifest.takenAt);
    if (since.length === 0 || since.some((renewal) => renewal.status !== 429)) return false;

    const keyring = keyringOf(root, slug);
    if (!keyring) return false;
    const put = (file: Manifest["files"][number]) => {
      const source = join(backup, "files", file.path);
      if (!existsSync(source)) return;
      // Through real folders only, and only where nothing is, a link
      // included: a sign-in made in the meantime is never overwritten, and
      // nothing is written through a link a command left in the keyring.
      createAgentFileSync(keyring.store, join(keyring.dir, file.path), readFileSync(source), {
        mode: file.mode,
        owner: { uid: file.uid, gid: file.gid },
      });
    };
    const others = manifest.files.filter((file) => file.path !== tokenFile);
    for (const file of others) put(file);
    // The sign-in last, and only once every file it goes with is a real file
    // in place: something else left at a key's name (a link, a folder) would
    // leave the CLI a sign-in whose key it cannot open.
    const keysInPlace = others.every((file) => lstatAgentEntrySync(keyring.store, join(keyring.dir, file.path))?.isFile());
    if (!keysInPlace) {
      console.warn(`[lark-signin] ${slug}: a key of the copied sign-in is not a file in the keyring; the sign-in was not put back`);
      return false;
    }
    const token = manifest.files.find((file) => file.path === tokenFile);
    if (token) put(token);
    const restored = signInTokenPresent(root, slug, listed) === true;
    if (restored) {
      console.warn(`[lark-signin] ${slug}: Lark refused the sign-in's renewal (HTTP 429) and lark-cli deleted it; put back`);
    }
    return restored;
  } catch (error) {
    console.warn(`[lark-signin] ${slug}: couldn't put the sign-in back`, error);
    return false;
  }
}

/** The line added to a command's output when its sign-in was put back. */
export function signInRestoredNote(listed: ListedSignIn): string {
  const who = listed.userName || "the signed-in person";
  return (
    `[Agent OS] Lark refused to renew the personal Lark sign-in of ${who} just now (HTTP 429, too many requests), ` +
    "and lark-cli deleted it. Agent OS has put it back: the sign-in is still valid, and nobody needs to sign in again. " +
    "Wait about 10 seconds and run the same command again. If it fails this way three times in a row, stop and tell the " +
    "person that Lark is refusing sign-in renewals right now and that you will try again later."
  );
}

/** Drop the copy for the agent's store: its sign-in has ended for real. */
export function dropLarkSignInBackup(root: string, slug: string): void {
  const storeId = agentLarkStoreId(root, slug);
  if (storeId) rmSync(larkSignInBackupDir(root, storeId), { recursive: true, force: true });
}

/** True while some agent on the store still has the copied sign-in's person signed in. */
function backupStillListed(root: string, storeId: string): boolean {
  const manifest = readManifest(larkSignInBackupDir(root, storeId));
  if (!manifest) return false;
  return agentsOnLarkStore(root, storeId).some((slug) => {
    const listed = listedSignIn(root, slug);
    return listed !== null && signInTokenFile(listed) === manifest.tokenFile;
  });
}

/** Drop the agent's store's copy once nobody on that store lists its person (sign-out, Disconnect). */
export function dropUnlistedLarkSignInBackup(root: string, slug: string): void {
  const storeId = agentLarkStoreId(root, slug);
  if (!storeId || !existsSync(larkSignInBackupDir(root, storeId))) return;
  if (!backupStillListed(root, storeId)) rmSync(larkSignInBackupDir(root, storeId), { recursive: true, force: true });
}

/**
 * The hourly sweep's part: remove every copy that no listed sign-in stands
 * behind (the store is gone, the person signed out outside a command, the
 * copy is past Lark's 7 days), and staging folders a crash left.
 */
export function sweepLarkSignInBackups(root: string, deps: LarkSignInGuardDeps = {}): void {
  const dir = join(larkDataRoot(root), "signin-backup");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const now = (deps.now ?? Date.now)();
  for (const name of names) {
    const manifest = readManifest(join(dir, name));
    const keep = manifest !== null && now - manifest.tokenMtimeMs < REFRESH_WINDOW_MS && backupStillListed(root, name);
    if (!keep) rmSync(join(dir, name), { recursive: true, force: true });
  }
}
