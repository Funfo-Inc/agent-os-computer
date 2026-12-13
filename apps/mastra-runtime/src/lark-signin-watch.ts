/**
 * Tells people when a personal Lark sign-in on an agent has ended.
 *
 * A person can sign an agent in to Lark as themselves (`lark_auth_setup` with
 * `sign_in_as_user`); the agent's `lark-cli … --as user` commands then act as
 * them. That sign-in ends without anyone choosing to end it, in two ways:
 *
 *   - expired: Lark's refresh token lasts 7 days from its last use, so an
 *     agent that goes a week without a `--as user` command loses it;
 *   - removed: lark-cli deletes the stored sign-in when a renewal fails in a
 *     way it can't read. The renewal goes to accounts.larksuite.com/oauth/v3/token,
 *     which rate-limits the one address every agent computer leaves through,
 *     and its 429 body isn't JSON: two attempts, then `refresh failed … token
 *     cleared` (larksuite/cli internal/auth/uat_client.go). On 2026-11-11 that
 *     signed a member out in the middle of a document edit.
 *
 * Either way the next command fails with `need_user_authorization`, and that
 * was the first anyone heard of it: in a chat the person found out mid-task,
 * and in a task or a channel turn nobody found out at all.
 *
 * So the agent computer watches each agent's sign-in:
 *   - after every agent command, a file check (is the token lark-cli's config
 *     names still in the agent's keyring?). It catches a removal as it
 *     happens and adds a line to that command's output saying so;
 *   - at start and once an hour, `lark-cli auth status` (no network), which
 *     also sees a sign-in that expired with nobody using it.
 * When a sign-in it had seen working is gone, it tells the control plane
 * (/api/runtime/lark/signin-ended), which notifies the agent's owner.
 *
 * Since 0.263.0 a sign-in that lark-cli deleted over a 429 is put back first
 * (lark-signin-guard.ts), and then nothing is reported: this watch tells
 * people about the sign-ins that stay gone. Both checks also keep the guard's
 * copy current, and the hourly one clears copies and records that no agent
 * stands behind any more.
 *
 * What it saw last is kept per agent in `<root>/.lark-data/signin-watch/`,
 * outside every agent's folder. The first look at an agent is only recorded,
 * so a sign-in that ended before this existed is not announced. `auth logout`
 * (Disconnect) empties the config's user list, so a chosen sign-out reads as
 * "no sign-in", never as "ended".
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { agentLarkConfigHome, loadEnv } from "./config.js";
import {
  dropLarkSignInBackup,
  dropUnlistedLarkSignInBackup,
  listedSignIn,
  restoreLarkSignIn,
  signInRestoredNote,
  signInTokenPresent,
  snapshotLarkSignIn,
  sweepLarkSignInBackups,
  type ListedSignIn,
} from "./lark-signin-guard.js";
import { larkDataRoot, larkSignInWatchFile } from "./lark-store.js";
import { callAgentOsApi } from "./tool-http.js";

export const LARK_SIGNIN_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const FIRST_SWEEP_DELAY_MS = 60_000;
const POST_TIMEOUT_MS = 5_000;
const SAFE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export type LarkSignInEndReason = "expired" | "removed";

export { listedSignIn, signInTokenPresent, type ListedSignIn };

/** What `lark-cli auth status` says about the listed user (its `identities.user`). */
export type SignInStatus =
  | { state: "signed_in"; refreshExpiresAt: number | null }
  | { state: "ended"; expired: boolean };

export type LarkSignInEnded = {
  agentSlug: string;
  userOpenId: string;
  userName: string;
  reason: LarkSignInEndReason;
};

type Saved = {
  userOpenId: string;
  userName: string;
  state: "signed_in" | "ended";
  /** Epoch ms the refresh token runs out, as last read; tells expired from removed. */
  refreshExpiresAt: number | null;
  /** Set while an ended sign-in still has to reach the control plane. */
  pending?: LarkSignInEndReason;
};

export type LarkSignInDeps = {
  now?: () => number;
  /** `identities.user` from `lark-cli auth status` for the agent; null when the CLI didn't answer. */
  readStatus?: (slug: string) => Promise<Record<string, unknown> | null>;
  /** Where an ended sign-in goes; true once the control plane has it. */
  deliver?: (ended: LarkSignInEnded) => Promise<boolean>;
};

let defaultReadStatus: LarkSignInDeps["readStatus"];
const saved = new Map<string, Saved | null>();
const checking = new Map<string, Promise<void>>();

/** Test seam: forget what was read from disk and any check in flight. */
export function resetLarkSignInWatchForTests(): void {
  saved.clear();
  checking.clear();
  defaultReadStatus = undefined;
}

