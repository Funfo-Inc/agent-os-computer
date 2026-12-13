import assert from "node:assert/strict";
import { test } from "node:test";

import { canSteerChatRun, readRuntimeSteerAnswer } from "@/lib/chat/run-steer";

const running = { created_by: "starter", status: "running", runtime_run_id: "rt-1" };

test("whoever started the reply can steer it", () => {
  assert.equal(canSteerChatRun(running, "starter"), null);
  assert.equal(canSteerChatRun({ ...running, status: "queued" }, "starter"), null);
});

test("nobody else can steer it, the thread owner included", () => {
  // The owner may STOP a member's run, but a steered message is answered as
  // the starter's words, so it queues as the owner's own turn instead.
  assert.equal(canSteerChatRun(running, "owner"), "not_yours");
  assert.equal(canSteerChatRun({ ...running, created_by: null }, "owner"), "not_yours");
});

test("a reply that is over, or never reached the agent computer, takes no steer", () => {
  assert.equal(canSteerChatRun({ ...running, status: "succeeded" }, "starter"), "not_running");
  assert.equal(canSteerChatRun({ ...running, status: "cancelled" }, "starter"), "not_running");
  assert.equal(canSteerChatRun({ ...running, runtime_run_id: null }, "starter"), "not_running");
});

test("a delivery is reported under the id the control plane minted", () => {
  assert.deepEqual(
    readRuntimeSteerAnswer(200, { ok: true, delivered: true, signalId: "other" }, "sig-1"),
    { delivered: true, signalId: "sig-1" },
  );
});

test("the agent computer's reason for a refusal is kept", () => {
  assert.deepEqual(
    readRuntimeSteerAnswer(200, { ok: true, delivered: false, reason: "run_ended" }, "sig-1"),
    { delivered: false, reason: "run_ended" },
  );
});

test("a bare 404 is an agent computer from before steering", () => {
  assert.deepEqual(readRuntimeSteerAnswer(404, null, "sig-1"), {
    delivered: false,
    reason: "unsupported",
  });
  assert.deepEqual(readRuntimeSteerAnswer(404, { message: "Not Found" }, "sig-1"), {
    delivered: false,
    reason: "unsupported",
  });
});

test("our own 404 is a run that is gone", () => {
  assert.deepEqual(readRuntimeSteerAnswer(404, { error: "run not found" }, "sig-1"), {
    delivered: false,
    reason: "not_running",
  });
});

test("a doubtful answer is never reported as delivered", () => {
  assert.deepEqual(readRuntimeSteerAnswer(500, { delivered: true }, "sig-1"), {
    delivered: false,
    reason: "not_running",
  });
  assert.deepEqual(readRuntimeSteerAnswer(200, null, "sig-1"), {
    delivered: false,
    reason: "not_running",
  });
  assert.deepEqual(readRuntimeSteerAnswer(200, { delivered: false, reason: "whatever" }, "sig-1"), {
    delivered: false,
    reason: "not_running",
  });
});
