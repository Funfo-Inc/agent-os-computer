// A Claude Code or Codex run in a chat with a person always goes to the
// background (coding-run-background.ts): which commands, which turns, what
// the command answers, and when the follow-up turn comes.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { Agent } from "@mastra/core/agent";
import { Workspace } from "@mastra/core/workspace";
import { MockLanguageModelV3 } from "ai/test";

import {
  codingRunOfCommand,
  codingRunTurn,
  drivesCodingCli,
  liveStepsLine,
  runInCodingRunTurn,
  setInTurnWaitMsForTests,
  startCodingRunInBackground,
  type CodingRunTurn,
} from "./coding-run-background.js";
import { StartFolderError } from "./command-start-folder.js";
import type { RuntimeEnv } from "./config.js";
import { FOLLOW_UP_DEPTH_KEY, isWatchedForFollowUp, setFollowUpDepsForTests } from "./process-follow-ups.js";
import { createLimitedSandbox } from "./sandbox-exec-limit.js";
import { CLAUDE_CODE_PULL_TOKEN_TOOL_ID } from "./tools/claude-code-cli.js";
import { CODEX_PULL_TOKEN_TOOL_ID } from "./tools/codex-cli.js";

const env = { tenantId: "tenant-1", agentOsApiUrl: "https://app.example", gatewaySecret: "s" } as RuntimeEnv;
const chat = { agent_slug: "cody", session_id: "session-1", user_id: "user-1", runtime_background_run_id: "run-1" };
const context = (values: Record<string, unknown>) => new Map(Object.entries(values));
const turn: CodingRunTurn = { env, agentSlug: "cody", sessionId: "session-1", actingUserId: "user-1", depth: 0, runId: "run-1", codingCli: null };

let posted: Array<Record<string, unknown>>;
beforeEach(() => {
  posted = [];
  setFollowUpDepsForTests({
    post: async (_env, body) => {
      posted.push(body);
      return { status: 200 };
    },
    sleep: async () => undefined,
  });
});
afterEach(() => {
  setFollowUpDepsForTests(null);
  setInTurnWaitMsForTests(null);
});

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

test("a run of either CLI is a coding run; their other commands are not", () => {
  for (const command of [
    "claude -p --dangerously-skip-permissions --output-format json < ../task.md",
    "cd users/u/workspace/t/site && claude -p --resume abc --output-format stream-json --verbose < ../task.md",
    "claude --resume abc --print 'next'",
    "/opt/agent-os/bin/claude -p \"one line\"",
    "FOO=1 claude -p hi",
  ]) assert.equal(codingRunOfCommand(command), "claude", command);
  for (const command of [
    "codex exec --json --full-auto - < ../task.md",
    "cd site && codex exec resume 0199-abc --json 'go on'",
    "codex -m gpt-5.5 exec \"fix it\"",
  ]) assert.equal(codingRunOfCommand(command), "codex", command);
  for (const command of [
    "claude --version",
    "claude auth status",
    "claude mcp list",
    "claude-code -p hi",
    "codex login status",
    "codex --version",
    "ls -la && cat package.json",
    "npm test -- -p",
  ]) assert.equal(codingRunOfCommand(command), null, command);
});

