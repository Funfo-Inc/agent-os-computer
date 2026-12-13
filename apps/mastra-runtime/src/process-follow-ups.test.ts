import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import type { RuntimeEnv } from "./config.js";
import {
  MAX_WATCH_MS,
  followUpWatchCount,
  followUpActivity,
  followUpActivityId,
  forgetProcessKill,
  isWatchedForFollowUp,
  noteProcessKilledOnPurpose,
  pendingFollowUpSessionIds,
  setFollowUpDepsForTests,
  watchForFollowUp,
  type FollowUpWatch,
} from "./process-follow-ups.js";

import { getCodingActivity } from "./coding-activity-store.js";

const env = { tenantId: "tenant-1", agentOsApiUrl: "https://app.example", gatewaySecret: "s" } as RuntimeEnv;

let posted: Array<Record<string, unknown>>;
let statuses: number[];
let slept: number[];

function process_(pid: string, output: { stdout?: string; stderr?: string; killedByAbort?: boolean } = {}) {
  let exit: (code: number | undefined) => void = () => undefined;
  const done = new Promise<{ exitCode?: number }>((resolve) => {
    exit = (code) => resolve({ exitCode: code });
  });
  const handle = {
    pid,
    command: "claude -p 'fix it' > run.log 2>&1",
    wait: () => done,
    killedByAbort: output.killedByAbort ?? false,
    stdout: output.stdout ?? "",
    stderr: output.stderr ?? "",
  };
  return { handle, exit };
}

function watch(handle: FollowUpWatch["handle"], extra: Partial<FollowUpWatch> = {}): FollowUpWatch {
  return {
    env,
    handle,
    agentSlug: "cody",
    sessionId: "session-1",
    actingUserId: "user-1",
    note: "report the test results",
    depth: 0,
    runId: "run-1",
    ...extra,
  };
}

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

