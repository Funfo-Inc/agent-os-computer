/**
 * The bot token an agent's shell hands to lark-cli.
 *
 * lark-cli keeps its bot (tenant) token only inside its own process, so every
 * `lark-cli … --as bot` command mints a new one first, at
 * accounts.larksuite.com/oauth/v3/token. That endpoint rate-limits the caller's
 * IP, and every agent computer on the cloud host leaves through the same one: on
 * 2026-10-28, 27% of one computer's bot commands and 9% of another's failed with
 * `failed to parse TAT response (HTTP 429)`, rising with the day's traffic and
 * in the same hours on both. The CLI still behaves this way in its latest
 * release (1.0.100).
 *
 * So the agent computer keeps the token instead. Before an agent's command,
 * the runtime makes sure the agent's lark-cli config home holds a current
 * token for the app lark-cli is set up for (LARK_BOT_TOKEN_FILE), minted
 * through the classic open-apis endpoint and cached ~2 h (lark-tenant-token.ts):
 * one mint per bot every ~1.5 h instead of one per command. The image's
 * `lark-cli` front (shims/lark-cli, first on the agent's PATH) passes it to
 * commands that say `--as bot` through the CLI's own
 * LARKSUITE_CLI_TENANT_ACCESS_TOKEN. Other commands run unchanged: a token in
 * the environment makes lark-cli act as the bot for the whole command, so a
 * `--as user` command would be refused and a command with no `--as` could
 * switch identity.
 *
 * Minting needs the app's secret, which comes from one of two places:
 *   - the agent's channel bot (Keychain, `LARK_APP_ID__<SLUG>`), when lark-cli
 *     is set up for that same app (tools/lark-auth.ts binds it);
 *   - otherwise lark-cli's own keyring for this agent (lark-store.ts), where
 *     the CLI put the secret of whatever app it was set up for. Until 0.261.0
 *     only the first was used, so an agent with a Lark app but no Lark channel
 *     had no kept token: 11 of one computer's 23 lark-cli agents on 2026-11-11,
 *     each still minting per command.
 *
 * Every command of an agent with lark-cli set up refreshes the file, not only
 * the ones whose text says `lark-cli`: an agent's script calls the CLI from
 * inside Python, and that command line names only the script. The refresh is
 * a cache read unless the token is close to its end.
 *
 * With lark-cli set up for several apps, or for an app whose secret is in
 * neither place, the file is removed and the CLI mints as before. The token is
 * a credential for the agent's own bot, kept beside the CLI's config where the
 * agent's commands can already act as that bot.
 *
 * That folder is one the agent's commands can write, and this server writes
 * the token there before every command. So it writes, reads and removes
 * without following a link (agent-config-file.ts): a link left under the
 * token's name, or in place of the folder, would otherwise carry the write to
 * any file this server can write, the Keychain among them.
 */
import { createDecipheriv } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";

import {
  agentOwnFolder,
  readAgentConfigFileSync,
  readAgentFileBytesSync,
  removeAgentConfigFileSync,
  writeAgentConfigFileSync,
} from "./agent-config-file.js";
import { agentLarkConfigHome } from "./config.js";
import { channelLarkApp } from "./lark-secret-keys.js";
import { agentLarkStoreDir, larkKeyringIn } from "./lark-store.js";
import { apiBase, freshTenantToken } from "./lark-tenant-token.js";

/** The token file in the agent's lark-cli config home (read by shims/lark-cli). */
export const LARK_BOT_TOKEN_FILE = "agent-os-bot-token";

/** Where the image keeps its CLI fronts; first on the agent command PATH (workspace.ts). */
export const AGENT_SHIM_DIR = "/opt/agent-os/bin";

/** A token handed out has at least this long left; Lark renews under 30 minutes. */
const MIN_REMAINING_MS = 25 * 60_000;

/** How long a command waits for the refresh before running anyway (the CLI then mints itself). */
export const LARK_BOT_TOKEN_WAIT_MS = 5_000;