test("only a chat with a person in the app, by an agent that drives a coding CLI, gets the rule", () => {
  assert.deepEqual(codingRunTurn(env, "cody", true, context(chat)), { ...turn });
  assert.equal(codingRunTurn(env, "cody", false, context(chat)), null, "not a coding agent");
  assert.equal(codingRunTurn({ ...env, agentOsApiUrl: undefined } as unknown as RuntimeEnv, "cody", true, context(chat)), null);
  assert.equal(codingRunTurn(env, "cody", true, context({ ...chat, channel: { platform: "lark" } })), null, "a chat app");
  assert.equal(codingRunTurn(env, "cody", true, context({ ...chat, visitor_turn: true })), null, "a visitor");
  assert.equal(codingRunTurn(env, "cody", true, context({ ...chat, turn: { id: "t" } })), null, "a group");
  assert.equal(codingRunTurn(env, "cody", true, context({ ...chat, trigger_kind: "schedule" })), null, "a task's run");
  assert.equal(codingRunTurn(env, "cody", true, context({ ...chat, eval_run_id: "e" })), null, "an evaluation");
  assert.equal(codingRunTurn(env, "cody", true, context({ ...chat, [FOLLOW_UP_DEPTH_KEY]: 3 })), null, "three deep");
  assert.deepEqual(
    codingRunTurn(env, "cody", true, context({ ...chat, trigger_kind: "process_follow_up", [FOLLOW_UP_DEPTH_KEY]: 2 })),
    { ...turn, depth: 2 },
    "a follow-up turn is still a chat",
  );
  assert.equal(codingRunTurn(env, "cody", true, context({ agent_slug: "cody", user_id: "user-1" })), null, "no conversation");
  assert.deepEqual(
    codingRunTurn(env, "cody", true, context({ ...chat, coding_cli: "claude-code", coding_cli_auth: "api-key", coding_cli_effort: "nope" })),
    { ...turn, codingCli: { coding_cli: "claude-code", coding_cli_auth: "api-key" } },
    "the message's coding CLI choice, checked, for its follow-up turn",
  );
});

test("the coding agents are the ones holding a coding CLI's sign-in tool", () => {
  assert.equal(drivesCodingCli([CLAUDE_CODE_PULL_TOKEN_TOOL_ID, "github_pull_token"]), true);
  assert.equal(drivesCodingCli([CODEX_PULL_TOKEN_TOOL_ID]), true);
  assert.equal(drivesCodingCli(["github_pull_token", "browser_goto"]), false);
  assert.equal(drivesCodingCli(null), false);
});

function fakeProcess(pid: string, command: string) {
  let exit: (code: number | undefined) => void = () => undefined;
  const done = new Promise<{ exitCode?: number }>((resolve) => {
    exit = (code) => resolve({ exitCode: code });
  });
  const stdout: string[] = [];
  const listeners: Array<(chunk: string) => void> = [];
  const handle = {
    pid,
    command,
    killedByAbort: false,
    get stdout() {
      return stdout.join("");
    },
    stderr: "",
    wait: (options?: { onStdout: (data: string) => void }) => {
      if (options?.onStdout) listeners.push(options.onStdout);
      return done;
    },
  };
  const write = (chunk: string) => {
    stdout.push(chunk);
    for (const listener of listeners) listener(chunk);
  };
  const spawned: Array<{ command: string; options: Record<string, unknown> }> = [];
  const released: string[] = [];
  const processes = {
    spawn: async (line: string, options: Record<string, unknown>) => {
      spawned.push({ command: line, options });
      return handle;
    },
    release: (id: string) => {
      released.push(id);
    },
  };
  return { handle, exit, write, processes, spawned, released };
}

const STREAM_COMMAND = "claude -p --output-format stream-json --verbose < ../task.md";
const init = `${JSON.stringify({ type: "system", subtype: "init", session_id: "s-1" })}\n`;
const answer = `${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Done." }] } })}\n`;
const resultLine = `${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.", session_id: "s-1" })}\n`;

test("a run that ends within the wait answers in its own turn, and no follow-up comes", async () => {
  setInTurnWaitMsForTests(5_000);
  const run = fakeProcess("101", STREAM_COMMAND);
  const signal = new AbortController().signal;
  const pending = startCodingRunInBackground({
    turn,
    cli: "claude",
    command: STREAM_COMMAND,
    processes: run.processes,
    options: { cwd: "/work/site", abortSignal: signal },
  });
  await settle();
  assert.deepEqual(run.spawned, [
    { command: STREAM_COMMAND, options: { cwd: "/work/site", env: undefined, abortSignal: signal, stdinMode: "ignore" } },
  ]);
  assert.equal(isWatchedForFollowUp("101"), true, "watched from the start");
  run.write(init + answer + resultLine);
  run.exit(0);
  const result = await pending;
  assert.ok(result);
  assert.equal(result.success, true);
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /"subtype":"init"/, "the raw output, as a foreground run gives it");
  assert.match(result.stdout, /"type":"result"/);
  assert.match(result.stdout, /\[live steps: claude [0-9a-f-]{36}\]\n$/);
  assert.deepEqual(run.released, ["101"], "nobody will read it later");
  await settle();
  assert.equal(posted.length, 0, "no follow-up turn");
});

