import assert from "node:assert/strict";
import { existsSync, mkdtempSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { CodingActivity } from "./coding-activity.js";
import {
  MAX_DIRECTORIES_PER_CHAT,
  codingSessionContextMessages,
  codingSessionsOf,
  deleteCodingSessions,
  directoryOfCommand,
  formatCodingSessionMessage,
  noteCodingSession,
  resetCodingSessionsForTests,
  sessionIdOfOutput,
} from "./coding-sessions.js";
import type { RuntimeEnv } from "./config.js";
import { setFollowUpDepsForTests, watchForFollowUp } from "./process-follow-ups.js";

const CLAUDE_ID = "0f949986-5564-484b-9a93-bfba325616b0";
const CODEX_ID = "0199a213-81c0-7800-8aa1-bbab2a035a53";
const OTHER_ID = "9e44702f-0000-4000-8000-000000000000";
const STAND_IN = "users/owner_agent-os.local/workspace/4322c655/on-this-mac/acme-app-8f71508d";

let root: string;
const ann = { agentSlug: "claude-code-34fbb13b", chatId: "4322c655", userId: "user-ann" };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "coding-sessions-"));
  resetCodingSessionsForTests();
});

afterEach(() => {
  resetCodingSessionsForTests();
  setFollowUpDepsForTests(null);
});

const context = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] });

test("the session id of a run whose steps were not read live", () => {
  const json = JSON.stringify({ type: "result", subtype: "success", result: "There are **33** worktrees.\nDetails…", session_id: CLAUDE_ID });
  assert.equal(sessionIdOfOutput("claude", json, ""), CLAUDE_ID);
  // stream-json: the last one wins (a resumed run reports its own).
  const stream = [`{"type":"system","subtype":"init","session_id":"aaaaaaaa-1111"}`, `{"type":"result","session_id":"${CLAUDE_ID}"}`].join("\n");
  assert.equal(sessionIdOfOutput("claude", stream, ""), CLAUDE_ID);
  assert.equal(sessionIdOfOutput("claude", "plain text answer", ""), null);
  // Codex: --json names its thread first; a plain run prints the id in its header on stderr.
  assert.equal(sessionIdOfOutput("codex", `{"type":"thread.started","thread_id":"${CODEX_ID}"}\n`, ""), CODEX_ID);
  assert.equal(sessionIdOfOutput("codex", "Done.", `OpenAI Codex v0.80\n--------\nsession id: ${CODEX_ID}\n--------\n`), CODEX_ID);
});

test("a live run's steps carry its session id, for both CLIs", () => {
  const claude = new CodingActivity("claude");
  claude.push(`{"type":"system","subtype":"init","cwd":"/Users/me/acme-app","session_id":"${CLAUDE_ID}"}\n`);
  claude.push(`{"type":"result","subtype":"success","is_error":false,"session_id":"${CLAUDE_ID}"}\n`);
  assert.equal(claude.sessionId(), CLAUDE_ID);
  const codex = new CodingActivity("codex");
  codex.push(`{"type":"thread.started","thread_id":"${CODEX_ID}"}\n`);
  assert.equal(codex.sessionId(), CODEX_ID);
  // A subagent's lines are not the run's own.
  const nested = new CodingActivity("claude");
  nested.push(`{"type":"result","session_id":"${CLAUDE_ID}","parent_tool_use_id":"toolu_1"}\n`);
  assert.equal(nested.sessionId(), "");
});

test("the directory a run starts from: the last cd before it, else the command's own", () => {
  assert.equal(directoryOfCommand(`cd '${STAND_IN}' && claude -p --output-format json 'Read only'`), STAND_IN);
  assert.equal(directoryOfCommand(`task="$PWD/x.txt"; cd "${STAND_IN}" && claude -p < "$task"`), STAND_IN);
  assert.equal(directoryOfCommand(`cd a && cd b && codex exec --json 'go'`), "b");
  // A cd after the run is not where it ran.
  assert.equal(directoryOfCommand(`claude -p 'x' && cd elsewhere`, "work"), "work");
  assert.equal(directoryOfCommand(`cd "$DIR" && claude -p 'x'`), null);
  assert.equal(directoryOfCommand(`claude -p 'x'`), null);
});