/** After a failed refresh, the agent's next commands don't wait on another try for this long. */
export const LARK_BOT_TOKEN_RETRY_MS = 60_000;

/** True when the agent has lark-cli set up: only its commands refresh a token. */
export function hasLarkCliConfig(root: string, slug: string): boolean {
  return existsSync(join(agentLarkConfigHome(root, slug), "config.json"));
}

/** The agent command PATH: the image's CLI fronts ahead of the volume's `bin`. */
export function agentCommandPath(path: string | undefined): string {
  const rest = (path ?? "/usr/local/bin:/usr/bin:/bin").split(":").filter((dir) => dir && dir !== AGENT_SHIM_DIR);
  return [AGENT_SHIM_DIR, ...rest].join(":");
}

type Deps = {
  env?: NodeJS.ProcessEnv;
  mint?: typeof freshTenantToken;
  now?: () => number;
};

type BotApp = { appId: string; appSecret: string; brand: "lark" | "feishu" };

const inflight = new Map<string, Promise<void>>();
const written = new Map<string, string>();
const warned = new Set<string>();
const failedAt = new Map<string, number>();

/**
 * Make sure the agent's token file is current (or gone, when there's no bot
 * to hand out). Never throws; concurrent calls for one agent share one refresh.
 */
export function refreshLarkBotToken(root: string, slug: string, deps: Deps = {}): Promise<void> {
  const key = `${root}\0${slug}`;
  const running = inflight.get(key);
  if (running) return running;
  const now = (deps.now ?? Date.now)();
  const failed = failedAt.get(key);
  if (failed !== undefined && now - failed < LARK_BOT_TOKEN_RETRY_MS) return Promise.resolve();
  const job = refresh(root, slug, deps)
    .then(() => {
      failedAt.delete(key);
    })
    .catch((error: unknown) => {
      failedAt.set(key, now);
      if (warned.has(key)) return;
      warned.add(key);
      console.warn(`[lark-bot-token] ${slug}: ${error instanceof Error ? error.message : String(error)} — lark-cli mints its own token`);
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/** `refreshLarkBotToken`, but a command never waits longer than `ms` for it. */
export async function refreshLarkBotTokenWithin(root: string, slug: string, ms = LARK_BOT_TOKEN_WAIT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    refreshLarkBotToken(root, slug),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

async function refresh(root: string, slug: string, deps: Deps): Promise<void> {
  const own = agentOwnFolder(root, slug);
  const home = agentLarkConfigHome(root, slug);
  const file = join(home, LARK_BOT_TOKEN_FILE);
  const config = boundApp(own, join(home, "config.json"));
  const app = config ? botApp(root, slug, config, deps.env ?? process.env) : null;
  if (!config || !app) {
    remove(own, file);
    return;
  }
  const { token, expiresAt } = await (deps.mint ?? freshTenantToken)(apiBase(app.brand), app.appId, app.appSecret, MIN_REMAINING_MS);
  // A link under the token's name is not the token: it is written again, as a file.
  if (written.get(file) === token && lstatSync(file, { throwIfNoEntry: false })?.isFile()) return;
  writeAgentConfigFileSync(
    own,
    file,
    `APP_ID=${app.appId}\nBRAND=${app.brand}\nTOKEN=${token}\nEXPIRES_AT=${Math.floor(expiresAt / 1000)}\n`,
    0o600,
    // Readable by whoever reads the CLI's own config (the agent's uid under uid isolation).
    { uid: config.uid, gid: config.gid },
  );
  written.set(file, token);
}

type BoundApp = {
  appId: string;
  brand: "lark" | "feishu";
  /** The keyring account config.json names for the app secret, when it names one. */
  secretId: string | null;
  uid: number;
  gid: number;
};

/** The one app lark-cli is set up for, with its config file's owner; null when unset or several. */
function boundApp(own: string, configPath: string): BoundApp | null {
  try {
    const text = readAgentConfigFileSync(own, configPath);
    if (text === null) return null;
    const parsed = JSON.parse(text) as {
      apps?: Array<{ appId?: unknown; brand?: unknown; appSecret?: unknown }>;
    };
    const apps = Array.isArray(parsed.apps) ? parsed.apps : [];
    const app = apps.length === 1 ? apps[0] : null;
    const appId = typeof app?.appId === "string" ? app.appId : null;
    if (!appId) return null;
    const secretId = (app?.appSecret as { id?: unknown } | null | undefined)?.id;
    const { uid, gid } = lstatSync(configPath);
    return {
      appId,
      brand: app?.brand === "lark" ? "lark" : "feishu",
      secretId: typeof secretId === "string" && secretId ? secretId : null,
      uid,
      gid,
    };
  } catch {
    return null;
  }
}

/**
 * The app to mint for: the agent's channel bot when lark-cli is on that app,
 * else the app lark-cli is set up for, with the secret from the agent's own
 * lark-cli keyring. The keyring is the agent's (the `by-agent/<slug>` link is
 * outside its folder), so a command that edits the app id in config.json only
 * points at a secret that keyring doesn't have.
 *
 * What is inside the keyring is the agent's to change, though: a command
 * could leave a link to another agent's `master.key` and app secret there.
 * Read through it, this server minted that agent's bot token and handed it
 * over in this agent's token file. So the keyring is read from the store's
 * real folder, never through a link (`readLarkKeyring`).
 */
function botApp(root: string, slug: string, config: BoundApp, env: NodeJS.ProcessEnv): BotApp | null {
  const channel = channelLarkApp(slug, env);
  if (channel && channel.appId === config.appId) return channel;
  const store = agentLarkStoreDir(root, slug);
  if (!store) return null;
  const appSecret =
    readLarkKeyring(store, `appsecret_${config.appId}`) ??
    (config.secretId ? readLarkKeyring(store, config.secretId) : null);
  return appSecret ? { appId: config.appId, appSecret, brand: config.brand } : null;
}

/** A key file is 32 bytes and a secret's file a few hundred; anything larger isn't one. */
const KEYRING_FILE_MAX_BYTES = 64 * 1024;

const KEYRING_IV_BYTES = 12;
const KEYRING_TAG_BYTES = 16;

/**
 * One value from lark-cli's file keyring (what it uses on Linux): `master.key`
 * is a raw AES-256 key, and `<account>.enc` is IV ‖ ciphertext ‖ GCM tag, the
 * account name with anything outside `[A-Za-z0-9._-]` turned into `_`
 * (larksuite/cli internal/keychain/keychain_other.go). Null when the file is
 * missing or doesn't open: the format is the CLI's own, so a change there
 * leaves the agent minting for itself, as before.
 */
export function readLarkKeyring(store: string, account: string): string | null {
  try {
    // From the store's real folder down, through real folders, and no file through a link.
    const dir = larkKeyringIn(store);
    const key = readAgentFileBytesSync(store, join(dir, "master.key"), KEYRING_FILE_MAX_BYTES);
    const data = readAgentFileBytesSync(
      store,
      join(dir, `${account.replace(/[^a-zA-Z0-9._-]/g, "_")}.enc`),
      KEYRING_FILE_MAX_BYTES,
    );
    if (!key || !data || key.length !== 32 || data.length <= KEYRING_IV_BYTES + KEYRING_TAG_BYTES) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, KEYRING_IV_BYTES));
    decipher.setAuthTag(data.subarray(data.length - KEYRING_TAG_BYTES));
    const plain = Buffer.concat([
      decipher.update(data.subarray(KEYRING_IV_BYTES, data.length - KEYRING_TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
    return plain.trim() || null;
  } catch {
    return null;
  }
}

function remove(own: string, file: string): void {
  written.delete(file);
  removeAgentConfigFileSync(own, file);
}

export function resetLarkBotTokenForTests(): void {
  inflight.clear();
  written.clear();
  warned.clear();
  failedAt.clear();
}
