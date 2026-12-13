import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { agentLarkConfigHome } from "./config.js";
import {
  checkLarkSignIn,
  listedSignIn,
  noteLarkSignInAfterCommand,
  resetLarkSignInWatchForTests,
  signInStatusFrom,
  signInTokenPresent,
  sweepLarkSignIns,
  type LarkSignInEnded,
} from "./lark-signin-watch.js";
import { agentLarkDataDir, larkDataRoot } from "./lark-store.js";
import { runAfterCommand } from "./sandbox-exec-limit.js";

const root = mkdtempSync(join(tmpdir(), "agent-os-lark-signin-"));
after(() => rmSync(root, { recursive: true, force: true }));

const SLUG = "lark-leo";
const APP = "cli_docs";
const USER = "ou_person";
const home = agentLarkConfigHome(root, SLUG);
// The agent's own store, behind its by-agent link, as lark-store.ts lays it out.
const keyring = join(larkDataRoot(root), "stores", `agent-${SLUG}`, "lark-cli");
const tokenFile = join(keyring, `${APP}_${USER}.enc`);
const stateFile = join(larkDataRoot(root), "signin-watch", `${SLUG}.json`);
const NOW = Date.UTC(2026, 10, 11, 7, 10, 0);
const DAY = 24 * 60 * 60 * 1000;

function signIn(users: Array<{ userOpenId: string; userName: string }> = [{ userOpenId: USER, userName: "Wu" }]): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.json"), JSON.stringify({ apps: [{ appId: APP, brand: "lark", users }] }));
  mkdirSync(keyring, { recursive: true });
  const link = agentLarkDataDir(root, SLUG);
  if (!lstatSync(link, { throwIfNoEntry: false })) {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join("..", "stores", `agent-${SLUG}`), link);
  }
  writeFileSync(tokenFile, "token");
}

const ready = (refreshExpiresAt: number) => ({
  status: "ready",
  available: true,
  openId: USER,
  refreshExpiresAt: new Date(refreshExpiresAt).toISOString(),
});
const missing = (message: string, tokenStatus?: string) => ({
  status: "missing",
  available: false,
  openId: USER,
  message,
  ...(tokenStatus ? { tokenStatus } : {}),
});

function deps(status: Record<string, unknown> | null, delivered = true) {
  const sent: LarkSignInEnded[] = [];
  return {
    sent,
    deps: {
      now: () => NOW,
      readStatus: async () => status,
      deliver: async (ended: LarkSignInEnded) => {
        sent.push(ended);
        return delivered;
      },
    },
  };
}

