import assert from "node:assert/strict";
import { test } from "node:test";
import { CodingActivity, codingCliOfCommand, unwrapShell } from "./coding-activity.js";
import { codingActivityRoutes, openCodingActivity } from "./coding-activity-store.js";

const frame = (event: unknown) => ({ type: "stream_event", event });
const assistant = (id: string, content: unknown[]) => ({ type: "assistant", message: { id, content } });
const textDelta = (text: string) => frame({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
const lines = (events: unknown[]) => events.map((event) => JSON.stringify(event)).join("\n") + "\n";
const steps = (activity: CodingActivity) =>
  activity.snapshot.entries.map(({ kind, value, state, more, exitCode }) =>
    [kind, value, state, more, exitCode].filter((part) => part !== undefined).join(" | "));

test("Claude Code: each step says what it is about, and results, reasoning and nested work stay out", () => {
  const activity = new CodingActivity("claude");
  const bash = { type: "tool_use", name: "Bash", id: "tool-1", input: { command: "npm test" } };
  const read = { type: "tool_use", name: "Read", id: "tool-2", input: { file_path: "/work/app/src/slug.ts" } };
  const events = [
    { type: "system", subtype: "init", cwd: "/work/app" },
    frame({ type: "message_start", message: { id: "m1" } }),
    textDelta("Checking "), textDelta("files."),
    frame({ type: "content_block_delta", index: 1, delta: { type: "thinking_delta", thinking: "private reasoning" } }),
    // The step is announced with no arguments yet; they arrive as deltas, then with the finished message.
    frame({ type: "content_block_start", index: 2, content_block: { ...bash, input: {} } }),
    frame({ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "{\"command\":\"npm" } }),
    assistant("m1", [{ type: "text", text: "Checking files." }, bash, read]),
    { ...assistant("nested", [{ type: "text", text: "private subagent" }]), parent_tool_use_id: "tool-1" },
    { type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "tool-1", is_error: true, content: "private result" },
      { type: "tool_result", tool_use_id: "tool-2", content: "private file contents" },
    ] } },
    assistant("m2", [
      { type: "tool_use", name: "Edit", id: "tool-3", input: { file_path: "/work/app/src/slug.ts", old_string: "private old", new_string: "private new" } },
      { type: "tool_use", name: "Edit", id: "tool-3b", input: { file_path: "/work/app/src/slug.ts", old_string: "private old", new_string: "private new" } },
      { type: "tool_use", name: "Grep", id: "tool-4", input: { pattern: "slugify" } },
      { type: "tool_use", name: "WebFetch", id: "tool-5", input: { url: "https://example.com/docs?token=abc123" } },
      { type: "tool_use", name: "Agent", id: "tool-6", input: { description: "Review the fix", prompt: "private prompt" } },
      { type: "tool_use", name: "mcp__github__create_issue", id: "tool-7", input: { body: "private body" } },
      { type: "tool_use", name: "TodoWrite", id: "tool-8", input: { todos: [{ status: "completed" }, { status: "pending" }] } },
    ]),
    { type: "system", subtype: "task_started", task_id: "task-1", tool_use_id: "tool-6", description: "private description" },
    assistant("m3", [{ type: "text", text: "Done." }]),
  ];
  const input = lines(events);
  for (let i = 0; i < input.length; i += 7) activity.push(input.slice(i, i + 7));
  activity.finish(0, false);

  assert.deepEqual(steps(activity), [
    "text | Checking files.",
    "command | npm test | failed",
    "read | src/slug.ts | done",
    "edit | src/slug.ts | done",
    "edit | src/slug.ts | done",
    "search | slugify | done",
    "web | https://example.com/docs?token=%5Bredacted%5D | done",
    "agent | Review the fix | done",
    "tool | github: create_issue | done",
    "todo | 1/2 | done",
    "text | Done.",
  ]);
  // Two edits of one file are one changed file.
  assert.deepEqual(activity.snapshot.counts, { command: 1, read: 1, edit: 1, search: 1, web: 1, agent: 1, tool: 1, todo: 1 });
  assert.equal(activity.snapshot.status, "finished");
  assert.doesNotMatch(JSON.stringify(activity.snapshot), /private/);
});

