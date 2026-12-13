import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { agentBrowserProfile, legacyBrowserProfile } from "../config";
import {
  BROWSER_PAGE_GUARD_SCRIPT,
  browserToolsSystemPrompt,
  LOCALHOST_ON_THE_MAC,
  SHARED_BROWSER,
  browserToolDeadlineMs,
  browserToolFloorMs,
  browserToolTimeoutResult,
  installPageGuards,
  navigateBlankPageForTakeover,
  pageShaper,
  planAdmission,
  profileLockPid,
  sweepStaleProfileLock,
  withDeadline,
  withSharedHands,
  withTakeoverGuard,
} from "./browser";
import { createSharedHands } from "../browser-shared-hands";

function profileDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "browser-profile-"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Chromium's lock is a symlink whose TARGET is `<hostname>-<pid>`. */
function writeLock(dir: string, target: string): void {
  symlinkSync(target, join(dir, "SingletonLock"));
  symlinkSync("1234567890", join(dir, "SingletonCookie"));
  writeFileSync(join(dir, "SingletonSocket"), "");
}

/**
 * `lstat`, not `existsSync`: Chromium's lock is a symlink to `<host>-<pid>`,
 * which is not a real path, so `existsSync` follows it and reports every lock as
 * absent — which would make every "was it cleared?" assertion below pass whether
 * the sweep ran or not.
 */
function present(dir: string, name: string): boolean {
  try {
    return Boolean(lstatSync(join(dir, name)));
  } catch {
    return false;
  }
}

function locked(dir: string): boolean {
  return present(dir, "SingletonLock");
}

// ---------------------------------------------------------------------------
// Per-agent profile paths
// ---------------------------------------------------------------------------

test("each agent gets its own profile dir under its own workspace", () => {
  const a = agentBrowserProfile("/home/mastra", "browser-c639fcc9");
  const b = agentBrowserProfile("/home/mastra", "assistant-c639fcc9");
  assert.equal(a, "/home/mastra/agents/browser-c639fcc9/.config/browser/profile");
  assert.notEqual(a, b);
  // Distinct dirs are the whole point: Chromium locks a user-data-dir to one
  // process, so a shared path is what made a second agent's launch fail.
  assert.notEqual(a, legacyBrowserProfile("/home/mastra"));
});

