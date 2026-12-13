import assert from "node:assert/strict";
import { test } from "node:test";

import { claudeCompletionFromMessage, claudeCompletionHeader, codingRunOutcome } from "./claude-activity-completion";
import {
  activityViewOf,
  countsForSummary,
  hasStepDetail,
  liveStep,
  rowsOf,
  stepLabel,
  summaryOf,
  type CodingStep,
} from "./coding-activity-view";
import { processFollowUpPrompt } from "./process-follow-up-prompt";

// English: the key with its values filled in.
const t = (key: string, vars: Record<string, string | number> = {}) =>
  key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
const step = (id: string, kind: CodingStep["kind"], value: string, extra: Partial<CodingStep> = {}): CodingStep => ({ id, kind, value, ...extra });

test("text stays text, steps between it group, and an error never hides in a group", () => {
  const entries = [
    step("t1", "text", "Looking at the page."),
    step("c1", "command", "ls", { state: "done" }),
    step("r1", "read", "a.ts", { state: "done" }),
    step("x1", "error", "stream error; retrying"),
    step("e1", "edit", "a.ts", { state: "done" }),
    step("t2", "text", "  "),
    step("c2", "command", "npm test", { state: "running" }),
  ];
  const rows = rowsOf(entries, true);
  assert.deepEqual(rows.map((row) => (row.type === "text" ? row.text : row.steps.map((s) => s.id).join("+") + (row.live ? " live" : ""))), [
    "Looking at the page.",
    "c1+r1",
    "x1",
    // Blank text is not a row, so the steps on either side of it are one group, and the run is on it.
    "e1+c2 live",
  ]);
  assert.equal(rowsOf(entries, false).at(-1)?.type === "steps" && rowsOf(entries, false).at(-1)!.type, "steps");
  assert.equal(rowsOf(entries, false).some((row) => row.type === "steps" && row.live), false);
  // The step a working run is on: the one still running, even when a later one finished first.
  assert.equal(liveStep([step("a", "command", "sleep 5", { state: "running" }), step("b", "read", "x", { state: "done" })])?.id, "a");
  assert.equal(liveStep([step("a", "read", "x", { state: "done" }), step("b", "read", "y", { state: "done" })])?.id, "b");
});

test("a group reads as what happened: the two that matter most, then the rest as a number", () => {
  const steps = [
    step("r1", "read", "a.ts"), step("r2", "read", "b.ts"), step("r3", "read", "c.ts"),
    step("c1", "command", "npm test"), step("c2", "command", "npm run build"),
    step("e1", "edit", "a.ts", { more: 2 }), step("e2", "edit", "a.ts"),
    step("s1", "search", "slugify"), step("w1", "web", "aria-pressed"),
  ];
  // Files, not edits: one change touched three, and a.ts changed twice is one file.
  assert.equal(summaryOf(countsForSummary(steps), t), "Ran 2 commands · Changed 3 files · 5 more steps");
  assert.equal(summaryOf(countsForSummary(steps), t, 4), "Ran 2 commands · Changed 3 files · Read 3 files · Searched once · 1 more step");
  assert.equal(summaryOf({ read: 1 }, t), "Read 1 file");
  assert.equal(summaryOf({}, t), "");
});

test("a step is one line in the tense of its state, and says only its kind until it knows more", () => {
  const label = (kind: CodingStep["kind"], value: string, extra: Partial<CodingStep> = {}) => stepLabel(step("s", kind, value, extra), t);
  assert.equal(label("command", "npm test", { state: "running" }), "Running npm test");
  assert.equal(label("command", "npm test", { state: "done" }), "npm test");
  assert.equal(label("command", "cat <<'EOF' > a.txt\nhello\nEOF", { state: "done" }), "cat <<'EOF' > a.txt …");
  assert.equal(label("command", "", { state: "running" }), "Running a command");
  assert.equal(label("read", "src/slug.ts", { state: "running" }), "Reading src/slug.ts");
  assert.equal(label("read", "src/slug.ts", { state: "done" }), "Read src/slug.ts");
  assert.equal(label("edit", "index.html", { state: "done", more: 2 }), "Edited index.html and 2 more");
  assert.equal(label("edit", "", { state: "running" }), "Editing files");
  assert.equal(label("search", "slugify(", { state: "done" }), "Searched for slugify(");
  assert.equal(label("web", "https://example.com/docs", { state: "running" }), "Reading https://example.com/docs");
  assert.equal(label("web", "aria-pressed pattern", { state: "done" }), "Searched the web for aria-pressed pattern");
  assert.equal(label("agent", "Review the fix"), "Subagent: Review the fix");
  assert.equal(label("tool", "github: create_issue", { state: "done" }), "Used github: create_issue");
  assert.equal(label("todo", "3/4"), "To-do list: 3/4 done");
  assert.equal(label("error", "stream error"), "stream error");
  // Only a command with more to show than its line opens.
  assert.equal(hasStepDetail(step("s", "command", "npm test", { state: "done" })), false);
  assert.equal(hasStepDetail(step("s", "command", "npm test", { state: "failed", exitCode: 1 })), true);
  assert.equal(hasStepDetail(step("s", "command", "a\nb")), true);
  assert.equal(hasStepDetail(step("s", "read", "x".repeat(200))), false);
});

