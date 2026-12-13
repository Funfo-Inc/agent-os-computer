import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@copilotkit/react-core/v2";

import { processFollowUpPrompt } from "@/lib/chat/process-follow-up-prompt";
import { browsingTurnId, groupThreadActivity, placeCodingCards, takeoverRequestId } from "./thread-activity";
import { AGENT_OS_STOPPED_RUN_MARKER, AGENT_OS_QUEUED_RUN_MARKER, composeAssistantErrorBody, composeReasoningBody } from "./message-transforms";

const prose = (id: string, content = id): Message => ({ id, role: "assistant", content });
const user = (id: string): Message => ({ id, role: "user", content: id });
function tool(id: string, name = "execute_command"): Message {
  return { id, role: "assistant", toolCalls: [{ id, type: "function", function: { name, arguments: "{}" } }] };
}
const result = (id: string): Message => ({ id: `${id}:result`, role: "tool", toolCallId: id, content: "done" });
const question = (): Message => ({ id: "question", role: "assistant", toolCalls: [{ id: "question", type: "function", function: { name: "ask_user", arguments: JSON.stringify({ question: "Which years?", options: [{ label: "All years" }, { label: "2026" }] }) } }] });
const questionResult = (): Message => ({ id: "question:result", role: "tool", toolCallId: "question", content: JSON.stringify({ question_id: "pending-question" }) });

test("saved visuals stay visible after a completed turn folds its work", () => {
  const [turn] = groupThreadActivity([user("u"), tool("write"), result("write"), tool("map", "present_visual"), result("map"), prose("answer")], false);
  assert.ok(turn.activityIds.has("write"));
  assert.ok(!turn.activityIds.has("map"));
});

test("folds all interim prose and tools while preserving the final answer and message order", () => {
  const messages = [user("u"), prose("intro"), tool("a"), result("a"), prose("progress"), tool("b"), result("b"), prose("answer")];
  const [turn] = groupThreadActivity(messages, false);
  assert.deepEqual([...turn.activityIds], ["intro", "a", "progress", "b"]);
  assert.deepEqual([...turn.messageIds], messages.map((message) => message.id));
  assert.equal(turn.toolCount, 2);
  assert.equal(turn.isRunning, false);
});

test("only the latest turn is live; earlier replies remain independently folded", () => {
  const turns = groupThreadActivity([user("u1"), tool("a"), prose("answer1"), user("u2"), tool("b"), prose("answer2")], true);
  assert.deepEqual(turns.map((turn) => [turn.id, turn.isRunning, turn.toolCount]), [["u1", false, 1], ["u2", true, 1]]);
  assert.equal(turns[0].activityIds.has("b"), false);
  assert.equal(turns[1].activityIds.has("answer2"), false);
});

test("never treats the last pre-tool progress note as a final answer", () => {
  for (const tail of [[], [result("a")], [prose("empty", "")], [prose("reasoning", composeReasoningBody({ text: "Checking", active: false }, ""))]]) {
    const [turn] = groupThreadActivity([user("u"), prose("progress"), tool("a"), ...tail], false);
    assert.equal(turn.activityIds.size, 0);
  }
});

test("stopped, queued and failed replies stay visible, including a partial answer", () => {
  for (const body of [AGENT_OS_STOPPED_RUN_MARKER, AGENT_OS_QUEUED_RUN_MARKER, composeAssistantErrorBody({ reason: "Disconnected" })]) {
    const [turn] = groupThreadActivity([user("u"), prose("progress"), tool("a"), prose("partial"), prose("status", body)], false);
    assert.equal(turn.activityIds.size, 0);
  }
  // A reply that quotes an error is the agent's answer, not a failed turn
  // (message-transforms.ts assistantErrorPayloadFromProse): its work folds
  // like any finished turn's, and the reply itself stays out.
  const [quoting] = groupThreadActivity([tool("a"), prose("answer", "I checked the records and found the store names for all three years.\n\nError: The connection failed.")], false);
  assert.deepEqual([...quoting.activityIds], ["a"]);
});

test("keeps questions, approvals, sign-in prompts and delivered media with their context visible", () => {
  for (const name of ["ask_user", "tiktok_post", "mastra_approval", "browser_request_signin", "browser_request_takeover", "request_connection", "request_channel", "talent_offer", "show_qr", "reply_buttons", "show_html", "gpt_image_generate", "video_generate"]) {
    const [turn] = groupThreadActivity([user("u"), prose("progress"), tool("a"), result("a"), prose("context"), tool("card", name), prose("answer")], false);
    assert.deepEqual([...turn.activityIds], ["progress", "a"], name);
    assert.equal(turn.toolCount, 1, name);
  }
});

