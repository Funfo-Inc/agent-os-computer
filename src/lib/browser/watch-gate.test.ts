import assert from "node:assert/strict";
import { test } from "node:test";

import { browserWatchGate, CLOUD_BROWSER_WATCH_MIN_VERSION, watchThreadId } from "./watch-gate";

const NEW_IMAGE = `ghcr.io/example/mastra-runtime:${CLOUD_BROWSER_WATCH_MIN_VERSION}-abc1234`;
const own = { ok: true as const, agentSlug: "browser-ben", role: "owner" as const };

test("a person's own chat with the agent, on a new enough computer, gets a watch", () => {
  assert.deepEqual(browserWatchGate({ agentSlug: "browser-ben", access: own, local: false, imageRef: NEW_IMAGE }), {
    ok: true,
    state: "ready",
  });
  // Someone the chat was shared with may watch it too: they may already write in it.
  assert.deepEqual(
    browserWatchGate({ agentSlug: "browser-ben", access: { ...own, role: "viewer" }, local: false, imageRef: NEW_IMAGE }),
    { ok: true, state: "ready" },
  );
});

test("someone else's chat is refused, and a chat with another agent too", () => {
  assert.deepEqual(
    browserWatchGate({
      agentSlug: "browser-ben",
      access: { ok: false, status: 403, error: "you don't have access to this conversation" },
      local: false,
      imageRef: NEW_IMAGE,
    }),
    { ok: false, status: 403, error: "you don't have access to this conversation" },
  );
  const other = browserWatchGate({ agentSlug: "browser-ben", access: { ...own, agentSlug: "ada" }, local: false, imageRef: NEW_IMAGE });
  assert.equal(other.ok, false);
  assert.equal(!other.ok && other.status, 409);
});

test("a chat nobody has written in yet waits in the cloud, and opens on a person's own computer", () => {
  const none = { ok: false as const, status: 404 as const, error: "session not found" };
  assert.deepEqual(browserWatchGate({ agentSlug: "browser-ben", access: none, local: false, imageRef: NEW_IMAGE }), {
    ok: true,
    state: "no-chat",
  });
  assert.deepEqual(browserWatchGate({ agentSlug: "browser-ben", access: none, local: true, imageRef: null }), {
    ok: true,
    state: "ready",
  });
});

test("an agent computer from before the cloud watch is told to update; an unreadable version is let through", () => {
  const old = browserWatchGate({
    agentSlug: "browser-ben",
    access: own,
    local: false,
    imageRef: "ghcr.io/example/mastra-runtime:0.366.0-11ddadb",
  });
  assert.deepEqual(old, { ok: true, state: "update" });
  assert.deepEqual(browserWatchGate({ agentSlug: "browser-ben", access: own, local: false, imageRef: null }), {
    ok: true,
    state: "ready",
  });
  // A person's own computer is built with its web app: no version to check.
  assert.deepEqual(
    browserWatchGate({ agentSlug: "browser-ben", access: own, local: true, imageRef: "agent-os-runtime:local" }),
    { ok: true, state: "ready" },
  );
});

test("a chat id is a short plain string", () => {
  assert.equal(watchThreadId(" 0b6f4e2a-6c1d-4f0e-9d7a-2f5b8c3e1a90 "), "0b6f4e2a-6c1d-4f0e-9d7a-2f5b8c3e1a90");
  assert.equal(watchThreadId(""), null);
  assert.equal(watchThreadId(42), null);
  assert.equal(watchThreadId("a\nb"), null);
  assert.equal(watchThreadId("x".repeat(201)), null);
});
