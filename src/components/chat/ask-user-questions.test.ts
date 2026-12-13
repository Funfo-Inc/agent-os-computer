import assert from "node:assert/strict";
import { test } from "node:test";

import {
  openTailQuestionId,
  questionFromToolArgs,
  questionIdFromToolOutput,
} from "@/components/chat/ask-user-questions";
import type { ChatMessage } from "@/components/shell/types";

const ARGS = {
  question: "Where should the shared summary live?",
  header: "Progress summary storage",
  options: [{ label: "Agent workspace" }, { label: "A Base table" }],
};

function message(id: string, role: ChatMessage["role"], body: string): ChatMessage {
  return { id, author: role === "human" ? "wei" : "Leader", role, time: "10:00", body };
}

function agentText(id: string): ChatMessage {
  return message(id, "agent", "working on it");
}

function humanText(id: string): ChatMessage {
  return message(id, "human", "sounds good");
}

function askUser(
  id: string,
  overrides: { input?: unknown; output?: unknown } = {},
): ChatMessage {
  return {
    ...message(id, "agent", ""),
    toolCall: {
      toolCallId: `${id}-call`,
      name: "ask_user",
      status: "ok",
      input: "input" in overrides ? overrides.input : ARGS,
      output: "output" in overrides ? overrides.output : { question_id: `q-${id}` },
    },
  };
}

test("questionIdFromToolOutput reads the id from an object or its JSON string", () => {
  assert.equal(questionIdFromToolOutput({ question_id: "abc" }), "abc");
  assert.equal(questionIdFromToolOutput({ questionId: "abc" }), "abc");
  assert.equal(questionIdFromToolOutput('{"question_id":"abc"}'), "abc");
  assert.equal(questionIdFromToolOutput('  {"question_id":"abc"}  '), "abc");
});

test("questionIdFromToolOutput returns null when there is no usable id", () => {
  assert.equal(questionIdFromToolOutput(undefined), null);
  assert.equal(questionIdFromToolOutput("not json"), null);
  assert.equal(questionIdFromToolOutput("{broken"), null);
  assert.equal(questionIdFromToolOutput({ question_id: "" }), null);
  assert.equal(questionIdFromToolOutput({ question_id: 7 }), null);
});

test("questionFromToolArgs accepts the model's snake_case args", () => {
  const parsed = questionFromToolArgs({ ...ARGS, multi_select: true, allow_free_text: true });
  assert.ok(parsed);
  assert.equal(parsed.multiSelect, true);
  assert.equal(parsed.allowFreeText, true);
});

test("the card keeps its text box on a two-option question the agent sent without one", () => {
  const parsed = questionFromToolArgs({ ...ARGS, allow_free_text: false });
  assert.ok(parsed);
  assert.equal(parsed.allowFreeText, true);
  const done = questionFromToolArgs({ ...ARGS, options: [{ label: "Done" }], allow_free_text: false });
  assert.ok(done);
  assert.equal(done.allowFreeText, false, "a one-button Done stays a single click");
});

test("openTailQuestionId finds the question the thread is waiting on", () => {
  const messages = [humanText("1"), agentText("2"), askUser("3")];
  assert.equal(openTailQuestionId(messages), "q-3");
});

test("openTailQuestionId still finds it under later agent turns", () => {
  // ask_user ends the agent's turn, but a background run can keep emitting
  // tool calls underneath the card. The question is still open.
  const messages = [askUser("1"), agentText("2"), agentText("3")];
  assert.equal(openTailQuestionId(messages), "q-1");
});

test("openTailQuestionId stops at a user turn — the answer closes the question", () => {
  const messages = [askUser("1"), humanText("2"), agentText("3")];
  assert.equal(openTailQuestionId(messages), null);
});

test("openTailQuestionId ignores a question whose card cannot render", () => {
  // Args still streaming (or malformed): no card is shown, so the composer
  // must not be hidden for an invisible question.
  assert.equal(openTailQuestionId([askUser("1", { input: { question: "" } })]), null);
  // Tool hasn't returned its id yet: nothing to answer against.
  assert.equal(openTailQuestionId([askUser("1", { output: undefined })]), null);
});

test("openTailQuestionId returns the newest question, not an older one", () => {
  const messages = [askUser("1"), humanText("2"), agentText("3"), askUser("4")];
  assert.equal(openTailQuestionId(messages), "q-4");
});

test("openTailQuestionId is independent of how much of the thread is on screen", () => {
  // The regression this guards: the gate used to be driven by which ask_user
  // cards were mounted. Above ~50 messages the transcript is virtualized, so
  // that made it a function of scroll position — and because the composer is
  // taller than the notice replacing it, each flip resized the viewport and
  // flipped it back, juddering the thread.
  const long: ChatMessage[] = [askUser("q")];
  for (let idx = 0; idx < 200; idx += 1) long.push(agentText(`filler-${idx}`));
  assert.equal(openTailQuestionId(long), "q-q");
});

test("openTailQuestionId returns null for a thread with no question", () => {
  assert.equal(openTailQuestionId([]), null);
  assert.equal(openTailQuestionId([agentText("1"), humanText("2")]), null);
});

function subagentHandOver(id: string, calls: unknown[]): ChatMessage {
  return {
    ...message(id, "agent", ""),
    toolCall: {
      toolCallId: `${id}-call`,
      name: "agent-browser-10e49508",
      status: "ok",
      input: { prompt: "find the invoice" },
      output: JSON.stringify({ text: "asked", subAgentToolResults: calls }),
    },
  };
}

test("openTailQuestionId finds a question a subagent asked inside its hand-over", () => {
  const nested = { toolName: "ask_user", toolCallId: "c1", args: ARGS, result: { question_id: "q-sub" } };
  assert.equal(openTailQuestionId([humanText("1"), subagentHandOver("2", [nested]), agentText("3")]), "q-sub");
  // Answered: the user turn after it closes it, like any question.
  assert.equal(openTailQuestionId([subagentHandOver("1", [nested]), humanText("2")]), null);
  // A hand-over that asked nothing is just another tool call.
  assert.equal(openTailQuestionId([askUser("1"), subagentHandOver("2", [])]), "q-1");
});