/** Lets the fire-and-forget report after a command finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

beforeEach(() => {
  resetLarkSignInWatchForTests();
  rmSync(join(root, "agents"), { recursive: true, force: true });
  rmSync(larkDataRoot(root), { recursive: true, force: true });
});

test("reads who signed in from lark-cli's config and finds their token in the agent's keyring", () => {
  assert.equal(listedSignIn(root, SLUG), null);
  signIn();
  const listed = listedSignIn(root, SLUG);
  assert.deepEqual(listed, { appId: APP, userOpenId: USER, userName: "Wu" });
  assert.equal(signInTokenPresent(root, SLUG, listed!), true);
  rmSync(tokenFile);
  assert.equal(signInTokenPresent(root, SLUG, listed!), false);
  rmSync(agentLarkDataDir(root, SLUG), { recursive: true });
  assert.equal(signInTokenPresent(root, SLUG, listed!), null);
});

test("reads lark-cli's status: working, expired, removed, or nothing to act on", () => {
  assert.deepEqual(signInStatusFrom(ready(NOW + DAY)), { state: "signed_in", refreshExpiresAt: NOW + DAY });
  assert.deepEqual(signInStatusFrom({ status: "needs_refresh", available: true, openId: USER }), {
    state: "signed_in",
    refreshExpiresAt: null,
  });
  assert.deepEqual(signInStatusFrom(missing("User identity: missing (refresh token expired)", "expired")), {
    state: "ended",
    expired: true,
  });
  assert.deepEqual(signInStatusFrom(missing(`User identity: missing (no token in keychain for ${USER})`)), {
    state: "ended",
    expired: false,
  });
  assert.equal(signInStatusFrom({ status: "error", available: false, openId: USER }), null);
  assert.equal(signInStatusFrom({ status: "missing", available: false }), null);
  assert.equal(signInStatusFrom(null), null);
});

test("the first look is only recorded: a sign-in that had already ended is not announced", async () => {
  signIn();
  rmSync(tokenFile);
  const { sent, deps: d } = deps(missing("User identity: missing (no token in keychain)"));
  await checkLarkSignIn(root, SLUG, d);
  assert.deepEqual(sent, []);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).state, "ended");
  assert.equal(noteLarkSignInAfterCommand(root, SLUG, d), null);
});

test("a sign-in removed under a command is noted in its output and reported once", async () => {
  signIn();
  await checkLarkSignIn(root, SLUG, deps(ready(NOW + 6 * DAY)).deps);
  assert.equal(noteLarkSignInAfterCommand(root, SLUG, deps(null).deps), null);

  rmSync(tokenFile);
  const { sent, deps: d } = deps(null);
  const note = noteLarkSignInAfterCommand(root, SLUG, d);
  assert.match(note ?? "", /^\[Agent OS\] The personal Lark sign-in of Wu on this agent has ended: Lark refused to renew it/);
  await settle();
  assert.deepEqual(sent, [{ agentSlug: SLUG, userOpenId: USER, userName: "Wu", reason: "removed" }]);
  assert.equal(noteLarkSignInAfterCommand(root, SLUG, d), null);
  await checkLarkSignIn(root, SLUG, deps(missing("User identity: missing (no token in keychain)")).deps);
  assert.equal(sent.length, 1);
});

test("a token gone after its 7 days ran out is reported as expired", async () => {
  signIn();
  await checkLarkSignIn(root, SLUG, deps(ready(NOW - 1000)).deps);
  rmSync(tokenFile);
  const { sent, deps: d } = deps(null);
  assert.match(noteLarkSignInAfterCommand(root, SLUG, d) ?? "", /7 days without use/);
  await settle();
  assert.equal(sent[0]?.reason, "expired");
});

test("the hourly check sees a sign-in that expired with nobody using it", async () => {
  signIn();
  await checkLarkSignIn(root, SLUG, deps(ready(NOW + DAY)).deps);
  const { sent, deps: d } = deps(missing("User identity: missing (refresh token expired)", "expired"));
  await sweepLarkSignIns(root, d);
  assert.deepEqual(sent, [{ agentSlug: SLUG, userOpenId: USER, userName: "Wu", reason: "expired" }]);
  await sweepLarkSignIns(root, d);
  assert.equal(sent.length, 1);
});

test("a notice that didn't reach the control plane is sent again by the next check", async () => {
  signIn();
  await checkLarkSignIn(root, SLUG, deps(ready(NOW + DAY)).deps);
  const gone = missing("User identity: missing (no token in keychain)");
  const failed = deps(gone, false);
  await checkLarkSignIn(root, SLUG, failed.deps);
  assert.equal(failed.sent.length, 1);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).pending, "removed");

  resetLarkSignInWatchForTests(); // a restart: only the file remembers
  const again = deps(gone);
  await checkLarkSignIn(root, SLUG, again.deps);
  assert.equal(again.sent.length, 1);
  assert.equal("pending" in JSON.parse(readFileSync(stateFile, "utf8")), false);
});

test("signing out on purpose is not an ended sign-in, and signing in again starts over", async () => {
  signIn();
  await checkLarkSignIn(root, SLUG, deps(ready(NOW + DAY)).deps);
  // `lark-cli auth logout` (Disconnect) empties the user list and removes the token.
  signIn([]);
  rmSync(tokenFile);
  const out = deps(null);
  assert.equal(noteLarkSignInAfterCommand(root, SLUG, out.deps), null);
  await settle();
  assert.deepEqual(out.sent, []);
  assert.equal(existsSync(stateFile), false);

  signIn();
  const back = deps(ready(NOW + 7 * DAY));
  assert.equal(noteLarkSignInAfterCommand(root, SLUG, back.deps), null);
  await checkLarkSignIn(root, SLUG, back.deps);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).state, "signed_in");
});

test("a status lark-cli couldn't give changes nothing", async () => {
  signIn();
  await checkLarkSignIn(root, SLUG, deps(ready(NOW + DAY)).deps);
  const { sent, deps: d } = deps({ status: "error", available: false, openId: USER });
  await checkLarkSignIn(root, SLUG, d);
  assert.deepEqual(sent, []);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).state, "signed_in");
});

test("the note goes at the end of the command's stderr, and a failing hook changes nothing", () => {
  const result = { success: false, exitCode: 1, stdout: "", stderr: "need_user_authorization", executionTimeMs: 5 };
  assert.equal(
    runAfterCommand({ afterCommand: () => "[Agent OS] note" }, result).stderr,
    "need_user_authorization\n[Agent OS] note\n",
  );
  assert.equal(runAfterCommand({ afterCommand: () => null }, result), result);
  assert.equal(
    runAfterCommand(
      {
        afterCommand: () => {
          throw new Error("boom");
        },
      },
      result,
    ),
    result,
  );
});