beforeEach(() => {
  posted = [];
  statuses = [];
  slept = [];
  setFollowUpDepsForTests({
    post: async (_env, body) => {
      posted.push(body);
      return { status: statuses.shift() ?? 200 };
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
  });
});

afterEach(() => setFollowUpDepsForTests(null));

test("one follow-up when the watched process exits, with its exit code and the end of its output", async () => {
  const { handle, exit } = process_("4242", { stdout: `${"x".repeat(5_000)}END`, stderr: "warn" });
  assert.equal(watchForFollowUp(watch(handle)), true);
  assert.equal(isWatchedForFollowUp("4242"), true);
  assert.equal(followUpWatchCount(), 1);
  assert.equal(posted.length, 0);

  exit(1);
  await settle();
  assert.equal(posted.length, 1);
  const body = posted[0] as {
    tenantId: string;
    agentSlug: string;
    sessionId: string;
    actingUserId: string;
    followUpKey: string;
    depth: number;
    note: string;
    process: { pid: string; exitCode: number; stdoutTail: string; stderrTail: string; truncated: boolean; command: string };
  };
  assert.equal(body.tenantId, "tenant-1");
  assert.equal(body.agentSlug, "cody");
  assert.equal(body.sessionId, "session-1");
  assert.equal(body.actingUserId, "user-1");
  assert.equal(body.note, "report the test results");
  assert.equal(body.depth, 0);
  assert.match(body.followUpKey, /^run-1:4242:\d+$/);
  assert.equal(body.process.pid, "4242");
  assert.equal(body.process.exitCode, 1);
  assert.equal(body.process.stdoutTail.length, 4_000);
  assert.ok(body.process.stdoutTail.endsWith("END"));
  assert.equal(body.process.stderrTail, "warn");
  assert.equal(body.process.truncated, true);
  assert.equal(isWatchedForFollowUp("4242"), false);
  assert.equal(followUpWatchCount(), 0);
});

test("a thread waits for its own processes through delivery, including overlapping watches", async () => {
  let delivered!: (result: { status: number }) => void;
  setFollowUpDepsForTests({ post: () => new Promise((resolve) => { delivered = resolve; }) });
  const first = process_("11");
  const second = process_("12", { killedByAbort: true });
  watchForFollowUp(watch(first.handle));
  watchForFollowUp(watch(second.handle));
  assert.deepEqual(pendingFollowUpSessionIds(), ["session-1"]);

  first.exit(0);
  await settle();
  assert.equal(isWatchedForFollowUp("11"), false);
  second.exit(undefined);
  await settle();
  assert.deepEqual(pendingFollowUpSessionIds(), ["session-1"]);

  // A reused PID is a new watch and can belong to a different conversation.
  const reused = process_("11", { killedByAbort: true });
  watchForFollowUp(watch(reused.handle, { sessionId: "another-session" }));
  assert.deepEqual(pendingFollowUpSessionIds(), ["session-1", "another-session"]);
  delivered({ status: 200 });
  await settle();
  assert.deepEqual(pendingFollowUpSessionIds(), ["another-session"]);
  reused.exit(undefined);
  await settle();
  assert.deepEqual(pendingFollowUpSessionIds(), []);
});

test("a process is watched once", () => {
  const { handle } = process_("7");
  assert.equal(watchForFollowUp(watch(handle)), true);
  assert.equal(watchForFollowUp(watch(handle)), false);
  assert.equal(followUpWatchCount(), 1);
});

test("no follow-up for a process the agent killed or the Stop button ended", async () => {
  const killed = process_("11");
  watchForFollowUp(watch(killed.handle));
  noteProcessKilledOnPurpose("11");
  killed.exit(undefined);

  const stopped = process_("12", { killedByAbort: true });
  watchForFollowUp(watch(stopped.handle));
  stopped.exit(undefined);

  await settle();
  assert.equal(posted.length, 0);
  assert.equal(followUpWatchCount(), 0);
});

test("a kill that did not happen still gets its follow-up", async () => {
  const { handle, exit } = process_("13");
  watchForFollowUp(watch(handle));
  noteProcessKilledOnPurpose("13");
  forgetProcessKill("13");
  exit(0);
  await settle();
  assert.equal(posted.length, 1);
});

test("killing a process nobody watches leaves nothing behind", async () => {
  noteProcessKilledOnPurpose("99");
  const { handle, exit } = process_("99");
  watchForFollowUp(watch(handle));
  exit(0);
  await settle();
  assert.equal(posted.length, 1);
});

test("a busy or failing web app is retried, a refusal is not", async () => {
  statuses = [429, 503, 200];
  const retried = process_("21");
  watchForFollowUp(watch(retried.handle));
  retried.exit(0);
  await settle();
  assert.equal(posted.length, 3);
  assert.deepEqual(slept, [2_000, 10_000]);

  posted = [];
  slept = [];
  statuses = [404];
  const refused = process_("22");
  watchForFollowUp(watch(refused.handle));
  refused.exit(0);
  await settle();
  assert.equal(posted.length, 1);
  assert.deepEqual(slept, []);
});

test("it gives up after the last retry", async () => {
  statuses = [500, 500, 500, 500, 500];
  const { handle, exit } = process_("31");
  watchForFollowUp(watch(handle));
  exit(0);
  await settle();
  assert.equal(posted.length, 4);
  assert.deepEqual(slept, [2_000, 10_000, 30_000]);
});

test("an old watch stops keeping the agent computer awake", () => {
  const { handle } = process_("41");
  watchForFollowUp(watch(handle));
  assert.equal(followUpWatchCount(Date.now() + MAX_WATCH_MS - 1_000), 1);
  assert.equal(followUpWatchCount(Date.now() + MAX_WATCH_MS + 1_000), 0);
});

test("a Codex run started with --json is shown live with no flag, and the note carries its steps, not the log", async () => {
  const started = JSON.stringify({ type: "item.started", item: { id: "item_1", type: "command_execution", command: "/usr/bin/bash -lc 'npm test'", status: "in_progress" } });
  const done = JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: "/usr/bin/bash -lc 'npm test'", aggregated_output: "private output", exit_code: 0, status: "completed" } });
  const answer = JSON.stringify({ type: "item.completed", item: { id: "item_2", type: "agent_message", text: "All tests pass." } });
  const { handle, exit } = process_("856", { stdout: started + "\n" });
  let onStdout: ((chunk: string) => void) | undefined;
  const observed = { ...handle, command: "codex exec --skip-git-repo-check --json 'Run the tests'", wait: (opts?: { onStdout: (chunk: string) => void }) => {
    onStdout = opts?.onStdout;
    return handle.wait();
  } };
  watchForFollowUp(watch(observed));
  const live = followUpActivity("856", "session-1")!;
  assert.equal(live.cli, "codex");
  const activity = getCodingActivity("session-1", live.id)!;
  assert.deepEqual(activity.snapshot.entries.map((entry) => [entry.value, entry.state]), [["npm test", "running"]]);
  onStdout!(done + "\n" + answer + "\n");
  exit(0);
  await settle();
  const process = posted[0]!.process as { stdoutTail: string; lastMessage?: string; claudeActivity?: unknown; activity: unknown };
  assert.deepEqual(process.activity, { id: live.id, status: "finished", cli: "codex", counts: { command: 1 } });
  assert.equal(process.claudeActivity, undefined);
  assert.equal(process.stdoutTail, "$ npm test");
  assert.equal(process.lastMessage, "All tests pass.");
});