test("a slug carrying path separators cannot escape agents/", () => {
  assert.throws(() => agentBrowserProfile("/home/mastra", "../../etc"), /outside agents\//);
  assert.throws(() => agentBrowserProfile("/home/mastra", ".."), /outside agents\//);
  assert.throws(() => agentBrowserProfile("/home/mastra", "/etc/shadow"), /outside agents\//);
});

// ---------------------------------------------------------------------------
// Stale-lock sweep — the "locked by another Chromium process" failure
// ---------------------------------------------------------------------------

test("a lock from another host is cleared (the container was replaced)", () => {
  // The observed failure: the profile is on the durable volume, the pod is not,
  // so after a redeploy the lock names a host that no longer exists and Chromium
  // refuses to break it ("...on another computer (<slug>-7bb7b65dd8-zj2lq)").
  const dir = profileDir();
  writeLock(dir, "acme-hq-7bb7b65dd8-zj2lq-53");
  sweepStaleProfileLock(dir);
  assert.equal(locked(dir), false);
  // The sibling files go too — a leftover socket/cookie confuses the next launch.
  assert.equal(present(dir, "SingletonSocket"), false);
  assert.equal(present(dir, "SingletonCookie"), false);
});

test("a lock held by a LIVE process on this host is left alone", () => {
  // This is a real second Chromium. Breaking the lock would let two processes
  // into one profile, which is what corrupts it.
  const dir = profileDir();
  writeLock(dir, `${hostname()}-${process.pid}`);
  sweepStaleProfileLock(dir);
  assert.equal(locked(dir), true);
});

test("a lock from a dead pid on this host is cleared", () => {
  const dir = profileDir();
  // pid 0x7FFFFFFF is above every realistic pid_max, so it cannot be running.
  writeLock(dir, `${hostname()}-2147483647`);
  sweepStaleProfileLock(dir);
  assert.equal(locked(dir), false);
});

test("hostnames containing dashes still parse (pod names always do)", () => {
  const dir = profileDir();
  // Only the LAST dash separates the pid — `acme-hq-5ff46c7b6b-8wfv6` is the host.
  writeLock(dir, "acme-hq-5ff46c7b6b-8wfv6-123");
  sweepStaleProfileLock(dir);
  assert.equal(locked(dir), false);
});

// ---------------------------------------------------------------------------
// Admission — which browser gets closed when N agents want to browse
// ---------------------------------------------------------------------------

const sess = (slug: string, lastUsedAt: number, inFlight = 0) => ({ slug, lastUsedAt, inFlight });

test("under the cap, nothing is closed", () => {
  const plan = planAdmission([sess("a", 100), sess("b", 200)], 3);
  assert.deepEqual(plan, { evict: [], short: 0 });
});

test("at the cap, the COLDEST idle browser is closed to make room", () => {
  const cold = sess("cold", 100);
  const warm = sess("warm", 900);
  const plan = planAdmission([warm, cold], 2);
  assert.deepEqual(plan.evict, [cold]);
  assert.equal(plan.short, 0);
});

test("a browser mid-action is never evicted, however cold", () => {
  // Closing this one would kill the page a working agent is standing on.
  const busyButCold = sess("busy", 1, 1);
  const idleButWarm = sess("idle", 999);
  const plan = planAdmission([busyButCold, idleButWarm], 2);
  assert.deepEqual(plan.evict, [idleButWarm]);
  assert.equal(plan.short, 0);
});

test("all live browsers busy → refuse rather than kill someone's page", () => {
  const plan = planAdmission([sess("a", 1, 1), sess("b", 2, 1)], 2);
  assert.deepEqual(plan.evict, []);
  assert.equal(plan.short, 1, "caller turns a non-zero short into a retryable error");
});

test("over the cap (cap lowered by an override) frees every slot it needs", () => {
  const live = [sess("a", 4), sess("b", 1), sess("c", 3), sess("d", 2)];
  const plan = planAdmission(live, 2);
  // 4 live, cap 2, +1 for the newcomer = close 3, coldest first.
  assert.deepEqual(
    plan.evict.map((s) => s.slug),
    ["b", "d", "c"],
  );
  assert.equal(plan.short, 0);
});

test("a cap of 1 means the other agent's browser always yields", () => {
  const plan = planAdmission([sess("other", 500)], 1);
  assert.deepEqual(
    plan.evict.map((s) => s.slug),
    ["other"],
  );
});

test("no lock, or an unrecognised one, is a no-op rather than a throw", () => {
  const clean = profileDir();
  assert.doesNotThrow(() => sweepStaleProfileLock(clean));
  const odd = profileDir();
  symlinkSync("nodashes", join(odd, "SingletonLock"));
  sweepStaleProfileLock(odd);
  // Unparseable: leave it to Chromium rather than guessing.
  assert.equal(locked(odd), true);
  assert.doesNotThrow(() => sweepStaleProfileLock(join(clean, "does-not-exist")));
});

// --- Per-call deadline -------------------------------------------------------
//
// The live failure: a "print" link opened Chromium's native print dialog, the
// renderer froze, and `browser_tabs` hung in `page.title()` (no timeout of its
// own) for 40 minutes. The deadline turns that into a structured error.

test("deadline: the floor applies when the tool passes no timeout", () => {
  assert.equal(browserToolDeadlineMs({ action: "list" }, 60_000), 60_000);
  assert.equal(browserToolDeadlineMs(undefined, 60_000), 60_000);
});

test("deadline: a tool's own timeout is honored plus a grace", () => {
  assert.equal(browserToolDeadlineMs({ timeout: 120_000 }, 60_000), 135_000);
  // The legacy `{ context: args }` wrapper is read the same way as the input.
  assert.equal(browserToolDeadlineMs({ context: { timeout: 120_000 } }, 60_000), 135_000);
  // A timeout under the floor doesn't lower the deadline.
  assert.equal(browserToolDeadlineMs({ timeout: 10_000 }, 60_000), 60_000);
});

test("deadline: capped at ten minutes however large the requested timeout", () => {
  assert.equal(browserToolDeadlineMs({ timeout: 3_600_000 }, 60_000), 600_000);
});

test("withDeadline: a call that returns in time is passed through", async () => {
  const outcome = await withDeadline(Promise.resolve({ success: true }), 1_000);
  assert.deepEqual(outcome, { timedOut: false, value: { success: true } });
});

test("withDeadline: a call that never returns resolves to timedOut", async () => {
  const outcome = await withDeadline(new Promise<never>(() => undefined), 20);
  assert.deepEqual(outcome, { timedOut: true });
});

test("the timeout result is a structured, retryable error the model can act on", () => {
  const result = browserToolTimeoutResult("browser_tabs", 60_000);
  assert.equal(result.success, false);
  assert.equal(result.code, "timeout");
  assert.equal(result.canRetry, true);
  assert.match(String(result.message), /browser_tabs/);
  assert.match(String(result.message), /60s/);
  assert.match(String(result.recoveryHint), /browser_goto/);
});

// --- Wedged-browser reset: the pid in the profile lock ----------------------

test("profileLockPid: a lock held on THIS host yields its pid", () => {
  const dir = profileDir();
  writeLock(dir, `${hostname()}-${process.pid}`);
  assert.equal(profileLockPid(dir), process.pid);
});

test("profileLockPid: a lock from another host is not ours to kill", () => {
  const dir = profileDir();
  writeLock(dir, "some-other-pod-abc12-4242");
  assert.equal(profileLockPid(dir), null);
});

test("profileLockPid: no lock, or an unparseable one, yields null", () => {
  assert.equal(profileLockPid(profileDir()), null);
  const dir = profileDir();
  writeLock(dir, "garbage");
  assert.equal(profileLockPid(dir), null);
});

// --- Page guard: no native print dialog can ever open ----------------------

test("page guard is installed on the launched context", async () => {
  const installed: string[] = [];
  const manager = {
    getContext: () => ({
      addInitScript: async (script: string) => {
        installed.push(script);
      },
    }),
  };
  assert.equal(await installPageGuards(manager), true);
  assert.deepEqual(installed, [BROWSER_PAGE_GUARD_SCRIPT]);
});

test("page guard: a manager without a live context is a no-op, not a crash", async () => {
  assert.equal(await installPageGuards(null), false);
  assert.equal(await installPageGuards({ getContext: () => null }), false);
  assert.equal(await installPageGuards({}), false);
});

test("page guard script replaces window.print with a no-op", () => {
  const fakeWindow: Record<string, unknown> = {
    print: () => {
      throw new Error("native print dialog opened");
    },
  };
  const warnings: string[] = [];
  const fakeConsole = { warn: (msg: string) => warnings.push(msg) };
  new Function("window", "console", BROWSER_PAGE_GUARD_SCRIPT)(fakeWindow, fakeConsole);
  assert.doesNotThrow(() => (fakeWindow.print as () => void)());
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /print\(\) suppressed/);
});

test("deadline: browser_download gets a five-minute floor, everything else the default", () => {
  assert.equal(browserToolFloorMs("browser_download"), 300_000);
  assert.equal(browserToolFloorMs("browser_tabs"), browserToolFloorMs("browser_goto"));
  assert.ok(browserToolFloorMs("browser_tabs") < browserToolFloorMs("browser_download"));
});

// ---------------------------------------------------------------------------
// Takeover: opening the page the agent asked about
// ---------------------------------------------------------------------------
//
// A browser launched FOR a takeover (the agent's Chromium does not survive a
// redeploy or a scale-to-zero — only its profile does) opens blank, and the
// live view has no address bar, so the runtime steers it to the requested
// page. The rule that matters is "only when blank": navigating a page the
// agent left mid-flow would throw away the form state the person came to
// finish.

function fakePage(url: string, onGoto?: () => void) {
  const calls: string[] = [];
  return {
    calls,
    page: {
      url: () => url,
      goto: async (target: string) => {
        onGoto?.();
        calls.push(target);
      },
    },
  };
}

test("a blank page is pointed at the requested url", async () => {
  const { page, calls } = fakePage("about:blank");
  assert.equal(await navigateBlankPageForTakeover(page, "https://login.jp.mercari.com/signin"), true);
  assert.deepEqual(calls, ["https://login.jp.mercari.com/signin"]);
});

test("a page the agent left mid-flow is NEVER navigated (its form state is the point)", async () => {
  const { page, calls } = fakePage("https://login.jp.mercari.com/signin");
  assert.equal(await navigateBlankPageForTakeover(page, "https://jp.mercari.com/"), false);
  assert.deepEqual(calls, []);
});

test("no requested url, or a refused scheme, leaves the browser alone", async () => {
  for (const requested of [null, undefined, "", "file:///etc/passwd"]) {
    const { page, calls } = fakePage("about:blank");
    assert.equal(await navigateBlankPageForTakeover(page, requested), false, String(requested));
    assert.deepEqual(calls, []);
  }
});

test("a navigation that fails still yields a usable browser", async () => {
  const page = {
    url: () => "about:blank",
    goto: async () => {
      throw new Error("net::ERR_NAME_NOT_RESOLVED");
    },
  };
  assert.equal(await navigateBlankPageForTakeover(page, "https://nope.invalid/"), false);
});

// ---------------------------------------------------------------------------
// The takeover guard
// ---------------------------------------------------------------------------
// While a person is driving, every browser tool must refuse — INCLUDING the
// four that skip admission. Those exemptions are about not acquiring a launch
// slot; when the guard lived inside the admission wrapper they silently opted
// out of the takeover lock too, which left `browser_close` able to close the
// browser under the user's hands and `browser_record` able to film the sign-in
// screen the feature promises never reaches the model.

function fakeTool(id: string, onRun: () => void) {
  return {
    id,
    execute: async () => {
      onRun();
      return { success: true };
    },
  } as unknown as Parameters<typeof withTakeoverGuard>[0];
}

test("a guarded tool refuses while a person holds the browser, and runs once they hand back", async () => {
  let ran = 0;
  const session = { takeover: null as { startedAt: number } | null };
  const tool = withTakeoverGuard(
    fakeTool("browser_click", () => {
      ran += 1;
    }),
    session as never,
  );

  assert.deepEqual(await tool.execute!({} as never, {} as never), { success: true });
  assert.equal(ran, 1);

  session.takeover = { startedAt: Date.now() };
  const refused = (await tool.execute!({} as never, {} as never)) as { success: boolean; note: string };
  assert.equal(refused.success, false);
  assert.match(refused.note, /controlling this browser right now/);
  assert.equal(ran, 1, "the call never reached the page");

  session.takeover = null;
  await tool.execute!({} as never, {} as never);
  assert.equal(ran, 2, "and it works again after the hand-back");
});

test("the tools that skip admission are still guarded — close must not shut the browser mid-takeover", async () => {
  const session = { takeover: { startedAt: Date.now() } as { startedAt: number } | null };
  for (const id of ["browser_close", "browser_record", "browser_request_signin"]) {
    let ran = 0;
    const tool = withTakeoverGuard(
      fakeTool(id, () => {
        ran += 1;
      }),
      session as never,
    );
    const refused = (await tool.execute!({} as never, {} as never)) as { success: boolean };
    assert.equal(refused.success, false, `${id} should refuse during a takeover`);
    assert.equal(ran, 0, `${id} must not reach the browser during a takeover`);
  }
});

// ---------------------------------------------------------------------------
// A page takes the shape of the panel it is shown in, and goes back
// ---------------------------------------------------------------------------

/** A page as the shaper needs it: a size that can be read and set. */
function sizedPage() {
  const page = {
    size: { width: 1280, height: 800 } as { width: number; height: number },
    sets: [] as string[],
    closed: false,
    viewportSize: () => page.size,
    setViewportSize: async (size: { width: number; height: number }) => {
      page.sets.push(`${size.width}x${size.height}`);
      page.size = size;
    },
    isClosed: () => page.closed,
  };
  return page;
}

const QUICK = { minHeight: 500, maxHeight: 1600, restoreMs: 15 };
const rest = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a shaped page is as wide as the browser's and as tall as asked, within limits", async () => {
  const page = sizedPage();
  const shaper = pageShaper(() => false, QUICK);
  assert.deepEqual(await shaper.reshape(page as never, 1189.4), { width: 1280, height: 1189 });
  assert.deepEqual(page.sets, ["1280x1189"]);
  // The same shape again asks the browser for nothing.
  assert.deepEqual(await shaper.reshape(page as never, 1189), { width: 1280, height: 1189 });
  assert.deepEqual(page.sets, ["1280x1189"]);
  assert.deepEqual(await shaper.reshape(page as never, 9000), { width: 1280, height: 1600 });
  assert.deepEqual(await shaper.reshape(page as never, 10), { width: 1280, height: 500 });
  assert.deepEqual(page.sets, ["1280x1189", "1280x1600", "1280x500"]);
  shaper.release(page as never);
});

