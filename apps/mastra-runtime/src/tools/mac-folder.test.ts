// `mac_folder_open` (docs/mac-coding-folder.md): who it asks the app for, and
// what it leaves for the `claude` / `codex` fronts to find.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

import {
  isWorktreeName,
  MAC_FOLDER_MARKER,
  MAC_SERVER_START,
  macFolderContextMessages,
  macFolderOfMessages,
  macFolderOpenTool,
  readyMessage,
  standInName,
} from "./mac-folder.js";

const root = mkdtempSync(join(tmpdir(), "agent-os-mac-folder-tool-"));
const realFetch = globalThis.fetch;
const kept = { ...process.env };
after(() => {
  rmSync(root, { recursive: true, force: true });
  globalThis.fetch = realFetch;
  process.env = kept;
});

const TENANT = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const THREAD = "33333333-3333-4333-8333-333333333333";
const FOLDER = "/Users/me/My Projects/site";

type Asked = { url: string; authorization: string | null; body: Record<string, unknown> };
let asked: Asked[] = [];
function app(answer: unknown, status = 200) {
  globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    asked.push({
      url: String(url),
      authorization: new Headers(init?.headers).get("authorization"),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(answer), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

beforeEach(() => {
  asked = [];
  Object.assign(process.env, {
    TENANT_ID: TENANT,
    FUNFO_GATEWAY_SECRET: "gateway-secret",
    MASTRA_ROOT: root,
    APP_URL: "http://127.0.0.1:3110/",
    AGENT_OS_EDITION: "local",
  });
  app({ ok: true, grant: "v1.pass.signature", expiresAt: 1_800_000_000_000 });
});

function open(values: Record<string, unknown>, folder = FOLDER) {
  const context = { requestContext: new Map(Object.entries(values)) };
  return macFolderOpenTool.execute!({ folder }, context as never) as Promise<{
    status: string; message: string; directory?: string; folder?: string;
  }>;
}
const chat = { agent_slug: "claude-code-cody", user_id: USER, user_email: "wei@example.com", session_id: THREAD };

test("the owner's chat gets a directory to run the coding CLI from, holding the pass", async () => {
  const result = await open(chat);
  assert.equal(result.status, "ready");
  assert.equal(result.folder, FOLDER);
  // In this chat's own folder, named after the project.
  assert.equal(
    result.directory,
    join(root, "agents/claude-code-cody/users/wei_example.com/workspace", THREAD, "on-this-mac", standInName(FOLDER)),
  );
  // Who the turn acts for goes to the app, which decides.
  assert.deepEqual(asked, [{
    url: "http://127.0.0.1:3110/api/runtime/mac-folder/grant",
    authorization: "Bearer gateway-secret",
    body: { tenantId: TENANT, agentSlug: "claude-code-cody", userId: USER, folder: FOLDER, threadId: THREAD },
  }]);
  const marker = join(result.directory!, MAC_FOLDER_MARKER);
  assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), {
    folder: FOLDER,
    grant: "v1.pass.signature",
    url: "http://127.0.0.1:3110/api/runtime/mac-folder/run",
    expiresAt: 1_800_000_000_000,
  });
  assert.equal(statSync(marker).mode & 0o777, 0o600);
  // What the agent is told: where to run, how to continue, and what not to do.
  assert.match(result.message, new RegExp(`from ${result.directory!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(result.message, /--resume <session id>/);
  assert.match(result.message, /Do not clone the repository into this agent computer/);
  assert.doesNotMatch(result.message, /make a worktree/);
  assert.match(result.message, /a git worktree of this folder counts as the folder/);
});

test("the app's refusal is repeated to the agent, and nothing is left behind", async () => {
  app({ ok: false, code: "not_approved", message: "The person has not chosen /Users/me/other for this agent on this Mac." });
  const result = await open(chat, "/Users/me/other");
  assert.deepEqual(result, {
    status: "refused",
    message: "The person has not chosen /Users/me/other for this agent on this Mac.",
  });
  assert.equal(
    existsSync(join(root, "agents/claude-code-cody/users/wei_example.com/workspace", THREAD, "on-this-mac", standInName("/Users/me/other"))),
    false,
  );
  app({ error: "unauthorized" }, 401);
  assert.equal((await open(chat)).status, "unavailable");
});

test("a turn that acts for nobody at this Mac never reaches the app", async () => {
  const lark = { platform: "lark", userId: "ou_1", channelId: "oc_1", isDM: true };
  for (const turn of [
    { agent_slug: "claude-code-cody", session_id: THREAD },
    { agent_slug: "claude-code-cody", channel: lark },
    { ...chat, channel: lark },
    { ...chat, visitor_turn: true },
  ]) {
    const result = await open(turn);
    assert.equal(result.status, "unavailable");
    assert.match(result.message, /only be worked in when the Mac's owner asks/);
  }
  assert.deepEqual(asked, []);
});

test("in the cloud there is no Mac: the tool says so and asks nothing", async () => {
  delete process.env.AGENT_OS_EDITION;
  const result = await open(chat);
  assert.equal(result.status, "unavailable");
  assert.match(result.message, /only available in the Agent OS app on a Mac/);
  assert.deepEqual(asked, []);
});

test("a stand-in's name is the project's, safe as a directory, and one per folder", () => {
  assert.match(standInName("/Users/me/Dev/site"), /^site-[0-9a-f]{8}$/);
  assert.match(standInName("/Users/me/My Projects/日本語 site (v2)"), /^site-v2--[0-9a-f]{8}$/);
  assert.match(standInName("/Users/me/.config"), /^config-[0-9a-f]{8}$/);
  assert.match(standInName("/Users/me/日本語"), /^folder-[0-9a-f]{8}$/);
  // The same name in two places is two folders.
  assert.notEqual(standInName("/Users/me/a/site"), standInName("/Users/me/b/site"));
  assert.equal(standInName("/Users/me/a/site"), standInName("/Users/me/a/site"));
});

function openWorktree(worktree: unknown, values: Record<string, unknown> = chat) {
  const context = { requestContext: new Map(Object.entries(values)) };
  return macFolderOpenTool.execute!({ folder: FOLDER, worktree } as never, context as never) as Promise<{
    status: string; message: string; directory?: string; folder?: string; worktree?: string;
  }>;
}

test("a worktree of the folder gets its own directory, and its name goes to the app with the folder", async () => {
  app({ ok: true, grant: "v1.pass.signature", expiresAt: 1_800_000_000_000, worktree: "site-feature" });
  const result = await openWorktree("site-feature");
  assert.equal(result.status, "ready");
  assert.equal(result.worktree, "site-feature");
  const directory = join(root, "agents/claude-code-cody/users/wei_example.com/workspace", THREAD, "on-this-mac", standInName(FOLDER, "site-feature"));
  assert.equal(result.directory, directory);
  assert.notEqual(standInName(FOLDER, "site-feature"), standInName(FOLDER), "its own sessions, apart from the folder's");
  assert.deepEqual(asked.map((call) => call.body), [
    { tenantId: TENANT, agentSlug: "claude-code-cody", userId: USER, folder: FOLDER, threadId: THREAD, worktree: "site-feature" },
  ]);
  assert.deepEqual(JSON.parse(readFileSync(join(directory, MAC_FOLDER_MARKER), "utf8")), {
    folder: FOLDER,
    grant: "v1.pass.signature",
    url: "http://127.0.0.1:3110/api/runtime/mac-folder/run",
    expiresAt: 1_800_000_000_000,
    worktree: "site-feature",
  });
  assert.match(result.message, /runs on the person's Mac, in the git worktree site-feature of \/Users\/me\/My Projects\/site/);
  assert.match(result.message, /Every run from this directory starts in the worktree site-feature, not in the folder/);
  assert.match(readFileSync(join(directory, "ABOUT-THIS-DIRECTORY.txt"), "utf8"), /a git worktree, site-feature, of a folder/);
});

test("an app that does not say the pass names the worktree gets no worktree directory", async () => {
  // The default answer here is an app from before worktrees: a pass for the folder.
  const result = await openWorktree("site-old-app");
  assert.equal(result.status, "refused");
  assert.match(result.message, /cannot open a worktree of the folder\. Nothing was opened/);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]?.body.worktree, "site-old-app");
  assert.equal(
    existsSync(join(root, "agents/claude-code-cody/users/wei_example.com/workspace", THREAD, "on-this-mac", standInName(FOLDER, "site-old-app"))),
    false,
  );
  // Nor one that names another worktree.
  app({ ok: true, grant: "v1.pass.signature", expiresAt: 1, worktree: "site-other" });
  assert.equal((await openWorktree("site-old-app")).status, "refused");
});

test("a worktree that is not a name never reaches the app", async () => {
  for (const worktree of ["../site", "/Users/me/site-feature", "a/b", "..", ".hidden", "-x", "日本語"]) {
    const result = await openWorktree(worktree);
    assert.equal(result.status, "refused", worktree);
    assert.match(result.message, /only the name of the worktree's folder/);
  }
  // Too long: the tool's own input check refuses it before it runs.
  assert.notEqual((await openWorktree("a".repeat(101))).status, "ready");
  assert.ok(!isWorktreeName("a".repeat(101)));
  assert.ok(isWorktreeName("acme-app-mac-size-copy"));
  assert.deepEqual(asked, []);
});

test("the app's refusal of a worktree is repeated, and no directory is made for it", async () => {
  app({ ok: false, code: "worktree_not_found", message: "No git worktree named site-gone belongs to this folder on this Mac." });
  const result = await openWorktree("site-gone");
  assert.deepEqual(result, { status: "refused", message: "No git worktree named site-gone belongs to this folder on this Mac." });
  assert.equal(
    existsSync(join(root, "agents/claude-code-cody/users/wei_example.com/workspace", THREAD, "on-this-mac", standInName(FOLDER, "site-gone"))),
    false,
  );
});

test("a folder's directory says how to start runs in a worktree, and its name is what it always was", async () => {
  const result = await open(chat);
  assert.match(result.message, /call `mac_folder_open` again with this folder and `worktree` set to that worktree folder's name only \(not a path\)/);
  assert.match(result.message, /Until then every run starts in the folder itself/);
  // The same name as before 0.361.0, so the folder's sessions carry on.
  assert.equal(standInName(FOLDER), `site-${createHash("sha256").update(FOLDER).digest("hex").slice(0, 8)}`);
  assert.equal(standInName(FOLDER, undefined), standInName(FOLDER));
  assert.notEqual(standInName(FOLDER, "site-a"), standInName(FOLDER, "site-b"));
  assert.notEqual(standInName("/Users/me/a/site", "site-a"), standInName("/Users/me/b/site", "site-a"));
  assert.match(standInName(FOLDER, "acme-app-mac-size-copy"), /^acme-app-mac-size-copy-[0-9a-f]{8}$/);
});

test("the folder's note says where its server runs, how the run starts one that outlasts it, and how the page is checked", async () => {
  const messages = [(await open(chat)).message as string, readyMessage("/tmp/stand-in", FOLDER, "site-a")];
  for (const message of messages) {
    // On the Mac, never in this agent computer, and started by the run in a session of its own.
    assert.match(message, /has to run on the Mac, where the files are/);
    assert.ok(message.includes(`\`${MAC_SERVER_START}\``), "the start line is given whole, as code");
    assert.match(message, /Started with a plain `&` or `nohup`, it ends with the command under Codex/);
    // The job macOS starts again is ruled out, by name.
    assert.match(message, /Never have a server started with `launchctl`/);
    // The two checks are kept apart, and nothing is installed for either.
    assert.match(message, /A request for the HTML says that the page answers and what is in it/);
    assert.match(message, /a screenshot from the Playwright \(or other headless browser\) already installed there, which the run opens and looks at/);
    assert.match(message, /Nothing is installed or downloaded for it/);
    assert.match(message, /request approval to run those commands outside the sandbox, the ordinary way/);
    // A refused approval ends that step: no other way around it, and the person is told.
    assert.match(message, /When an approval is refused, the run does not try another way to start the server or check the page/);
    assert.match(message, /you tell the person the server or the check is not available/);
    // Nothing that only the newest Mac app does: a Mac can run this agent computer with an older app.
    assert.doesNotMatch(message, /on this chat|Stop says/);
    // The agent still looks itself, in its own browser, and the server is still stopped by hand.
    assert.match(message, /Look at the page there yourself once the run is done, whatever the run checked/);
    assert.match(message, /in the Browser tab's list of running servers/);
    assert.match(message, /have the coding CLI stop the server on that port/);
  }
});

test("the start line survives a task passed between double quotes, and starts a session of its own", () => {
  // Codex Ada passes a task as `codex exec … "<task>"`: nothing here is rewritten by that shell.
  assert.doesNotMatch(MAC_SERVER_START, /[$"\\`!]/);
  const task = `Start it with: ${MAC_SERVER_START.replace("<command>", "pnpm dev --port 5173").replace("<log file>", "dev.log")}`;
  assert.equal(execFileSync("/bin/sh", ["-c", `printf %s "${task}"`], { encoding: "utf8" }), task);
  assert.match(MAC_SERVER_START, /^\/usr\/bin\/perl -MPOSIX -e 'fork and exit; setsid; exec @ARGV or die' <command> /);
  // Output to a file and no input: a server holding the command's pipes would keep the command from ending.
  assert.match(MAC_SERVER_START, / > <log file> 2>&1 < \/dev\/null$/);
  assert.doesNotMatch(MAC_SERVER_START, /launchctl|nohup|&$/);
});

// The web app's block, as `appendCodingRepository` writes it at the end of a message.
const block = (folder: string) =>
  `<mac-folder>\n${folder}\nThe sender chose this folder on their Mac for this message.\n</mac-folder>`;

test("the folder a run's newest message names, in any shape the message comes in", () => {
  assert.equal(macFolderOfMessages(`Fix the header\n\n${block(FOLDER)}`), FOLDER);
  assert.equal(macFolderOfMessages([{ role: "user", content: `Fix it\n\n${block(FOLDER)}` }]), FOLDER);
  assert.equal(
    macFolderOfMessages([{ role: "user", content: [{ type: "text", text: `Fix it\n\n${block(FOLDER)}` }] }]),
    FOLDER,
  );
  assert.equal(macFolderOfMessages([{ role: "user", parts: [{ type: "text", text: block(FOLDER) }] }]), FOLDER);
  // Only the newest message a person sent counts.
  assert.equal(
    macFolderOfMessages([
      { role: "user", content: block("/Users/me/old") },
      { role: "assistant", content: "done" },
      { role: "user", content: "and now this" },
    ]),
    null,
  );
  assert.equal(macFolderOfMessages([{ role: "user", content: "no folder" }]), null);
  assert.equal(macFolderOfMessages([{ role: "user", content: block("relative/path") }]), null);
  assert.equal(macFolderOfMessages([{ role: "user", content: block("/Users/me/site/") }]), null);
  assert.equal(macFolderOfMessages(undefined), null);
});

test("as the turn starts, the folder is opened and the turn told where to run the coding CLI from", async () => {
  const messages = [{ role: "user", content: `Fix the header\n\n${block(FOLDER)}` }];
  const notes = await macFolderContextMessages("claude-code-cody", new Map(Object.entries(chat)), messages);
  assert.equal(notes.length, 1);
  const directory = join(root, "agents/claude-code-cody/users/wei_example.com/workspace", THREAD, "on-this-mac", standInName(FOLDER));
  assert.equal(notes[0]!.role, "user");
  assert.match(notes[0]!.content, /^Folder on the Mac for this message: \/Users\/me\/My Projects\/site\. The agent computer opened it/);
  assert.match(notes[0]!.content, /do not call `mac_folder_open` for it, unless a command from the directory below says its pass ran out/);
  assert.ok(notes[0]!.content.includes(`from ${directory}`));
  assert.ok(existsSync(join(directory, MAC_FOLDER_MARKER)), "the pass is in place before the agent's first command");
  // The chat goes along, so a server the run starts is shown on this chat.
  assert.deepEqual(asked.map((call) => call.body), [
    { tenantId: TENANT, agentSlug: "claude-code-cody", userId: USER, folder: FOLDER, threadId: THREAD },
  ]);
});

test("a folder that does not open at the start adds nothing: the agent's own call says why", async () => {
  const messages = [{ role: "user", content: block("/Users/me/other") }];
  app({ ok: false, code: "not_approved", message: "Not chosen." });
  assert.deepEqual(await macFolderContextMessages("claude-code-cody", new Map(Object.entries(chat)), messages), []);
  globalThis.fetch = (async () => {
    throw new Error("connect ECONNREFUSED");
  }) as typeof fetch;
  assert.deepEqual(await macFolderContextMessages("claude-code-cody", new Map(Object.entries(chat)), messages), []);
  // Another person's turn, or a chat app, never asks the app.
  asked = [];
  app({ ok: true, grant: "v1.pass.signature", expiresAt: 1 });
  const lark = { platform: "lark", userId: "ou_1", channelId: "oc_1", isDM: true };
  assert.deepEqual(
    await macFolderContextMessages("claude-code-cody", new Map(Object.entries({ ...chat, channel: lark })), messages),
    [],
  );
  assert.deepEqual(asked, []);
});

test("in the cloud, and for a message with no folder, nothing is asked", async () => {
  assert.deepEqual(
    await macFolderContextMessages("claude-code-cody", new Map(Object.entries(chat)), [{ role: "user", content: "hi" }]),
    [],
  );
  delete process.env.AGENT_OS_EDITION;
  assert.deepEqual(
    await macFolderContextMessages("claude-code-cody", new Map(Object.entries(chat)), [{ role: "user", content: block(FOLDER) }]),
    [],
  );
  assert.deepEqual(asked, []);
});