test("a watched Claude run replays early stdout, streams until exit and sends one filtered completion", async () => {
  const first = JSON.stringify({ type: "assistant", message: { id: "m1", content: [{ type: "text", text: "Reading" }] } });
  const final = JSON.stringify({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "Done" }] } });
  const { handle, exit } = process_("855", { stdout: first + "\nprivate log\n", stderr: "private stderr" });
  let onStdout: ((chunk: string) => void) | undefined;
  const observed = { ...handle, wait: (opts?: { onStdout: (chunk: string) => void }) => {
    onStdout = opts?.onStdout;
    return handle.wait();
  } };
  watchForFollowUp(watch(observed, { claudeActivity: true }));
  const id = followUpActivityId("855", "session-1")!;
  assert.equal(followUpActivityId("855", "another-session"), undefined);
  const activity = getCodingActivity("session-1", id)!;
  assert.equal(activity.snapshot.entries[0]?.value, "Reading");
  onStdout!(final + "\n");
  assert.equal(activity.snapshot.entries.at(-1)?.value, "Done");
  assert.equal(posted.length, 0);
  exit(0);
  await settle();
  assert.equal(getCodingActivity("session-1", id)?.snapshot.status, "finished");
  assert.equal(posted.length, 1);
  const process = posted[0]!.process as { stdoutTail: string; lastMessage?: string; stderrTail: string; claudeActivity: unknown; activity: unknown };
  assert.deepEqual(process.claudeActivity, { id, status: "finished" });
  assert.deepEqual(process.activity, { id, status: "finished", cli: "claude", counts: {} });
  assert.equal(process.stdoutTail, "Reading");
  assert.equal(process.lastMessage, "Done");
  assert.equal(process.stderrTail, "");
});

test("a coding run's long answer reaches the agent whole, beside the end of the steps before it", async () => {
  const table = "| # | Worktree | Category |\n|---|---|---|\n" +
    Array.from({ length: 200 }, (_, n) => `| ${n + 1} | worktree-${n + 1} | Keep |`).join("\n");
  const steps = Array.from({ length: 300 }, (_, n) =>
    JSON.stringify({ type: "assistant", message: { id: "s" + n, content: [{ type: "tool_use", id: "t" + n, name: "Bash", input: { command: `git -C ../worktrees/wt-${n} status --short --branch --untracked-files=all` } }] } }));
  const answer = JSON.stringify({ type: "assistant", message: { id: "final", content: [{ type: "text", text: table }] } }) + "\n" +
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: table, session_id: "0f949986-5564-484b-9a93-bfba325616b0",
      permission_denials: [{ tool_name: "Bash", tool_use_id: "x", tool_input: {} }, { tool_name: "Bash", tool_use_id: "y", tool_input: {} }] });
  const { handle, exit } = process_("857");
  let onStdout: ((chunk: string) => void) | undefined;
  const observed = { ...handle, wait: (opts?: { onStdout: (chunk: string) => void }) => {
    onStdout = opts?.onStdout;
    return handle.wait();
  } };
  watchForFollowUp(watch(observed, { claudeActivity: true }));
  onStdout!(steps.join("\n") + "\n" + answer + "\n");
  exit(0);
  await settle();
  const process = posted[0]!.process as { stdoutTail: string; lastMessage?: string; truncated: boolean };
  assert.ok(table.length > 4_000);
  assert.equal(process.lastMessage, table);
  assert.equal(process.stdoutTail.length, 4_000);
  // Claude Code's result line ends the steps: the agent needs no `get_process_output` for it.
  assert.ok(process.stdoutTail.endsWith("$ git -C ../worktrees/wt-299 status --short --branch --untracked-files=all\n" +
    "Result: session_id 0f949986-5564-484b-9a93-bfba325616b0, is_error false, permission_denials 2 (Bash)"));
  assert.ok(!process.stdoutTail.includes("| # |"));
  assert.equal(process.truncated, true);
});