test("a page is not reshaped while a clip is being filmed, or once it is closed", async () => {
  const page = sizedPage();
  let filming = true;
  const shaper = pageShaper(() => filming, QUICK);
  assert.equal(await shaper.reshape(page as never, 1200), null);
  assert.deepEqual(page.sets, []);
  filming = false;
  page.closed = true;
  assert.equal(await shaper.reshape(page as never, 1200), null);
  assert.deepEqual(page.sets, []);
});

test("a page nobody shapes any more goes back to the browser's own size, after a moment", async () => {
  const page = sizedPage();
  const shaper = pageShaper(() => false, QUICK);
  await shaper.reshape(page as never, 1200);
  shaper.release(page as never);
  assert.deepEqual(page.sets, ["1280x1200"], "not at once: the next session may want the same shape");
  await rest(40);
  assert.deepEqual(page.sets, ["1280x1200", "1280x800"]);
});

test("taking the controls from a watch does not make the page jump back and forth", async () => {
  const page = sizedPage();
  const watch = pageShaper(() => false, QUICK);
  const takeover = pageShaper(() => false, QUICK);
  await watch.reshape(page as never, 1200);
  // The watch closes, and the takeover opens a moment later with the same panel.
  watch.release(page as never);
  await rest(5);
  await takeover.reshape(page as never, 1200);
  await rest(40);
  assert.deepEqual(page.sets, ["1280x1200"], "the takeover found the shape it wanted and kept it");
  // Two sessions on one page: it stays shaped until the last lets go.
  await watch.reshape(page as never, 1200);
  takeover.release(page as never);
  await rest(40);
  assert.deepEqual(page.sets, ["1280x1200"]);
  watch.release(page as never);
  await rest(40);
  assert.deepEqual(page.sets, ["1280x1200", "1280x800"]);
});