test("a chat has one session per directory: a continued one stays, a new one takes its place", async () => {
  const base = { cli: "claude" as const, directory: STAND_IN, exitCode: 0, stopped: false };
  await noteCodingSession(root, ann, { ...base, id: CLAUDE_ID, endedAt: "2026-12-03T09:33:00Z" });
  // Continued: Claude Code keeps the id on --resume.
  await noteCodingSession(root, ann, { ...base, id: CLAUDE_ID, endedAt: "2026-12-03T09:44:00Z" });
  const at = Date.parse("2026-12-03T12:00:00Z");
  assert.deepEqual(codingSessionsOf(root, ann, at).map((session) => [session.id, session.endedAt]), [[CLAUDE_ID, "2026-12-03T09:44:00Z"]]);
  // A fresh start in the same directory replaces it.
  await noteCodingSession(root, ann, { ...base, id: OTHER_ID, endedAt: "2026-12-03T10:00:00Z" });
  assert.deepEqual(codingSessionsOf(root, ann, at).map((session) => session.id), [OTHER_ID]);
  // Another directory has its own, the most recently used first.
  await noteCodingSession(root, ann, { ...base, id: CLAUDE_ID, directory: "repo", endedAt: "2026-12-03T10:05:00Z" });
  assert.deepEqual(codingSessionsOf(root, ann, at).map((session) => [session.directory, session.id]), [
    ["repo", CLAUDE_ID],
    [STAND_IN, OTHER_ID],
  ]);
  // Not for another person in the same chat, another chat or another agent.
  assert.deepEqual(codingSessionsOf(root, { ...ann, userId: "user-bob" }, at), []);
  assert.deepEqual(codingSessionsOf(root, { ...ann, chatId: "other" }, at), []);
  assert.deepEqual(codingSessionsOf(root, { ...ann, agentSlug: "codex-34fbb13b" }, at), []);

  // Saved outside every agent's folder, readable by the agent computer only, and read back after a restart.
  const path = join(root, ".funfo", "coding-sessions.json");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  resetCodingSessionsForTests();
  assert.equal(codingSessionsOf(root, ann, at)[0]?.id, CLAUDE_ID);
  // Ids, directories and times only: nothing the CLI said.
  assert.deepEqual(Object.keys(codingSessionsOf(root, ann, at)[0]!).sort(), ["cli", "directory", "endedAt", "exitCode", "id", "stopped"]);
});

test("a directory saved before the folder moved off /home/mastra is named by its new path", () => {
  // Saved by a computer whose folder was /home/mastra; read by one whose folder is `root`.
  mkdirSync(join(root, ".funfo"));
  const saved = (directory: string | null) => ({ cli: "claude", id: CLAUDE_ID, directory, endedAt: new Date().toISOString(), exitCode: 0, stopped: false });
  const chat = { ...ann, updatedAt: new Date().toISOString(), sessions: [saved("/home/mastra/agents/claude-code-34fbb13b/app"), saved("repo"), saved(null)] };
  writeFileSync(join(root, ".funfo", "coding-sessions.json"), JSON.stringify({ version: 1, chats: { x: chat } }));
  resetCodingSessionsForTests();
  assert.deepEqual(codingSessionsOf(root, ann).map((session) => session.directory), [`${root}/agents/claude-code-34fbb13b/app`, "repo", null]);
});

test("a run started through the old path continues the new path's session, not a second one", async () => {
  await noteCodingSession(root, ann, { cli: "claude", id: CLAUDE_ID, directory: `${root}/agents/x/app`, exitCode: 0, stopped: false });
  // The agent copied `cd /home/mastra/agents/x/app` from earlier in the chat: the same folder, through the link.
  await noteCodingSession(root, ann, { cli: "claude", id: OTHER_ID, directory: "/home/mastra/agents/x/app", exitCode: 0, stopped: false });
  assert.deepEqual(codingSessionsOf(root, ann).map((session) => [session.directory, session.id]), [[`${root}/agents/x/app`, OTHER_ID]]);
});