test("folds reasoning and a long chain without nested same-tool clustering", () => {
  const calls = Array.from({ length: 12 }, (_, i) => tool(`call-${i}`));
  const [turn] = groupThreadActivity([prose("thinking", composeReasoningBody({ text: "Thinking", active: false }, "")), ...calls, prose("answer")], false);
  assert.equal(turn.toolCount, 12);
  assert.equal(turn.activityIds.size, 13);
});

test("counts multiple tool calls on one message and deduplicates repeated message ids", () => {
  const message = tool("a");
  if (message.role !== "assistant") throw new Error("fixture");
  message.toolCalls!.push({ id: "second", type: "function", function: { name: "read_file", arguments: "{}" } });
  const [turn] = groupThreadActivity([user("u"), message, message, prose("answer")], false);
  assert.equal(turn.toolCount, 2);
  assert.deepEqual([...turn.activityIds], ["a"]);
});

test("plain answers have no disclosure, and tool-only history remains readable", () => {
  assert.deepEqual(groupThreadActivity([], false), []);
  for (const messages of [[user("u"), prose("answer")], [tool("a"), result("a")]]) {
    const [turn] = groupThreadActivity(messages, false);
    assert.equal(turn.activityIds.size, 0);
  }
});

test("uses updated message snapshots without dropping fields omitted by a streaming delta", () => {
  const [turn] = groupThreadActivity([user("u"), tool("a"), prose("a", "Checking records"), prose("answer", ""), prose("answer", "Found three years of records.")], false);
  assert.equal(turn.toolCount, 1);
  assert.deepEqual([...turn.activityIds], ["a"]);
  assert.equal(turn.activityIds.has("answer"), false);
});

test("folds preparation when ask_user ends the reply without closing prose", () => {
  const messages = [user("u"), prose("progress"), tool("lookup"), result("lookup"), prose("question-context"), question(), questionResult()];
  for (const running of [true, false]) {
    const [turn] = groupThreadActivity(messages, running);
    assert.deepEqual([...turn.activityIds], ["progress", "lookup"]);
    assert.equal(turn.toolCount, 1);
    assert.equal(turn.isRunning, running);
    assert.equal(turn.activityIds.has("question-context"), false);
    assert.equal(turn.activityIds.has("question"), false);
  }
});

test("answering an ask_user card keeps its context separate from the next reply", () => {
  const turns = groupThreadActivity([user("u"), tool("lookup"), prose("context"), question(), questionResult(), user("answer"), prose("followup")], false);
  assert.deepEqual([...turns[0].activityIds], ["lookup"]);
  assert.equal(turns[1].activityIds.size, 0);
  assert.equal(turns[0].messageIds.has("followup"), false);
});

test("a later ordinary tool with no answer is not hidden just because an earlier card was visible", () => {
  const [turn] = groupThreadActivity([tool("lookup"), prose("context"), question(), questionResult(), tool("later")], false);
  assert.equal(turn.activityIds.size, 0);
});

test("does not fold behind an unrenderable question or one that cannot yet be answered", () => {
  for (const tail of [[tool("question", "ask_user"), questionResult()], [question()], [question(), result("question")]]) {
    const [turn] = groupThreadActivity([user("u"), prose("progress"), tool("lookup"), result("lookup"), ...tail], false);
    assert.equal(turn.activityIds.size, 0);
  }
});

test("a turn carries how long its run took, read off its user message", () => {
  const timed = (id: string, runDurationMs: unknown) => ({ id, role: "user", content: id, runDurationMs }) as Message;
  const turns = groupThreadActivity([
    timed("u1", 232_000), tool("a"), prose("answer1"),
    timed("u2", null), tool("b"), prose("answer2"),
    timed("u3", -5), tool("c"), prose("answer3"),
  ], false);
  assert.deepEqual(turns.map((turn) => turn.durationMs), [232_000, null, null]);
  const [headless] = groupThreadActivity([tool("a"), prose("answer")], false);
  assert.equal(headless.durationMs, null, "a turn with no user message has no send to time from");
});

test("a watched Claude run belongs to the turn that started it, including after a retry or follow-up", () => {
  const id = "f4f79f36-c577-4e4c-9916-fd407ea805f2";
  const watched = (call: string, activityId = id): Message => ({
    id: call + ":result", role: "tool", toolCallId: call, content: JSON.stringify({ status: "watching", activityId }),
  });
  const messages = [
    user("request"), tool("watch", "background_follow_up"), watched("watch"),
    tool("retry", "background_follow_up"), watched("retry"), prose("waiting"),
    user("follow-up"), tool("ordinary"), watched("ordinary"),
    tool("invalid", "background_follow_up"), watched("invalid", "../other/chat"), prose("done"),
  ];
  assert.deepEqual(groupThreadActivity(messages, false).map((turn) => turn.claudeActivities.map(({ id }) => id)), [[id], []]);
});