// ---------------------------------------------------------------------------
// What a browsing agent is told about screenshots
// ---------------------------------------------------------------------------
// Sharing the page with a person (the Mac app's Browser tab)
// ---------------------------------------------------------------------------

test("a tool tells the agent once that the person used its browser, in the conversation they used it in", async () => {
  const hands = createSharedHands();
  let ran = 0;
  const snapshot = withSharedHands(
    fakeTool("browser_snapshot", () => {
      ran += 1;
    }),
    { hands },
  );
  const inChat = { agent: { threadId: "chat-1" } } as never;
  assert.deepEqual(await snapshot.execute!({} as never, inChat), { success: true });

  hands.person({ type: "mouse", action: "down" }, "chat-1");
  // Another conversation of the same agent's has its own tab: nothing to say there.
  assert.deepEqual(await snapshot.execute!({} as never, { agent: { threadId: "chat-2" } } as never), { success: true });
  const told = (await snapshot.execute!({} as never, inChat)) as { success: boolean; userActivity?: string };
  assert.equal(told.success, true);
  assert.match(told.userActivity ?? "", /clicked or typed in this browser since your last step/);
  assert.deepEqual(await snapshot.execute!({} as never, inChat), { success: true }, "said once");
  assert.equal(ran, 4);
});

test("a tool that clicks keeps the person's pointer out while it runs; one that reads does not", async () => {
  const hands = createSharedHands();
  let during: string | null = null;
  const click = withSharedHands(
    fakeTool("browser_click", () => {
      during = hands.person({ type: "mouse", action: "move" }, "chat-1");
    }),
    { hands },
  );
  await click.execute!({} as never, {} as never);
  assert.equal(during, "drop");

  const read = withSharedHands(
    fakeTool("browser_snapshot", () => {
      during = hands.person({ type: "mouse", action: "move" }, "chat-1");
    }),
    { hands },
  );
  await read.execute!({} as never, {} as never);
  assert.equal(during, "apply");
  assert.equal(hands.person({ type: "mouse", action: "move" }, "chat-1"), "apply", "and theirs again afterwards");
});