test("a run still going at the end of the wait goes on in the background, and its follow-up comes when it exits", async () => {
  setInTurnWaitMsForTests(20);
  const run = fakeProcess("202", STREAM_COMMAND);
  const codingCli = { coding_cli: "claude-code", coding_cli_auth: "api-key" };
  const pending = startCodingRunInBackground({ turn: { ...turn, codingCli }, cli: "claude", command: STREAM_COMMAND, processes: run.processes });
  run.write(init);
  const result = await pending;
  assert.ok(result);
  assert.equal(result.success, true);
  assert.match(result.stdout, /^Claude Code is still running after 0 seconds, so it goes on in the background \(PID 202\)/);
  assert.match(result.stdout, /End your turn now/);
  assert.match(result.stdout, /do not call `background_follow_up` for it/);
  const live = /\[live steps: claude ([0-9a-f-]{36})\]$/.exec(result.stdout);
  assert.ok(live, "the web app can find the run's steps");
  assert.equal(posted.length, 0);

  run.write(answer + resultLine);
  run.exit(0);
  await settle();
  assert.equal(posted.length, 1, "one follow-up turn");
  const body = posted[0]!;
  assert.equal(body.sessionId, "session-1");
  assert.equal(body.actingUserId, "user-1");
  assert.equal(body.depth, 0);
  assert.deepEqual(body.codingCli, codingCli, "the follow-up turn carries the message's choice on");
  const process = body.process as { exitCode: number; activity?: { id: string } };
  assert.equal(process.exitCode, 0);
  assert.equal(process.activity?.id, live[1], "the same steps the chat showed");
  assert.deepEqual(run.released, [], "its output stays for get_process_output");
});

test("a run that cannot start in the background runs in the foreground as typed", async () => {
  const result = await startCodingRunInBackground({
    turn,
    cli: "codex",
    command: "codex exec --json 'x'",
    processes: {
      spawn: async () => {
        throw new Error("Background process limit reached (8/8 running on this agent computer).");
      },
    },
  });
  assert.equal(result, null);
});

test("a run whose working folder cannot be used is refused, not tried again in the foreground", async (t) => {
  // The folder can go between the first look at it and the start in the
  // background; the start's own look then refuses it (sandbox-exec-limit.ts).
  const warn = t.mock.method(console, "warn");
  const refusal = new StartFolderError("/w/site-copy", "The command did not start: its working folder /w/site-copy does not exist.");
  await assert.rejects(
    () =>
      startCodingRunInBackground({
        turn,
        cli: "codex",
        command: "codex exec --json 'x'",
        processes: {
          spawn: async () => {
            throw refusal;
          },
        },
      }),
    (error: unknown) => error === refusal,
  );
  assert.equal(warn.mock.callCount(), 0, "no 'running in the foreground'");
});

test("the line naming the live steps", () => {
  assert.equal(liveStepsLine("codex", "6f1c"), "[live steps: codex 6f1c]");
});