test("Codex: commands lose their shell wrapper, edits name their files, and a failed turn fails the run", () => {
  // The first eleven lines are a real `codex exec --json` run (codex-cli 0.172.0), ids and all.
  const activity = new CodingActivity();
  activity.push(lines([
    { type: "thread.started", thread_id: "01a231e2-f178-7a63-ae09-b8a964c274a4" },
    { type: "turn.started" },
    { type: "item.completed", item: { id: "item_0", type: "agent_message", text: "I’ll read note.txt, check its byte count, and create out.txt.\n" } },
    { type: "item.started", item: { id: "item_1", type: "command_execution", command: "/bin/zsh -lc 'cat note.txt'", aggregated_output: "", exit_code: null, status: "in_progress" } },
  ]));
  assert.equal(activity.snapshot.cli, "codex");
  assert.deepEqual(steps(activity).at(-1), "command | cat note.txt | running");
  activity.push(lines([
    { type: "item.completed", item: { id: "item_1", type: "command_execution", command: "/bin/zsh -lc 'cat note.txt'", aggregated_output: "private output\n", exit_code: 0, status: "completed" } },
    { type: "item.started", item: { id: "item_2", type: "command_execution", command: "/usr/bin/bash -lc 'npm test -- --grep '\\''slug'\\'''", aggregated_output: "", exit_code: null, status: "in_progress" } },
    { type: "item.completed", item: { id: "item_2", type: "command_execution", command: "/usr/bin/bash -lc 'npm test -- --grep '\\''slug'\\'''", aggregated_output: "private failure\n", exit_code: 1, status: "failed" } },
    { type: "item.completed", item: { id: "item_3", type: "reasoning", text: "private reasoning" } },
    { type: "item.completed", item: { id: "item_4", type: "file_change", status: "completed", changes: [
      { path: "/home/mastra/agents/codex/users/owner/workspace/thread/site/index.html", kind: "add" },
      { path: "/home/mastra/agents/codex/users/owner/workspace/thread/site/app.js", kind: "add" },
    ] } },
    { type: "item.completed", item: { id: "item_5", type: "web_search", query: "playwright headless shell" } },
    { type: "item.completed", item: { id: "item_6", type: "mcp_tool_call", server: "github", tool: "create_issue", arguments: { body: "private body" }, status: "completed" } },
    { type: "item.updated", item: { id: "item_7", type: "todo_list", items: [{ text: "private plan", completed: true }, { text: "private plan", completed: false }, { text: "x", completed: false }] } },
    { type: "item.completed", item: { id: "item_8", type: "agent_message", text: "Read note.txt, confirmed it contains 6 bytes, and created out.txt containing done." } },
    { type: "turn.completed", usage: { input_tokens: 46428, output_tokens: 98 } },
  ]));
  activity.finish(0, false);

  assert.deepEqual(steps(activity), [
    "text | I’ll read note.txt, check its byte count, and create out.txt.",
    "command | cat note.txt | done | 0",
    "command | npm test -- --grep 'slug' | failed | 1",
    "edit | …/thread/site/index.html | done | 1",
    "web | playwright headless shell | done",
    "tool | github: create_issue | done",
    "todo | 1/3",
    "text | Read note.txt, confirmed it contains 6 bytes, and created out.txt containing done.",
  ]);
  assert.equal(activity.snapshot.status, "finished");
  assert.equal(activity.snapshot.counts.edit, 2);
  assert.doesNotMatch(JSON.stringify(activity.snapshot), /private/);
  assert.equal(activity.transcript(), [
    "I’ll read note.txt, check its byte count, and create out.txt.",
    "$ cat note.txt",
    "$ npm test -- --grep 'slug' (exit 1)",
    "Edited …/thread/site/index.html (+1 more)",
    "Web playwright headless shell",
    "Tool github: create_issue",
    "To-do list 1/3",
    "Read note.txt, confirmed it contains 6 bytes, and created out.txt containing done.",
  ].join("\n"));
  assert.equal(activity.lastMessage(), "Read note.txt, confirmed it contains 6 bytes, and created out.txt containing done.");
  assert.ok(activity.transcript({ withLastMessage: false }).endsWith("To-do list 1/3"));

  const failed = new CodingActivity("codex");
  failed.push(lines([
    { type: "item.started", item: { id: "item_0", type: "command_execution", command: "sleep 600", status: "in_progress" } },
    { type: "turn.failed", error: { message: "stream disconnected before completion" } },
  ]));
  failed.finish(0, false);
  assert.equal(failed.snapshot.status, "failed");
  // The command the run died on is not known to have failed: it just is not running any more.
  assert.deepEqual(steps(failed), ["command | sleep 600", "error | stream disconnected before completion"]);
});