test("the card tools keep what the person did for the next step that looks at the page", async () => {
  const hands = createSharedHands();
  hands.person({ type: "text" }, "chat-1");
  const inChat = { agent: { threadId: "chat-1" } } as never;
  const card = withSharedHands(fakeTool("browser_request_takeover", () => undefined), { hands });
  assert.deepEqual(await card.execute!({} as never, inChat), { success: true });
  const snapshot = withSharedHands(fakeTool("browser_snapshot", () => undefined), { hands });
  const told = (await snapshot.execute!({} as never, inChat)) as { userActivity?: string };
  assert.match(told.userActivity ?? "", /This snapshot shows the page as it is now/);
});

// ---------------------------------------------------------------------------

test("no agent computer takes a screenshot of every step: one only when the person asks", () => {
  for (const edition of ["cloud", "local"] as const) {
    const prompt = browserToolsSystemPrompt(edition);
    assert.match(prompt, /Do not take a screenshot of every step/);
    assert.match(prompt, /Call `browser_screenshot` only when the person asks to see the page, or the task you were given asks for one/);
    // A chat app gets a link to the browser itself; where nobody watches, words, not pictures.
    assert.match(prompt, /In a message from a chat app such as Slack or Lark, call `browser_link`/);
    assert.match(prompt, /say in words what you did and what the page shows: they can ask for a screenshot/);
    assert.match(prompt, /When the person asks to see a multi-step interaction as motion/);
    assert.doesNotMatch(prompt, /after every `browser_goto`/);
    assert.doesNotMatch(prompt, /The user cannot see the browser/);
  }
});