function load(root: string, slug: string): Saved | null {
  const key = `${root}\0${slug}`;
  if (saved.has(key)) return saved.get(key) ?? null;
  let value: Saved | null = null;
  try {
    const parsed = JSON.parse(readFileSync(larkSignInWatchFile(root, slug), "utf8")) as Partial<Saved>;
    if (
      typeof parsed.userOpenId === "string" &&
      (parsed.state === "signed_in" || parsed.state === "ended")
    ) {
      value = {
        userOpenId: parsed.userOpenId,
        userName: typeof parsed.userName === "string" ? parsed.userName : "",
        state: parsed.state,
        refreshExpiresAt: typeof parsed.refreshExpiresAt === "number" ? parsed.refreshExpiresAt : null,
        ...(parsed.pending === "expired" || parsed.pending === "removed" ? { pending: parsed.pending } : {}),
      };
    }
  } catch {
    // No record yet (or an unreadable one): the next full check writes it.
  }
  saved.set(key, value);
  return value;
}

function store(root: string, slug: string, value: Saved | null): void {
  saved.set(`${root}\0${slug}`, value);
  const file = larkSignInWatchFile(root, slug);
  try {
    if (!value) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    console.warn(`[lark-signin] ${slug}: couldn't save what was seen`, error);
  }
}

/** Read `identities.user` of `lark-cli auth status`; null when it says nothing we can act on. */
export function signInStatusFrom(user: Record<string, unknown> | null | undefined): SignInStatus | null {
  if (!user || typeof user !== "object") return null;
  if (user.available === true) {
    const at = typeof user.refreshExpiresAt === "string" ? Date.parse(user.refreshExpiresAt) : NaN;
    return { state: "signed_in", refreshExpiresAt: Number.isFinite(at) ? at : null };
  }
  if (user.status !== "missing" || typeof user.openId !== "string") return null;
  return { state: "ended", expired: /expired/i.test(`${user.tokenStatus ?? ""} ${user.message ?? ""}`) };
}

/** The line added to a command's output when the sign-in ended under it. */
export function signInEndedNote(ended: LarkSignInEnded): string {
  const who = ended.userName || "the signed-in person";
  const why =
    ended.reason === "expired"
      ? "Lark ends a sign-in that goes 7 days without use"
      : "Lark refused to renew it, and lark-cli removed it";
  return (
    `[Agent OS] The personal Lark sign-in of ${who} on this agent has ended: ${why}. ` +
    "Their Lark account and their permissions in Lark are unchanged. Tell the person this before anything else, " +
    "and offer to sign in again (`lark_auth_setup` with `sign_in_as_user: true`). Don't switch to the bot without saying so."
  );
}

function ended(slug: string, listed: ListedSignIn, reason: LarkSignInEndReason): LarkSignInEnded {
  return { agentSlug: slug, userOpenId: listed.userOpenId, userName: listed.userName, reason };
}

async function report(root: string, slug: string, value: Saved, what: LarkSignInEnded, deps: LarkSignInDeps): Promise<void> {
  const delivered = await (deps.deliver ?? deliverToControlPlane)(what).catch(() => false);
  if (delivered) {
    const { pending: _done, ...rest } = value;
    store(root, slug, rest);
  }
}

/**
 * The file check, after an agent command. Returns a note for that command's
 * output when its sign-in was deleted over a 429 and put back
 * (lark-signin-guard.ts), or when a sign-in seen working is gone for real;
 * null otherwise. Never throws.
 */
export function noteLarkSignInAfterCommand(root: string, slug: string, deps: LarkSignInDeps = {}): string | null {
  try {
    const listed = listedSignIn(root, slug);
    const before = load(root, slug);
    if (!listed) {
      if (before) store(root, slug, null);
      dropUnlistedLarkSignInBackup(root, slug);
      return null;
    }
    const present = signInTokenPresent(root, slug, listed);
    // A renewal in this command rewrote the sign-in: keep the guard's copy current.
    if (present === true) snapshotLarkSignIn(root, slug, deps);
    // Deleted over a 429 and back before anyone was told: nothing ended.
    if (present === false && restoreLarkSignIn(root, slug, deps)) return signInRestoredNote(listed);
    if (!before || before.userOpenId !== listed.userOpenId) {
      // Someone new signed in, or a first look: the full check records it.
      void checkLarkSignIn(root, slug, deps);
      return null;
    }
    if (before.state !== "signed_in" || present !== false) return null;
    dropLarkSignInBackup(root, slug);
    const now = (deps.now ?? Date.now)();
    const reason: LarkSignInEndReason =
      before.refreshExpiresAt !== null && now >= before.refreshExpiresAt ? "expired" : "removed";
    const what = ended(slug, listed, reason);
    const next: Saved = { ...before, userName: listed.userName, state: "ended", pending: reason };
    store(root, slug, next);
    void report(root, slug, next, what, deps);
    return signInEndedNote(what);
  } catch (error) {
    console.warn(`[lark-signin] ${slug}: check after a command failed`, error);
    return null;
  }
}

/**
 * The full check: ask lark-cli (no network) and record what it says. The
 * first look at a sign-in is only recorded. Never throws; concurrent calls for
 * one agent share one check.
 */