test("a command line is masked and bounded, and the shell wrapper comes off only when it is one", () => {
  const activity = new CodingActivity("codex");
  activity.push(lines([
    { type: "item.completed", item: { id: "a", type: "command_execution", command: "bash -lc \"curl -H 'Authorization: Bearer abc.def' https://api.example.com\"", status: "completed", exit_code: 0 } },
    { type: "item.completed", item: { id: "b", type: "command_execution", command: "echo " + "x".repeat(5000), status: "completed", exit_code: 0 } },
  ]));
  // The wrapper is off, the token is gone, and the rest of the line still says what ran.
  assert.match(activity.snapshot.entries[0]!.value, /^curl -H 'Authorization: .*\[redacted\].*https:\/\/api\.example\.com/);
  assert.doesNotMatch(activity.snapshot.entries[0]!.value, /abc\.def|bash -lc/);
  assert.equal(activity.snapshot.entries[1]!.value.length, 1000);
  assert.equal(unwrapShell("/bin/sh -c \"echo \\\"hi\\\" \\$HOME\""), "echo \"hi\" $HOME");
  assert.equal(unwrapShell("git status"), "git status");
  assert.equal(unwrapShell("bash -lc 'a' && echo 'b'"), "bash -lc 'a' && echo 'b'");
});

test("the command line says which CLI writes a structured log", () => {
  assert.equal(codingCliOfCommand("codex exec -m gpt-6.2-sol --skip-git-repo-check --json 'Build it'"), "codex");
  assert.equal(codingCliOfCommand("cd site && /opt/agent-os/cli/bin/codex exec --json 'Build it'"), "codex");
  assert.equal(codingCliOfCommand("codex exec --skip-git-repo-check 'Print --json-like text'"), null);
  assert.equal(codingCliOfCommand("claude -p --output-format stream-json --verbose < ../task.txt"), "claude");
  assert.equal(codingCliOfCommand("claude -p --output-format json < ../task.txt"), null);
  assert.equal(codingCliOfCommand("npm run build"), null);
});

test("recovers after a huge line, keeps the newest steps and the count of all, and respects a CLI error or stop", () => {
  const activity = new CodingActivity("claude");
  activity.push("x".repeat(200_000));
  activity.push("x".repeat(200_000) + "\n");
  for (let n = 0; n < 90; n++) {
    activity.push(JSON.stringify(assistant(String(n), [
      { type: "text", text: "x".repeat(3000) },
      { type: "tool_use", name: "Read", id: "read-" + n, input: { file_path: "a.ts" } },
    ])) + "\n");
  }
  assert.equal(activity.snapshot.entries.length, 80);
  assert.equal(activity.snapshot.earlier, 100);
  assert.equal(activity.snapshot.counts.read, 90);
  assert.equal(activity.snapshot.entries[0]!.id, "50-0");
  assert.equal(activity.snapshot.entries[0]!.value.length, 2000);
  // The newest message stays whole: it is the one that may be the answer.
  assert.equal(activity.snapshot.entries.at(-2)!.value.length, 3000);
  activity.push('{"type":"result","is_error":true}\n');
  activity.finish(0, false);
  assert.equal(activity.snapshot.status, "failed");
  const stopped = new CodingActivity("claude");
  stopped.finish(137, true);
  assert.equal(stopped.snapshot.status, "stopped");
});

test("the newest message is kept whole up to 30,000 characters, and an earlier one is cut once a newer one starts", () => {
  const activity = new CodingActivity("claude");
  const report = "## Worktrees\n\n| # | Name |\n|---|---|\n" + "| 1 | a |\n".repeat(1500);
  // Streamed as deltas, the way Claude Code writes a long answer.
  activity.push(JSON.stringify({ type: "stream_event", event: { type: "message_start", message: { id: "m1" } } }) + "\n");
  for (let at = 0; at < report.length; at += 500) {
    activity.push(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: report.slice(at, at + 500) } } }) + "\n");
  }
  assert.ok(report.length > 2000 && report.length < 30_000);
  assert.equal(activity.lastMessage(), report);
  assert.equal(activity.snapshot.entries.length, 1);

  activity.push(JSON.stringify(assistant("m2", [{ type: "text", text: "y".repeat(40_000) }])) + "\n");
  assert.equal(activity.snapshot.entries[0]!.value.length, 2000);
  assert.ok(activity.snapshot.entries[0]!.value.endsWith("…"));
  assert.equal(activity.lastMessage().length, 30_000);
  assert.ok(activity.lastMessage().endsWith("…"));
  assert.equal(activity.transcript({ withLastMessage: false }), activity.snapshot.entries[0]!.value);
});

test("disconnecting leaves capture running and a reconnect reads the latest snapshot for that session only", async () => {
  const run = openCodingActivity("thread-A", "claude");
  const path = "/thread-A/" + run.id;
  const reader = (await codingActivityRoutes.request(path)).body!.pipeThrough(new TextDecoderStream()).getReader();
  const first = JSON.parse((await reader.read()).value!);
  assert.deepEqual({ ...first, startedAt: 0 }, { cli: "claude", status: "running", startedAt: 0, entries: [], counts: {}, earlier: 0 });
  assert.ok(Math.abs(first.startedAt - Date.now()) < 5_000);
  await reader.cancel();
  run.activity.push(JSON.stringify(assistant("m", [{ type: "text", text: "While you were away" }])) + "\n");
  run.finish(0, false);
  assert.equal((await codingActivityRoutes.request("/thread-B/" + run.id)).status, 404);
  const reopened = JSON.parse(await (await codingActivityRoutes.request(path)).text());
  assert.equal(reopened.status, "finished");
  assert.deepEqual(reopened.entries, [{ id: "m-0", kind: "text", value: "While you were away" }]);
});
