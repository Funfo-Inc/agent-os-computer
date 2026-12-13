import {
  copyFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

import { agentLarkConfigHome } from "./config.js";

/**
 * Per-agent lark-cli keyring.
 *
 * lark-cli keeps its secrets in an encrypted file store, `<data dir>/lark-cli/`:
 * `master.key`, one `appsecret_<appId>.enc` per app and one
 * `<appId>_<userOpenId>.enc` per signed-in user. The data dir is
 * `$LARKSUITE_CLI_DATA_DIR`, else `~/.local/share` (XDG_DATA_HOME is ignored).
 * The per-agent `LARKSUITE_CLI_CONFIG_DIR` (config.ts `agentLarkConfigHome`)
 * holds only `config.json`, which names the app and its users. The secrets
 * stayed in ONE store under the server's HOME, shared by every agent, until the
 * command sandbox gave commands a per-agent HOME: the store dropped out of
 * their view and every Lark agent's shell lost its sign-in (0.177.0).
 *
 * Each agent now has a store of its own, outside its folder:
 *
 *   <root>/.lark-data/stores/<id>/lark-cli/…          a keyring
 *   <root>/.lark-data/by-agent/<slug> -> ../stores/<id>
 *
 * `LARKSUITE_CLI_DATA_DIR` is `by-agent/<slug>` everywhere. The server-side
 * auth tools follow the link; the sandbox binds the store it points at onto
 * that path, so a command sees its own store and nothing else of `.lark-data`.
 * The link is the trusted record of which store an agent uses: it sits outside
 * every agent's folder, so a command can't repoint it (editing the appId in
 * config.json only makes lark-cli look for a secret its store doesn't have).
 *
 * Migration, once per volume: every agent configured before this gets a store
 * with copies of what its config.json names from the old shared store. Agents
 * on the same app share one store (`app-<appId>`): Lark rotates a user's
 * refresh token when it is used, so two copies of one sign-in would leave
 * whichever agent refreshes second signed out. Every other agent gets
 * `agent-<slug>` on first use. The old store is left in place, so an older
 * image still finds its sign-ins.
 */

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MIGRATED_MARKER = ".migrated-v1";

/** `<root>/.lark-data`: hidden from commands like the rest of the volume root. */
export function larkDataRoot(root: string): string {
  return join(root, ".lark-data");
}

function storesDir(root: string): string {
  return join(larkDataRoot(root), "stores");
}

/** `LARKSUITE_CLI_DATA_DIR` for an agent's lark-cli (the CLI appends `lark-cli/`). */
export function agentLarkDataDir(root: string, slug: string): string {
  return join(larkDataRoot(root), "by-agent", slug);
}

/** The id of the store an agent's link points at (`app-<appId>` or `agent-<slug>`); null without a link. */
export function agentLarkStoreId(root: string, slug: string): string | null {
  try {
    const id = basename(readlinkSync(agentLarkDataDir(root, slug)));
    return SAFE_NAME.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Every agent whose link points at a store. */
export function agentsOnLarkStore(root: string, storeId: string): string[] {
  try {
    return readdirSync(join(larkDataRoot(root), "by-agent")).filter((slug) => agentLarkStoreId(root, slug) === storeId);
  } catch {
    return [];
  }
}

/** What the sign-in watch saw last for an agent (lark-signin-watch.ts). */
export function larkSignInWatchFile(root: string, slug: string): string {
  return join(larkDataRoot(root), "signin-watch", `${slug}.json`);
}

/**
 * Where the sign-in guard keeps its copy of a store's keyring
 * (lark-signin-guard.ts). Beside the stores, not inside one: a command's
 * sandbox binds only its own store, so no command sees a copy.
 */
export function larkSignInBackupDir(root: string, storeId: string): string {
  return join(larkDataRoot(root), "signin-backup", storeId);
}

/** The shared keyring every agent used before per-agent stores: the CLI's default. */
export function legacyLarkKeyring(): string {
  return join(process.env.LARKSUITE_CLI_DATA_DIR || join(homedir(), ".local", "share"), "lark-cli");
}

/**
 * The real dir of the store an agent's link points at, after migrating the
 * volume and creating `agent-<slug>` when the agent has no store yet. Null when
 * it can't be prepared; lark-cli then finds no sign-in.
 */
export function ensureAgentLarkStore(
  root: string,
  slug: string,
  legacy: string = legacyLarkKeyring(),
): string | null {
  if (!SAFE_NAME.test(slug)) return null;
  try {
    migrateLegacyLarkStore(root, legacy);
    return storeBehind(root, slug) ?? linkStore(root, slug, `agent-${slug}`);
  } catch (error) {
    console.error(`[lark-store] could not prepare the Lark store for ${slug}:`, error);
    return null;
  }
}

/**
 * The real folder of the store an agent's link points at, or null when it has
 * none (nothing is made here). What this server reads and writes in an agent's
 * keyring starts from this folder, never from `by-agent/<slug>`.
 *
 * The keyring inside it, `lark-cli/`, and every file in that are the agent's
 * to change: the sandbox binds the store read-write. A command can put a link
 * there, to another agent's keyring for one. Inside the sandbox that link
 * leads nowhere; out here it would lead into the other store. So this server
 * goes into the keyring through real folders only and opens no file in it
 * through a link (agent-config-file.ts), and runs lark-cli itself only inside
 * a sandbox that shows this store and nothing else (tools/lark-auth.ts).
 */
export function agentLarkStoreDir(root: string, slug: string): string | null {
  if (!SAFE_NAME.test(slug)) return null;
  try {
    // Changes nothing: what is not a link into `stores/` is left for
    // `ensureAgentLarkStore` to put right before the agent's next command.
    const link = agentLarkDataDir(root, slug);
    if (!lstatSync(link).isSymbolicLink()) return null;
    const target = realpathSync(link);
    return dirname(target) === realpathSync(storesDir(root)) ? target : null;
  } catch {
    return null;
  }
}

/** The keyring folder lark-cli keeps in a store. */
export function larkKeyringIn(store: string): string {
  return join(store, "lark-cli");
}

/**
 * The store an agent's link resolves to, or null. A link that dangles or leads
 * anywhere but a store is removed; a real directory in its place (lark-cli
 * writing before the link existed) is moved aside rather than deleted.
 */
function storeBehind(root: string, slug: string): string | null {
  const link = agentLarkDataDir(root, slug);
  let isLink: boolean;
  try {
    isLink = lstatSync(link).isSymbolicLink();
  } catch {
    return null;
  }
  if (!isLink) {
    renameSync(link, `${link}.stray-${Date.now()}`);
    console.warn(`[lark-store] moved a stray directory aside for ${slug}`);
    return null;
  }
  try {
    const target = realpathSync(link);
    if (dirname(target) === realpathSync(storesDir(root))) return target;
  } catch {
    /* dangling */
  }
  rmSync(link, { force: true });
  return null;
}

function linkStore(root: string, slug: string, id: string): string {
  mkdirSync(join(storesDir(root), id, "lark-cli"), { recursive: true, mode: 0o700 });
  const link = agentLarkDataDir(root, slug);
  mkdirSync(dirname(link), { recursive: true, mode: 0o700 });
  symlinkSync(join("..", "stores", id), link);
  return realpathSync(link);
}

type ConfiguredApp = { appId: string; files: string[] };

/** The apps an agent's config.json names, with the keyring files each needs. */
function configuredApps(root: string, slug: string): ConfiguredApp[] {
  let config: unknown;
  try {
    config = JSON.parse(readFileSync(join(agentLarkConfigHome(root, slug), "config.json"), "utf8"));
  } catch {
    return [];
  }
  const apps = (config as { apps?: unknown })?.apps;
  if (!Array.isArray(apps)) return [];
  const out: ConfiguredApp[] = [];
  for (const app of apps as Array<Record<string, unknown>>) {
    const appId = app?.appId;
    if (typeof appId !== "string" || !SAFE_NAME.test(appId)) continue;
    const files = new Set([`appsecret_${appId}.enc`]);
    const secretId = (app.appSecret as { id?: unknown } | undefined)?.id;
    if (typeof secretId === "string" && SAFE_NAME.test(secretId)) files.add(`${secretId}.enc`);
    for (const user of Array.isArray(app.users) ? (app.users as Array<Record<string, unknown>>) : []) {
      const openId = user?.userOpenId;
      if (typeof openId === "string" && SAFE_NAME.test(openId)) files.add(`${appId}_${openId}.enc`);
    }
    out.push({ appId, files: [...files] });
  }
  return out;
}

const migratedRoots = new Set<string>();

/**
 * Once per volume (marker `.lark-data/.migrated-v1`): give every agent whose
 * config.json names a Lark app a store holding copies of that app's secret and
 * its users' tokens from the old shared store. Agents are grouped by their
 * first app. Copies never overwrite, and the old store is not touched.
 */
export function migrateLegacyLarkStore(root: string, legacy: string = legacyLarkKeyring()): void {
  if (migratedRoots.has(root)) return;
  const marker = join(larkDataRoot(root), MIGRATED_MARKER);
  if (existsSync(marker)) {
    migratedRoots.add(root);
    return;
  }
  const groups = new Map<string, { slugs: string[]; files: Set<string> }>();
  for (const slug of agentSlugs(root)) {
    const apps = configuredApps(root, slug);
    const first = apps[0];
    if (!first) continue;
    const group = groups.get(first.appId) ?? { slugs: [], files: new Set<string>() };
    group.slugs.push(slug);
    for (const app of apps) for (const file of app.files) group.files.add(file);
    groups.set(first.appId, group);
  }
  let copied = 0;
  for (const [appId, group] of groups) {
    const id = `app-${appId}`;
    const keyring = join(storesDir(root), id, "lark-cli");
    mkdirSync(keyring, { recursive: true, mode: 0o700 });
    if (sameMasterKey(legacy, keyring)) {
      for (const name of ["master.key", ...group.files]) {
        if (copyIfMissing(join(legacy, name), join(keyring, name))) copied += 1;
      }
    } else {
      console.error(`[lark-store] ${id} already has a different master.key; not copying into it`);
    }
    for (const slug of group.slugs) {
      if (!storeBehind(root, slug)) linkStore(root, slug, id);
    }
  }
  mkdirSync(larkDataRoot(root), { recursive: true, mode: 0o700 });
  writeFileSync(marker, `${new Date().toISOString()}\n`);
  migratedRoots.add(root);
  if (groups.size > 0) {
    console.log(`[lark-store] migrated ${groups.size} Lark app(s), ${copied} file(s) copied from the shared store`);
  }
}

function agentSlugs(root: string): string[] {
  try {
    return readdirSync(join(root, "agents"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && SAFE_NAME.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** Files encrypted under one master.key only open with that key. */
function sameMasterKey(legacy: string, keyring: string): boolean {
  try {
    return readFileSync(join(keyring, "master.key")).equals(readFileSync(join(legacy, "master.key")));
  } catch {
    // Either side has none: nothing in the store yet, or nothing to copy.
    return true;
  }
}

function copyIfMissing(src: string, dest: string): boolean {
  try {
    copyFileSync(src, dest, constants.COPYFILE_EXCL);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "EEXIST") {
      console.error(`[lark-store] could not copy ${basename(src)}:`, error);
    }
    return false;
  }
}

/**
 * On agent delete: drop its link, and the store behind it when no other agent
 * still uses that store. What the sign-in watch recorded for the agent goes
 * too, and the guard's copy of the store's keyring goes with the store.
 */
export function removeAgentLarkStore(root: string, slug: string): void {
  if (!SAFE_NAME.test(slug)) return;
  rmSync(larkSignInWatchFile(root, slug), { force: true });
  const link = agentLarkDataDir(root, slug);
  let id: string | null = null;
  try {
    id = basename(readlinkSync(link));
  } catch {
    /* no link */
  }
  rmSync(link, { recursive: true, force: true });
  if (!id || !SAFE_NAME.test(id)) return;
  const byAgent = dirname(link);
  const stillUsed = (() => {
    try {
      return readdirSync(byAgent).some((other) => {
        try {
          return basename(readlinkSync(join(byAgent, other))) === id;
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
  })();
  if (!stillUsed) {
    rmSync(join(storesDir(root), id), { recursive: true, force: true });
    rmSync(larkSignInBackupDir(root, id), { recursive: true, force: true });
  }
}

/** Test seam: forget which volumes were migrated in this process. */
export function resetLarkStoreMigrationForTests(): void {
  migratedRoots.clear();
}