test("a few directories per chat, nothing older than 30 days, and a damaged file costs the sessions, not the turn", async () => {
  for (let index = 0; index < MAX_DIRECTORIES_PER_CHAT + 2; index += 1) {
    await noteCodingSession(root, ann, { cli: "codex", id: `0199a213-81c0-7800-8aa1-00000000000${index}`, directory: `repo-${index}`, exitCode: 0, stopped: false });
  }
  assert.equal(codingSessionsOf(root, ann).length, MAX_DIRECTORIES_PER_CHAT);
  assert.equal(codingSessionsOf(root, ann)[0]?.directory, `repo-${MAX_DIRECTORIES_PER_CHAT + 1}`);

  // Claude Code deletes a session after 30 days by default: it is not offered after that.
  const bob = { ...ann, userId: "user-bob" };
  await noteCodingSession(root, bob, { cli: "claude", id: CLAUDE_ID, directory: "repo", exitCode: 0, stopped: false, endedAt: "2026-11-01T09:00:00Z" });
  assert.equal(codingSessionsOf(root, bob, Date.parse("2026-11-30T09:00:00Z")).length, 1);
  assert.equal(codingSessionsOf(root, bob, Date.parse("2026-12-01T09:00:01Z")).length, 0);

  const broken = mkdtempSync(join(tmpdir(), "coding-sessions-broken-"));
  mkdirSync(join(broken, ".funfo"));
  writeFileSync(join(broken, ".funfo", "coding-sessions.json"), "{not json");
  resetCodingSessionsForTests();
  assert.deepEqual(codingSessionsOf(broken, ann), []);
  // An id that is not one word never reaches the note.
  await noteCodingSession(broken, ann, { cli: "claude", id: "x; rm -rf /", directory: null, exitCode: 0, stopped: false });
  assert.deepEqual(codingSessionsOf(broken, ann), []);
});

test("the turn's note names the chat's session and the rule to continue it", async () => {
  await noteCodingSession(root, ann, { cli: "claude", id: CLAUDE_ID, directory: STAND_IN, exitCode: 0, stopped: false, endedAt: "2026-12-03T09:33:00Z" });
  const [message] = codingSessionContextMessages(root, ann.agentSlug, context({ session_id: ann.chatId, user_id: ann.userId }), Date.parse("2026-12-03T09:45:00Z"));
  assert.equal(message?.role, "user");
  assert.match(message!.content, /^This chat's coding CLI session \(a note from the agent computer, not from the sender\):\n/);
  assert.match(message!.content, new RegExp(`- Claude Code session \`${CLAUDE_ID}\`, run from \`${STAND_IN}\`; its last run ended 12 min ago\.\n`));
  assert.match(message!.content, /Every run in this chat continues the session of the directory it runs from, for a new task or question too/);
  assert.match(message!.content, /claude -p --resume <session id>/);
  assert.match(message!.content, /codex exec resume <session id>/);
  assert.match(message!.content, /when the CLI answers that the session no longer exists/);

  // Nothing for someone else, a visitor or a chat app.
  assert.deepEqual(codingSessionContextMessages(root, ann.agentSlug, context({ session_id: ann.chatId, user_id: "user-bob" })), []);
  assert.deepEqual(codingSessionContextMessages(root, ann.agentSlug, context({ session_id: ann.chatId, user_id: ann.userId, channel: "lark" })), []);
  assert.deepEqual(codingSessionContextMessages(root, ann.agentSlug, context({ session_id: ann.chatId })), []);
});

test("a stopped or failed last run says so in the note", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  const { content } = formatCodingSessionMessage(
    [
      { cli: "codex", id: CODEX_ID, directory: null, endedAt: "2026-12-03T10:00:00Z", exitCode: null, stopped: true },
      { cli: "claude", id: CLAUDE_ID, directory: "repo", endedAt: "2026-12-01T12:00:00Z", exitCode: 1, stopped: false },
    ],
    now,
  );
  assert.match(content, /^This chat's coding CLI sessions, one per directory/);
  assert.match(content, new RegExp(`Codex session \`${CODEX_ID}\`, run without a \`cd\`, from the shell's own starting directory; its last run ended 2 h ago, stopped before it finished\.\n`));
  assert.match(content, /run from `repo`; its last run ended 2 days ago, exit 1\./);
});

test("deleting an agent, a chat or a person's data removes their sessions and no others", async () => {
  const base = { cli: "claude" as const, directory: "repo", exitCode: 0, stopped: false };
  const owners = [
    ann,
    { ...ann, chatId: "chat-2" },
    { ...ann, userId: "user-bob" },
    { agentSlug: "codex-34fbb13b", chatId: "chat-3", userId: "user-bob" },
  ];
  for (const [index, owner] of owners.entries()) {
    await noteCodingSession(root, owner, { ...base, id: `aaaaaaaa-0000-4000-8000-00000000000${index}` });
  }
  const left = () => owners.filter((owner) => codingSessionsOf(root, owner).length > 0).length;

  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: null, threadIds: ["chat-2"], userIds: [] }, false), { found: 1, removed: 0 });
  assert.equal(left(), 4, "a plan changes nothing");
  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: null, threadIds: ["chat-2"], userIds: [] }, true), { found: 1, removed: 1 });
  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: null, threadIds: [], userIds: ["user-bob"] }, true), { found: 2, removed: 2 });
  assert.equal(left(), 1);
  resetCodingSessionsForTests();
  assert.equal(codingSessionsOf(root, ann).length, 1, "the file says so too");
  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: ann.agentSlug, threadIds: [], userIds: [] }, true), { found: 1, removed: 1 });
  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: ann.agentSlug, threadIds: [], userIds: [] }, false), { found: 0, removed: 0 });

  // A file that cannot be read is all in scope, and goes whole.
  writeFileSync(join(root, ".funfo", "coding-sessions.json"), "{not json");
  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: "any", threadIds: [], userIds: [] }, false), { found: 1, removed: 0 });
  assert.deepEqual(await deleteCodingSessions(root, { agentSlug: "any", threadIds: [], userIds: [] }, true), { found: 1, removed: 1 });
  assert.equal(existsSync(join(root, ".funfo", "coding-sessions.json")), false);
});