test("on the Mac and in the cloud alike the agent is told the person uses its browser too, and how it hears of it", () => {
  for (const edition of ["cloud", "local"] as const) {
    const prompt = browserToolsSystemPrompt(edition);
    assert.ok(prompt.includes(`\n\n${SHARED_BROWSER}`));
    assert.match(prompt, /The person can use your browser too/);
    assert.match(prompt, /nothing is handed over or back/);
    assert.match(prompt, /says so in `userActivity`/);
    assert.match(prompt, /Take a fresh `browser_snapshot` then, before you act/);
  }
});

test("a step only a person can do: the browser comes to the front, and the reply says what to do", () => {
  for (const edition of ["cloud", "local"] as const) {
    const prompt = browserToolsSystemPrompt(edition);
    assert.match(prompt, /brings your browser to the front in the Browser tab beside the chat/);
    assert.match(prompt, /they get a Take control button in the chat instead/);
    assert.match(prompt, /say in your reply, in one short sentence, what they need to do in your browser and to send a message when it is done, and end your turn/);
    assert.doesNotMatch(prompt, /the card asks them/);
  }
});

test("the two differ only in what localhost reaches on the Mac", () => {
  const cloud = browserToolsSystemPrompt("cloud");
  const local = browserToolsSystemPrompt("local");
  assert.equal(local, `${cloud}\n\n${LOCALHOST_ON_THE_MAC}`);
  assert.doesNotMatch(cloud, /ERR_SOCKS_CONNECTION_FAILED/);
  assert.match(cloud, /The capture is shown to the user in chat automatically/);
});