export function checkLarkSignIn(root: string, slug: string, deps: LarkSignInDeps = {}): Promise<void> {
  const key = `${root}\0${slug}`;
  const running = checking.get(key);
  if (running) return running;
  const job = fullCheck(root, slug, deps)
    .catch((error: unknown) => console.warn(`[lark-signin] ${slug}: check failed`, error))
    .finally(() => checking.delete(key));
  checking.set(key, job);
  return job;
}

async function fullCheck(root: string, slug: string, deps: LarkSignInDeps): Promise<void> {
  const listed = listedSignIn(root, slug);
  const before = load(root, slug);
  if (!listed) {
    if (before) store(root, slug, null);
    dropUnlistedLarkSignInBackup(root, slug);
    return;
  }
  const readStatus = deps.readStatus ?? defaultReadStatus;
  const status = signInStatusFrom(readStatus ? await readStatus(slug) : null);
  if (!status) return;
  const known = before && before.userOpenId === listed.userOpenId ? before : null;
  const base = { userOpenId: listed.userOpenId, userName: listed.userName };

  if (status.state === "signed_in") {
    snapshotLarkSignIn(root, slug, deps);
    store(root, slug, { ...base, state: "signed_in", refreshExpiresAt: status.refreshExpiresAt });
    return;
  }
  // Deleted over a 429 where no command hook saw it (a background process):
  // put back, and what was recorded stands.
  if (restoreLarkSignIn(root, slug, deps)) return;
  // Ended for real: a copy of the sign-in must not outlive it.
  dropLarkSignInBackup(root, slug);
  if (!known) {
    store(root, slug, { ...base, state: "ended", refreshExpiresAt: null });
    return;
  }
  if (known.state === "ended") {
    // Already seen ended; only a notice that never got through is left to do.
    if (known.pending) await report(root, slug, known, ended(slug, listed, known.pending), deps);
    return;
  }
  const now = (deps.now ?? Date.now)();
  const reason: LarkSignInEndReason =
    status.expired || (known.refreshExpiresAt !== null && now >= known.refreshExpiresAt) ? "expired" : "removed";
  const next: Saved = { ...known, userName: listed.userName, state: "ended", pending: reason };
  store(root, slug, next);
  await report(root, slug, next, ended(slug, listed, reason), deps);
}

/** Every agent folder with a lark-cli config. */
function larkAgents(root: string): string[] {
  try {
    return readdirSync(join(root, "agents")).filter(
      (slug) => SAFE_SLUG.test(slug) && existsSync(join(agentLarkConfigHome(root, slug), "config.json")),
    );
  } catch {
    return [];
  }
}

/**
 * Check every agent once, one after another, then clear what no agent stands
 * behind any more: records of agents that are gone (or have no lark-cli
 * config left), and the guard's copies of sign-ins nobody lists.
 */
export async function sweepLarkSignIns(root: string, deps: LarkSignInDeps = {}): Promise<void> {
  const agents = larkAgents(root);
  for (const slug of agents) await checkLarkSignIn(root, slug, deps);
  try {
    for (const name of readdirSync(join(larkDataRoot(root), "signin-watch"))) {
      const slug = name.endsWith(".json") ? name.slice(0, -".json".length) : null;
      if (slug && SAFE_SLUG.test(slug) && !agents.includes(slug)) store(root, slug, null);
    }
  } catch {
    // Nothing recorded yet.
  }
  sweepLarkSignInBackups(root, deps);
}

/**
 * Start watching: a first sweep a minute after start, then hourly. The timers
 * don't keep the process alive, and `readStatus` also serves the checks the
 * after-command hook starts.
 */
export function startLarkSignInWatch(root: string, readStatus: NonNullable<LarkSignInDeps["readStatus"]>): void {
  defaultReadStatus = readStatus;
  const sweep = () => void sweepLarkSignIns(root).catch(() => undefined);
  setTimeout(sweep, FIRST_SWEEP_DELAY_MS).unref();
  setInterval(sweep, LARK_SIGNIN_SWEEP_INTERVAL_MS).unref();
}

async function deliverToControlPlane(what: LarkSignInEnded): Promise<boolean> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    console.warn(`[lark-signin] ${what.agentSlug}: sign-in ended (${what.reason}) — no APP_URL, owner not notified`);
    return false;
  }
  console.warn(`[lark-signin] ${what.agentSlug}: sign-in ended (${what.reason}) — notifying the agent's owner`);
  const res = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/lark/signin-ended`,
    env.gatewaySecret,
    {
      tenantId: env.tenantId,
      agentSlug: what.agentSlug,
      userOpenId: what.userOpenId,
      userName: what.userName,
      reason: what.reason,
    },
    { timeoutMs: POST_TIMEOUT_MS },
  );
  if (!res.ok) console.warn(`[lark-signin] control plane answered HTTP ${res.status}`);
  return res.ok;
}