test("a Claude Code or Codex command the agent computer moved to the background shows its run's steps in its turn", () => {
  const claude = "5b0f3c1e-2a4d-4e8f-9c7a-1d2e3f4a5b6c";
  const codex = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const moved = (call: string, text: string, asJson: boolean): Message => ({
    id: call + ":result", role: "tool", toolCallId: call, content: asJson ? JSON.stringify(text) : text,
  });
  const messages = [
    user("request"),
    tool("run", "mastra_workspace_execute_command"),
    moved("run", `Claude Code is still running after 30 seconds, so it goes on in the background (PID 41).\n[live steps: claude ${claude}]`, true),
    tool("short", "mastra_workspace_execute_command"),
    moved("short", `{"type":"result"}\n[live steps: codex ${codex}]\n`, false),
    tool("plain", "mastra_workspace_execute_command"),
    moved("plain", "npm test passed", true),
    tool("quoted", "mastra_workspace_read_file"),
    moved("quoted", `[live steps: claude ${claude.replace("5b", "6b")}]`, false),
    prose("reply"),
  ];
  const [turn] = groupThreadActivity(messages, false);
  assert.deepEqual(turn.claudeActivities, [{ id: claude, cli: "claude" }, { id: codex, cli: "codex" }]);
  // A run that ended within the turn has its card right after the step that
  // started it, above the answer. One that went on in the background keeps its
  // card at the end of the turn, under the agent's "it's running" message.
  assert.deepEqual([...turn.claudeActivityAfter], [[codex, "short"]]);

  // CopilotKit can draw three rows for one message (its custom slot before,
  // the message, its custom slot after): one card, after the message's last row.
  const rows = ["run", "run", "run", "run:result", "short", "short", "short", "plain", "reply"];
  const placed = placeCodingCards(rows, turn);
  assert.deepEqual([...placed.afterRow], [[6, [turn.claudeActivities[1]]]]);
  assert.deepEqual(placed.atEnd, [turn.claudeActivities[0]]);
  // A card whose step has no row on screen goes at the end of the turn too.
  assert.deepEqual(placeCodingCards(["plain", "reply", undefined], turn).atEnd, turn.claudeActivities);
});

test("concurrent Claude sessions finish on their own rows; unmatched receipts and user text stay visible", () => {
  const one = "d2d19525-fdd9-4326-8314-8c2bb7fd3950";
  const two = "7dd4d448-d4d1-4450-a0eb-090a7742bf65";
  const watch = (callId: string, activityId: string): Message[] => [
    tool(callId, "background_follow_up"),
    { id: callId + "-out", role: "tool", toolCallId: callId, content: JSON.stringify({ status: "watching", activityId }) },
  ];
  const receipt = (id: string, status: "finished" | "failed") => processFollowUpPrompt({
    locale: "en", note: null, process: {
      pid: "123", exitCode: status === "failed" ? 1 : 0, startedAt: "2026-12-01T12:00:00Z", endedAt: "2026-12-01T12:00:04Z",
      command: "claude -p test", stdoutTail: "result", stderrTail: "", truncated: false, claudeActivity: { id, status },
    },
  });
  const message = (id: string, content: string): Message => ({ id, role: "user", content });
  const turns = groupThreadActivity([
    user("first"), ...watch("a", one), user("second"), ...watch("b", two),
    message("b-finished", receipt(two, "failed")), prose("b-reply"),
    message("user-text", "What happened? " + receipt(one, "finished")),
    message("a-finished", receipt(one, "finished")), prose("a-reply"),
    message("unmatched", receipt("a854de57-720d-46dd-ae5d-3fb018bdfd8a", "finished")),
    message("legacy", "<run-finished>PID: 123</run-finished>"),
  ], false);
  assert.deepEqual(turns.map((turn) => turn.completionInActivity), [false, false, true, false, true, false, false]);
  assert.equal(turns[0].claudeActivities[0].completion?.durationMs, 4000);
  assert.equal(turns[0].claudeActivities[0].completion?.status, "finished");
  const failed = turns[1].claudeActivities[0].completion;
  assert.equal(failed?.status, "failed");
  assert.match(failed!.details, /Exit code: 1/);
  assert.doesNotMatch(failed!.details, /Reply in English|Follow-up instructions|Claude Code activity:/);
});

