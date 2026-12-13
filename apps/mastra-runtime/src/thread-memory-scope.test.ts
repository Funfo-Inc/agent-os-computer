import assert from "node:assert/strict";
import test from "node:test";

import {
  interpretThreadAccessResponse,
  ownEvalThreadResource,
  readMastraStreamBody,
  resolveOwnThreadResourceId,
} from "./tools.js";

const TOOL = "agent_thread_fetch";
const CALLER = "4888944e-3d81-486c-8c7c-b47cbb9f3f54";

test("a channel mirror reads from the channel's resource, not the caller's id", () => {
  // The bug this fixes: a LINE thread's transcript is stored under
  // `line:<platform user>`, so pinning the caller's user id made the Mastra
  // memory route answer 403 for a thread the same person reads in the web UI.
  const scope = interpretThreadAccessResponse(
    TOOL,
    200,
    {
      ok: true,
      resourceId: "line:Ub14938528108b9295b7d9a9bd92e00a9",
      agentSlug: "screenshot-librarian-c639fcc9",
      channelPlatform: "line",
      runSurface: null,
      role: "viewer",
    },
    CALLER,
  );
  assert.equal(scope.resourceId, "line:Ub14938528108b9295b7d9a9bd92e00a9");
  assert.equal(scope.channelPlatform, "line");
  assert.equal(scope.runSurface, null);
});

test("the thread names its owning agent, overriding a wrong caller guess", () => {
  // The model has no way to know which agent owns a channel thread; it guessed
  // `lark-…` for a thread owned by `screenshot-librarian-…`. The thread id is
  // the authoritative key, so the resolved slug wins.
  const scope = interpretThreadAccessResponse(
    TOOL,
    200,
    { ok: true, resourceId: "line:Ub149", agentSlug: "screenshot-librarian-c639fcc9" },
    CALLER,
  );
  assert.equal(scope.agentSlug, "screenshot-librarian-c639fcc9");
});

test("a background run's surface thread reads from the surface", () => {
  const scope = interpretThreadAccessResponse(
    TOOL,
    200,
    {
      ok: true,
      resourceId: "feed:general",
      agentSlug: "assistant-c639fcc9",
      channelPlatform: null,
      runSurface: "feed_channel",
    },
    CALLER,
  );
  assert.equal(scope.resourceId, "feed:general");
  assert.equal(scope.runSurface, "feed_channel");
});

test("an owned web thread still resolves to the caller — unchanged behaviour", () => {
  const scope = interpretThreadAccessResponse(
    TOOL,
    200,
    { ok: true, resourceId: CALLER, agentSlug: "assistant-c639fcc9", channelPlatform: null },
    CALLER,
  );
  assert.equal(scope.resourceId, CALLER);
  assert.equal(scope.channelPlatform, null);
});

test("403 refuses with the agent computer's reason, and never adopts a resource", () => {
  assert.throws(
    () =>
      interpretThreadAccessResponse(
        TOOL,
        403,
        { error: "you don't have access to this conversation" },
        CALLER,
      ),
    /you don't have access to this conversation/,
  );
});

test("404 falls back to the caller's own scope — runtime-only memory threads", () => {
  // Assessment threads and CLI-lane threads have no `chat_sessions` row; those
  // really are keyed by user, and were readable before the lookup existed.
  const scope = interpretThreadAccessResponse(TOOL, 404, { error: "session not found" }, CALLER);
  assert.equal(scope.resourceId, CALLER);
  assert.equal(scope.agentSlug, null);
});

test("a control-plane failure degrades to the pre-lookup behaviour, not to an error", () => {
  for (const status of [500, 502, 401]) {
    const scope = interpretThreadAccessResponse(TOOL, status, { error: "boom" }, CALLER);
    assert.equal(scope.resourceId, CALLER, `status ${status} should fall back`);
  }
});

test("a malformed 200 is not trusted as a resource", () => {
  for (const body of [null, {}, { resourceId: 42 }, "not json"]) {
    const scope = interpretThreadAccessResponse(TOOL, 200, body, CALLER);
    assert.equal(scope.resourceId, CALLER);
  }
});

test("an evaluation's conversations are readable by the person who ran it, and only them", () => {
  const thread = (resourceId: unknown, metadata: unknown) => ({ id: "t1", resourceId, metadata });

  // A run that stamps who started it, on a resource of its own.
  assert.equal(
    ownEvalThreadResource(CALLER, thread("dataset-experiment:e1:thread:t1", { eval: true, run_by: CALLER })),
    "dataset-experiment:e1:thread:t1",
  );
  // A run from before the stamp, on the resource all that person's tests shared.
  assert.equal(ownEvalThreadResource(CALLER, thread(`eval:${CALLER}`, { eval: true })), `eval:${CALLER}`);

  // SECURITY: someone else's evaluation, or anything that isn't one, stays closed.
  assert.equal(ownEvalThreadResource(CALLER, thread("dataset-experiment:e1:thread:t1", { eval: true, run_by: "someone-else" })), null);
  assert.equal(ownEvalThreadResource(CALLER, thread("eval:someone-else", { eval: true })), null);
  assert.equal(ownEvalThreadResource(CALLER, thread("someone-else", { run_by: CALLER })), null, "not an evaluation thread");
  assert.equal(ownEvalThreadResource(CALLER, thread(CALLER, { eval: "true", run_by: CALLER })), null, "only a real marker counts");

  // Malformed answers are refused rather than guessed at.
  for (const body of [null, "not json", {}, thread(42, { eval: true, run_by: CALLER }), thread("", { eval: true, run_by: CALLER })]) {
    assert.equal(ownEvalThreadResource(CALLER, body), null);
  }
});

test("a stream body gives its reply text, and the error it died on instead of its raw frames", () => {
  const frames = (...chunks: unknown[]) => chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("");

  assert.deepEqual(
    readMastraStreamBody(frames({ type: "start" }, { type: "text-delta", payload: { text: "Hello" } }, { type: "finish" })),
    { text: "Hello", error: null },
  );

  // A provider refusal, as the probe on Sana hit it: no reply, a frame the old
  // reader cut off at 1000 characters of raw stream, and the reason at the end.
  const refused = readMastraStreamBody(
    frames(
      { type: "start" },
      { type: "step-start", payload: { request: { body: "x".repeat(2000) } } },
      {
        type: "error",
        payload: { error: { type: "error", error: { code: "cyber_policy", message: "This content was flagged." } } },
      },
    ),
  );
  assert.deepEqual(refused, { text: "", error: "cyber_policy: This content was flagged." });

  // Not a stream at all: an error page stays readable so a failed request can be explained.
  assert.deepEqual(readMastraStreamBody("<html>Bad gateway</html>"), { text: "<html>Bad gateway</html>", error: null });
});

test("SECURITY: the model still cannot name another user's resource", () => {
  // The resource is derived control-plane side from (threadId, tenantId,
  // caller). `resource_id` remains a compatibility shim that may only ever
  // repeat the caller's own id.
  assert.equal(resolveOwnThreadResourceId(TOOL, CALLER), CALLER);
  assert.equal(resolveOwnThreadResourceId(TOOL, CALLER, CALLER), CALLER);
  assert.throws(() => resolveOwnThreadResourceId(TOOL, CALLER, "someone-else"), /only accesses your own threads/);
  assert.throws(() => resolveOwnThreadResourceId(TOOL, null, CALLER), /requires an authenticated chat user/);
});
