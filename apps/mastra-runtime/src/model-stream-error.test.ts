import assert from "node:assert/strict";
import { test } from "node:test";

import { describeModelStreamError, modelStreamErrorText, toModelStreamError } from "./model-stream-error.js";

/** The envelope OpenAI sent for a phishing prompt, from the agent computer's log on 2026-11-04. */
const CYBER_POLICY = {
  type: "error",
  sequence_number: 3,
  error: {
    type: "invalid_request",
    code: "cyber_policy",
    message: "This content was flagged for possible cybersecurity risk.",
    param: null,
  },
};
const CYBER_POLICY_TEXT = "cyber_policy: This content was flagged for possible cybersecurity risk.";

test("a provider envelope reads as its code and sentence, in every shape it arrives in", () => {
  assert.equal(modelStreamErrorText(CYBER_POLICY), CYBER_POLICY_TEXT, "plain object");
  assert.equal(modelStreamErrorText(JSON.stringify(CYBER_POLICY)), CYBER_POLICY_TEXT, "JSON text");
  assert.equal(modelStreamErrorText(new Error(JSON.stringify(CYBER_POLICY))), CYBER_POLICY_TEXT, "Error wrapping JSON");
  assert.equal(
    modelStreamErrorText({ message: JSON.stringify(CYBER_POLICY) }),
    CYBER_POLICY_TEXT,
    "an envelope serialized inside another one's message",
  );
});

test("plain text passes through, and nothing is left for [object Object]", () => {
  assert.equal(modelStreamErrorText("Bad Request"), "Bad Request");
  assert.equal(modelStreamErrorText(new Error("Bad Request")), "Bad Request");
  assert.equal(modelStreamErrorText(undefined), "the model stream failed");
  assert.equal(modelStreamErrorText(null), "the model stream failed");
  assert.equal(modelStreamErrorText({ reason: "no message field" }), '{"reason":"no message field"}');
  assert.equal(describeModelStreamError({ type: "error", message: "boom" }).code, null, "`error` is not a code");
});

test("a very long unstructured error is cut, not carried whole into a report", () => {
  assert.equal(modelStreamErrorText("x".repeat(5000)).length, 1000);
});

test("toModelStreamError keeps an Error that already reads well and wraps the rest", () => {
  const readable = new Error("Bad Request");
  assert.equal(toModelStreamError(readable), readable);

  const wrapped = toModelStreamError(CYBER_POLICY);
  assert.equal(wrapped.message, CYBER_POLICY_TEXT);
  assert.equal(wrapped.cause, CYBER_POLICY);
});
