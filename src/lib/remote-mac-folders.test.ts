import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  addRemoteMacFolder,
  lookInMacFolder,
  readAgents,
  refreshRemoteMacFolders,
  removeRemoteMacFolder,
  remoteMacFoldersPossible,
  resetRemoteMacFolders,
  useRemoteMacFolders,
} from "./remote-mac-folders";

type Answer = { status?: number; body: unknown };
let answers: Answer[];
let sent: unknown[];
const saved = { fetch: globalThis.fetch, frontDoor: process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR };

beforeEach(() => {
  resetRemoteMacFolders();
  answers = [];
  sent = [];
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "1";
  (globalThis as { window?: unknown }).window = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const next = answers.shift() ?? { body: { ok: false, code: "unreachable" } };
    return Response.json(next.body, { status: next.status ?? 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = saved.fetch;
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = saved.frontDoor;
  delete (globalThis as { window?: unknown }).window;
});

test("only the Mac app's page, outside its window, asks at all", async () => {
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "";
  assert.equal(remoteMacFoldersPossible(), false);
  await refreshRemoteMacFolders();
  assert.deepEqual(sent, []);
  process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "1";
  assert.equal(remoteMacFoldersPossible(), true);
});

test("folders a message cannot carry are left out", () => {
  assert.deepEqual(readAgents({ a: ["/Users/me/x", "rel", "/Users/me/<y>", 3], b: [], c: "no" }), { a: ["/Users/me/x"] });
  assert.deepEqual(readAgents(null), {});
  assert.deepEqual(readAgents(["/x"]), {});
});

test("the list is asked for once, and a browser with no pass has none", async () => {
  answers.push({ body: { ok: false, code: "no_pass" } });
  await Promise.all([refreshRemoteMacFolders(), refreshRemoteMacFolders()]);
  assert.deepEqual(sent, [{ action: "list" }]);
  assert.equal(typeof useRemoteMacFolders, "function");
});

test("adding and removing keep the page's list as the Mac app says it", async () => {
  answers.push({ body: { ok: true, agents: { codex: ["/Users/me/a"] } } });
  await refreshRemoteMacFolders();
  answers.push({ body: { ok: true, agents: { codex: ["/Users/me/b", "/Users/me/a"] }, chosen: { agent: "codex", folder: "/Users/me/b" } } });
  assert.deepEqual(await addRemoteMacFolder("codex", "/Users/me/link-to-b"), { ok: true, folder: "/Users/me/b" });
  answers.push({ body: { ok: false, code: "too_wide" } });
  assert.deepEqual(await addRemoteMacFolder("codex", "/Users/me"), { ok: false, code: "too_wide" });
  answers.push({ status: 403, body: { error: "forbidden" } });
  assert.deepEqual(await addRemoteMacFolder("codex", "/Users/me/c"), { ok: false, code: "unreachable" });
  answers.push({ body: { ok: true, agents: {} } });
  assert.equal(await removeRemoteMacFolder("codex", "/Users/me/b"), true);
  assert.deepEqual(sent.slice(1), [
    { action: "add", agent: "codex", folder: "/Users/me/link-to-b" },
    { action: "add", agent: "codex", folder: "/Users/me" },
    { action: "add", agent: "codex", folder: "/Users/me/c" },
    { action: "remove", agent: "codex", folder: "/Users/me/b" },
  ]);
});

test("a look says the folders in one folder, or why not", async () => {
  answers.push({
    body: {
      ok: true, path: "/Users/me/Dev", parent: "/Users/me", home: "/Users/me", canChoose: true, truncated: false,
      entries: [{ name: "app", path: "/Users/me/Dev/app", repository: true }, { name: 3 }],
    },
  });
  assert.deepEqual(await lookInMacFolder("~/Dev"), {
    ok: true, path: "/Users/me/Dev", parent: "/Users/me", home: "/Users/me", canChoose: true, truncated: false,
    entries: [{ name: "app", path: "/Users/me/Dev/app", repository: true }],
  });
  answers.push({ body: { ok: false, code: "asking_on_mac" } });
  assert.deepEqual(await lookInMacFolder("~/Documents"), { ok: false, code: "asking_on_mac" });
  assert.deepEqual(sent, [{ action: "browse", path: "~/Dev", hidden: false }, { action: "browse", path: "~/Documents", hidden: false }]);
});