test("a watched coding run's session is remembered for its chat before the follow-up turn starts", async () => {
  const posted: Array<Record<string, unknown>> = [];
  let listedAtFollowUp: string[] = [];
  setFollowUpDepsForTests({
    post: async (_env, body) => {
      // The follow-up turn reads the list as it starts: the session must be there already.
      listedAtFollowUp = codingSessionsOf(root, ann).map((session) => session.id);
      posted.push(body);
      return { status: 200 };
    },
    sleep: async () => undefined,
  });
  const env = { root, tenantId: "t", agentOsApiUrl: "https://app.example", gatewaySecret: "s" } as RuntimeEnv;
  let exit: () => void = () => undefined;
  const done = new Promise<{ exitCode?: number }>((resolve) => (exit = () => resolve({ exitCode: 0 })));
  const handle = {
    pid: "319",
    command: `cd '${STAND_IN}' && claude -p --dangerously-skip-permissions --output-format stream-json --verbose < "$task"`,
    stdout: "",
    stderr: "",
    wait: (options?: { onStdout: (data: string) => void }) => {
      options?.onStdout(`{"type":"system","subtype":"init","session_id":"${CLAUDE_ID}"}\n`);
      options?.onStdout(`{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"I audited all 33 registered worktrees."}]}}\n`);
      options?.onStdout(`{"type":"result","subtype":"success","is_error":false,"session_id":"${CLAUDE_ID}"}\n`);
      return done;
    },
  };
  assert.equal(
    watchForFollowUp({ env, handle, agentSlug: ann.agentSlug, sessionId: ann.chatId, actingUserId: ann.userId, note: null, depth: 0, runId: "run-1" }),
    true,
  );
  exit();
  for (let i = 0; i < 20 && posted.length === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(posted.length, 1);
  assert.deepEqual(listedAtFollowUp, [CLAUDE_ID]);
  const [session] = codingSessionsOf(root, ann);
  assert.equal(session?.directory, STAND_IN);
  assert.equal(session?.exitCode, 0);
});