// The whole path, with a real Agent and the real sandbox: a scripted model
// types the command, and a stand-in `claude` on the PATH prints like Claude
// Code. What the model reads back is the command tool's result.
const bin = mkdtempSync(join(tmpdir(), "coding-run-bin-"));
const work = mkdtempSync(join(tmpdir(), "coding-run-work-"));
after(() => {
  rmSync(bin, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});
writeFileSync(
  join(bin, "claude"),
  `#!/bin/sh\nprintf '%s\\n' '${init.trim()}'\nsleep "\${CLAUDE_STAND_IN_SLEEP:-0}"\nprintf '%s\\n' '${answer.trim()}' '${resultLine.trim()}'\n`,
);
chmodSync(join(bin, "claude"), 0o755);

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

async function agentTurn(command: string, sleepSeconds: number, chatTurn: CodingRunTurn | null, cwd?: string) {
  const sandbox = createLimitedSandbox({
    workingDirectory: work,
    env: { PATH: `${bin}:/usr/bin:/bin`, CLAUDE_STAND_IN_SLEEP: String(sleepSeconds) },
  });
  const workspace = new Workspace({ id: "w", name: "w", sandbox });
  let call = 0;
  const model = new MockLanguageModelV3({
    doStream: async () => {
      call += 1;
      const parts =
        call === 1
          ? [
              { type: "stream-start", warnings: [] },
              {
                type: "tool-call",
                toolCallId: "c1",
                toolName: "mastra_workspace_execute_command",
                input: JSON.stringify({ command, timeout: 115, background: false, ...(cwd ? { cwd } : {}) }),
              },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
            ]
          : [
              { type: "stream-start", warnings: [] },
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "ok" },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
            ];
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      } as never;
    },
  });
  const agent = new Agent({ id: "cody", name: "cody", instructions: "x", model, workspace });
  let toolResult = "";
  await runInCodingRunTurn(chatTurn, async () => {
    const output = await agent.stream("go", {});
    for await (const chunk of output.fullStream) {
      const part = chunk as { type: string; payload?: { result?: unknown } };
      if (part.type === "tool-result") toolResult = String(part.payload?.result ?? "");
    }
  });
  return toolResult;
}

test("in a real turn, a short run's output comes back in the turn", async () => {
  setInTurnWaitMsForTests(10_000);
  const result = await agentTurn("claude -p --output-format stream-json --verbose 'what is here?'", 0, turn);
  assert.match(result, /"type":"result"/);
  assert.match(result, /\[live steps: claude [0-9a-f-]{36}\]/);
  await settle();
  assert.equal(posted.length, 0);
});

test("in a real turn, a long run goes on in the background and wakes the agent when it ends", async () => {
  setInTurnWaitMsForTests(300);
  const result = await agentTurn("claude -p --output-format stream-json --verbose 'build it'", 2, turn);
  assert.match(result, /^Claude Code is still running after 0 seconds, so it goes on in the background \(PID \d+\)/);
  assert.equal(posted.length, 0, "not yet");
  const deadline = Date.now() + 10_000;
  while (posted.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(posted.length, 1, "woken once it ended");
  const process = posted[0]!.process as { exitCode: number; command: string };
  assert.equal(process.exitCode, 0);
  assert.match(process.command, /claude -p/);
});

test("in a real turn, a run whose working folder does not exist does not start, and the model hears why", async (t) => {
  // 2026-12-08 on a Mac: the folder was made by the same command it was the
  // working folder of, so the run could not start, and was tried again in
  // the foreground, where it failed the same way.
  const warn = t.mock.method(console, "warn");
  setInTurnWaitMsForTests(10_000);
  const result = await agentTurn(
    "mkdir -p site-copy && claude -p --output-format stream-json --verbose 'clone the site'",
    0,
    turn,
    "site-copy",
  );
  assert.match(result, /The command did not start: its working folder \S*site-copy does not exist\. Nothing ran\./);
  assert.match(result, /Exit code: -1/);
  assert.doesNotMatch(result, /"type":"result"/, "the run never started");
  assert.equal(existsSync(join(work, "site-copy")), false, "nothing made the folder");
  const retried = warn.mock.calls.filter((call) => String(call.arguments[0]).includes("could not start in the background"));
  assert.equal(retried.length, 0, "not tried again in the foreground");
  await settle();
  assert.equal(posted.length, 0, "no follow-up for a run that never started");
});

test("outside such a turn the same command runs in the foreground, as typed", async () => {
  setInTurnWaitMsForTests(10);
  const result = await agentTurn("claude -p --output-format stream-json --verbose 'build it'", 1, null);
  assert.match(result, /"type":"result"/, "waited for to the end");
  assert.doesNotMatch(result, /live steps/);
  await settle();
  assert.equal(posted.length, 0);
});
