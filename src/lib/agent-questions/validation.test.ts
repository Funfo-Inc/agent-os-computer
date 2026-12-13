import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composeAnswerMessage,
  parseAgentQuestionAnswer,
  parseAgentQuestionPayload,
  parseAnswerMessage,
} from "./validation";

const VALID = {
  question: "Which environment should I deploy to?",
  header: "Deploy target",
  options: [
    { label: "Staging", description: "Safe default" },
    { label: "Production" },
  ],
  multiSelect: false,
  allowFreeText: true,
};

test("parseAgentQuestionPayload accepts a well-formed question", () => {
  const parsed = parseAgentQuestionPayload(VALID);
  assert.ok(parsed);
  assert.equal(parsed.question, VALID.question);
  assert.equal(parsed.header, "Deploy target");
  assert.equal(parsed.options.length, 2);
  assert.equal(parsed.multiSelect, false);
  assert.equal(parsed.allowFreeText, true);
});

test("parseAgentQuestionPayload defaults: allowFreeText on, multiSelect off", () => {
  const parsed = parseAgentQuestionPayload({
    question: "Pick one?",
    options: [{ label: "A" }, { label: "B" }],
  });
  assert.ok(parsed);
  assert.equal(parsed.multiSelect, false);
  assert.equal(parsed.allowFreeText, true);
  assert.equal(parsed.header, undefined);
});

test("parseAgentQuestionPayload accepts a single option (confirm button)", () => {
  const parsed = parseAgentQuestionPayload({
    question: "Authorization done?",
    options: [{ label: "Done" }],
    allowFreeText: false,
  });
  assert.ok(parsed);
  assert.equal(parsed.options.length, 1);
  assert.equal(parsed.options[0].label, "Done");
  assert.equal(parsed.allowFreeText, false);
});

test("parseAgentQuestionPayload rejects malformed questions", () => {
  // No options at all.
  assert.equal(parseAgentQuestionPayload({ question: "?", options: [] }), null);
  // Too many options.
  assert.equal(
    parseAgentQuestionPayload({
      question: "?",
      options: Array.from({ length: 7 }, (_, i) => ({ label: `O${i}` })),
    }),
    null,
  );
  // Duplicate labels.
  assert.equal(
    parseAgentQuestionPayload({
      question: "?",
      options: [{ label: "A" }, { label: "A" }],
    }),
    null,
  );
  // Missing question text.
  assert.equal(parseAgentQuestionPayload({ options: [{ label: "A" }, { label: "B" }] }), null);
  // Not an object.
  assert.equal(parseAgentQuestionPayload("question"), null);
});

test("parseAgentQuestionAnswer enforces the question's contract", () => {
  const question = parseAgentQuestionPayload(VALID)!;
  // A picked option passes.
  assert.deepEqual(parseAgentQuestionAnswer({ selected: ["Staging"] }, question), {
    selected: ["Staging"],
  });
  // Free text alone passes (allowFreeText).
  const free = parseAgentQuestionAnswer({ selected: [], freeText: "Neither — hold off" }, question);
  assert.deepEqual(free, { selected: [], freeText: "Neither — hold off" });
  // Unknown label rejected.
  assert.equal(parseAgentQuestionAnswer({ selected: ["Nope"] }, question), null);
  // Two picks on a single-select question rejected.
  assert.equal(
    parseAgentQuestionAnswer({ selected: ["Staging", "Production"] }, question),
    null,
  );
  // Empty answer rejected.
  assert.equal(parseAgentQuestionAnswer({ selected: [] }, question), null);
});

test("parseAgentQuestionAnswer honors multiSelect and allowFreeText flags", () => {
  const multi = parseAgentQuestionPayload({ ...VALID, multiSelect: true })!;
  assert.deepEqual(
    parseAgentQuestionAnswer({ selected: ["Staging", "Production"] }, multi),
    { selected: ["Staging", "Production"] },
  );
  const noFree = parseAgentQuestionPayload({ ...VALID, options: [{ label: "Done" }], allowFreeText: false })!;
  assert.equal(
    parseAgentQuestionAnswer({ selected: ["Done"], freeText: "note" }, noFree),
    null,
  );
});

test("a question with real choices keeps free text even when the agent turned it off", () => {
  // 2026-11-17, on one agent computer: a two-option question arrived with allowFreeText
  // false, so the card had no text box and free text was refused.
  const twoOptions = parseAgentQuestionPayload({ ...VALID, allowFreeText: false })!;
  assert.equal(twoOptions.allowFreeText, true);
  assert.deepEqual(
    parseAgentQuestionAnswer({ selected: [], freeText: "Neither, wait until Monday" }, twoOptions),
    { selected: [], freeText: "Neither, wait until Monday" },
  );
  const multi = parseAgentQuestionPayload({ ...VALID, multiSelect: true, allowFreeText: false })!;
  assert.equal(multi.allowFreeText, true);
});

test("a one-option question may still turn free text off", () => {
  for (const multiSelect of [false, true]) {
    const confirm = parseAgentQuestionPayload({
      question: "Signed in?",
      options: [{ label: "Done" }],
      multiSelect,
      allowFreeText: false,
    })!;
    assert.equal(confirm.allowFreeText, false);
  }
  const confirmWithText = parseAgentQuestionPayload({ question: "Signed in?", options: [{ label: "Done" }] })!;
  assert.equal(confirmWithText.allowFreeText, true, "the default stays on");
});

test("composeAnswerMessage renders a readable user turn", () => {
  const question = parseAgentQuestionPayload(VALID)!;
  assert.equal(
    composeAnswerMessage(question, { selected: ["Staging"] }),
    "[Answer: Deploy target] Staging",
  );
  assert.equal(
    composeAnswerMessage(question, { selected: ["Staging"], freeText: "then prod tomorrow" }),
    "[Answer: Deploy target] Staging — then prod tomorrow",
  );
});

test("parseAnswerMessage round-trips composeAnswerMessage and rejects ordinary text", () => {
  const question = parseAgentQuestionPayload(VALID)!;
  const composed = composeAnswerMessage(question, {
    selected: ["Staging"],
    freeText: "then prod tomorrow",
  });
  assert.deepEqual(parseAnswerMessage(composed), {
    topic: "Deploy target",
    body: "Staging — then prod tomorrow",
  });
  assert.equal(parseAnswerMessage("just a normal message"), null);
  assert.equal(parseAnswerMessage("[Answer: broken"), null);
  assert.equal(parseAnswerMessage("[Answer: topic] "), null);
});