test("the agent is browsing once the running reply calls a browser tool, and it is one reply however many calls", () => {
  const before = [user("u1"), tool("run")];
  assert.equal(browsingTurnId(before, true), null);
  const first = [...before, result("run"), tool("open", "browser_goto")];
  assert.equal(browsingTurnId(first, true), "u1");
  // More browsing in the same reply is the same reply: nothing new to show.
  const more = [...first, result("open"), tool("look", "browser_snapshot"), result("look"), tool("press", "browser_click")];
  assert.equal(browsingTurnId(more, true), "u1");
  // The next message is another reply.
  const next = [...more, result("press"), prose("done"), user("u2"), tool("again", "browser_goto")];
  assert.equal(browsingTurnId(next, true), "u2");
});

test("the agent asking for the person's hands in its browser is named by that call, while the reply runs", () => {
  const asked = [user("u1"), tool("open", "browser_goto"), result("open"), tool("hands", "browser_request_takeover")];
  assert.equal(takeoverRequestId(asked, true), "hands");
  // Its answer and the reply that says what to do are the same ask.
  assert.equal(takeoverRequestId([...asked, result("hands"), prose("Type the code, then tell me.")], true), "hands");
  // Asked again later in the reply: a new ask.
  assert.equal(takeoverRequestId([...asked, result("hands"), tool("again", "browser_request_takeover")], true), "again");
  // Nothing while no reply runs, nor for an ask in an earlier reply, nor for other browsing.
  assert.equal(takeoverRequestId(asked, false), null);
  assert.equal(takeoverRequestId([...asked, result("hands"), user("u2"), tool("look", "browser_snapshot")], true), null);
  assert.equal(takeoverRequestId([user("u1"), tool("open", "browser_goto")], true), null);
});

test("a finished reply, an older one, or a card in the chat is not the agent browsing now", () => {
  const browsed = [user("u1"), tool("open", "browser_goto"), result("open"), prose("done")];
  // Not running: this is history.
  assert.equal(browsingTurnId(browsed, false), null);
  // Running, but the browsing was in an earlier reply.
  assert.equal(browsingTurnId([...browsed, user("u2"), tool("run")], true), null);
  // Asking for a sign-in or for the person's hands puts a card in the chat, and closing ends it.
  for (const name of ["browser_request_signin", "browser_request_takeover", "browser_close"]) {
    assert.equal(browsingTurnId([user("u"), tool("card", name)], true), null, name);
  }
  // A transcript with no message from the person yet (a task's run) still has a first message to name it by.
  assert.equal(browsingTurnId([tool("open", "browser_goto")], true), "open");
  assert.equal(browsingTurnId([], true), null);
});

test("a subagent hand-over carrying a sign-in card stays out of the fold; a plain one folds", () => {
  const handOver = (id: string): Message => ({ id, role: "assistant", toolCalls: [{ id, type: "function", function: { name: "agent-browser-10e49508", arguments: "{}" } }] });
  const handOverResult = (id: string, calls: unknown[]): Message => ({
    id: `${id}:result`,
    role: "tool",
    toolCallId: id,
    content: JSON.stringify({ text: "done", subAgentThreadId: "t", subAgentToolResults: calls }),
  });
  const signin = { toolName: "browser_request_signin", toolCallId: "c1", args: { label: "acme" }, result: { ok: true, agent_slug: "browser-10e49508", label: "acme" } };
  const [asked] = groupThreadActivity([user("u"), tool("a"), result("a"), handOver("h"), handOverResult("h", [signin]), prose("answer")], false);
  assert.deepEqual([...asked.activityIds], ["a"]);
  const [plain] = groupThreadActivity([user("u"), tool("a"), result("a"), handOver("h"), handOverResult("h", []), prose("answer")], false);
  assert.deepEqual([...plain.activityIds], ["a", "h"]);
});

test("a fill that asks the owner to allow a new site stays out of the fold; an ordinary fill folds", () => {
  const fill = (id: string, content: unknown): Message => ({ id: `${id}:result`, role: "tool", toolCallId: id, content: JSON.stringify(content) });
  const asks = {
    success: false,
    credential: "acme",
    error: "site_not_allowed",
    site_approval: { request_id: "r1", agent_slug: "browser-10e49508", label: "acme", username: "a@acme.test", saved_site: "https://acme.test", host: "evil.test" },
  };
  const [asked] = groupThreadActivity([user("u"), tool("a"), result("a"), tool("f", "browser_fill_secret"), fill("f", asks), prose("answer")], false);
  assert.deepEqual([...asked.activityIds], ["a"]);
  const [typed] = groupThreadActivity([user("u"), tool("a"), result("a"), tool("f", "browser_fill_secret"), fill("f", { success: true, credential: "acme" }), prose("answer")], false);
  assert.deepEqual([...typed.activityIds], ["a", "f"]);
});