test("a snapshot from an agent computer older than 0.341.0 still draws: labels become kinds", () => {
  const view = activityViewOf({ status: "running", entries: [
    { id: "a", kind: "action", value: "Reading files" },
    { id: "b", kind: "text", value: "The file has one line." },
    { id: "c", kind: "action", value: "Running a command" },
    { id: "d", kind: "action", value: "Something newer" },
    { id: "e", kind: "mystery", value: "dropped" },
  ] })!;
  assert.equal(view.cli, null);
  assert.equal(view.startedAt, null);
  assert.deepEqual(view.entries.map((entry) => [entry.kind, entry.value]), [["read", ""], ["text", "The file has one line."], ["command", ""], ["tool", ""]]);
  assert.deepEqual(view.counts, { read: 1, command: 1, tool: 1 });
  assert.equal(stepLabel(view.entries[0]!, t), "Reading files");
  assert.equal(activityViewOf({ status: "nonsense", entries: [] }), null);
  assert.equal(activityViewOf("not a snapshot"), null);

  const current = activityViewOf({
    cli: "codex", status: "finished", startedAt: 1_000, endedAt: 451_000, earlier: 3, counts: { command: 5, edit: 2 },
    entries: [{ id: "c", kind: "command", value: "npm test", state: "failed", exitCode: 1 }],
  })!;
  assert.deepEqual([current.cli, current.startedAt, current.endedAt, current.earlier], ["codex", 1_000, 451_000, 3]);
  assert.deepEqual(current.entries, [{ id: "c", kind: "command", value: "npm test", state: "failed", exitCode: 1 }]);
  assert.deepEqual(current.counts, { command: 5, edit: 2 });
});

test("how a run ended travels in the finished message's first line, for either CLI", () => {
  const id = "d2d19525-fdd9-4326-8314-8c2bb7fd3950";
  // The agent computer's report is copied field by field; anything else it sent is dropped.
  const outcome = codingRunOutcome({ id, status: "finished", cli: "codex", counts: { command: 5, edit: 2, nonsense: 9, read: -1, web: 1.5 }, extra: "x" })!;
  assert.deepEqual(outcome, { id, status: "finished", cli: "codex", counts: { command: 5, edit: 2 } });
  assert.equal(codingRunOutcome({ id, status: "running" }), null);
  assert.equal(codingRunOutcome({ id: "../other/chat", status: "finished" }), null);
  assert.equal(claudeCompletionHeader(outcome, 450_000), `Codex activity: {"id":"${id}","status":"finished","durationMs":450000,"counts":{"command":5,"edit":2}}`);
  // Stored messages from before Codex runs were shown keep reading as Claude Code.
  assert.equal(claudeCompletionHeader({ id, status: "failed" }, null), `Claude Code activity: {"id":"${id}","status":"failed","durationMs":null}`);

  const message = (cli: "claude" | "codex") => processFollowUpPrompt({
    locale: "en", note: null, process: {
      pid: "868", exitCode: 0, startedAt: "2026-12-01T13:35:07Z", endedAt: "2026-12-01T13:42:37Z",
      command: "codex exec --json 'Build it'", stdoutTail: "$ npm test\nDone.", stderrTail: "", truncated: true,
      claudeActivity: { ...outcome, cli },
    },
  });
  const codex = claudeCompletionFromMessage(message("codex"))!;
  assert.deepEqual([codex.cli, codex.status, codex.durationMs, codex.counts], ["codex", "finished", 450_000, { command: 5, edit: 2 }]);
  assert.match(codex.details, /\$ npm test\nDone\./);
  assert.equal(claudeCompletionFromMessage(message("claude"))?.cli, "claude");
});
