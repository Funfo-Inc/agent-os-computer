import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import { toolExecuteOptions, waitForSocketOpen } from "./realtime-session";

// Regression coverage for the send-before-open race: `OpenAIRealtimeWS.create`
// returns while the socket is still CONNECTING, and anything sent in that
// window is lost ("WebSocket is not open: readyState 0 (CONNECTING)"). The
// session opener must wait on this helper before its first send.

const CONNECTING = 0;
const OPEN = 1;

function fakeSocket(readyState = CONNECTING) {
  const socket = new EventEmitter() as EventEmitter & { readyState: number };
  socket.readyState = readyState;
  return socket;
}

test("an already-open socket resolves immediately", async () => {
  await waitForSocketOpen(fakeSocket(OPEN));
});

test("resolves when the socket opens, and detaches its listeners", async () => {
  const socket = fakeSocket();
  const opened = waitForSocketOpen(socket);
  socket.emit("open");
  await opened;
  // A settled wait must not keep reacting to the socket's lifecycle.
  assert.equal(socket.listenerCount("open"), 0);
  assert.equal(socket.listenerCount("error"), 0);
  assert.equal(socket.listenerCount("close"), 0);
});

test("a handshake error rejects with that error", async () => {
  const socket = fakeSocket();
  const opened = waitForSocketOpen(socket);
  socket.emit("error", new Error("Unexpected server response: 401"));
  await assert.rejects(opened, /Unexpected server response: 401/);
});

test("a close before open rejects instead of hanging", async () => {
  const socket = fakeSocket();
  const opened = waitForSocketOpen(socket);
  socket.emit("close", 1006);
  await assert.rejects(opened, /closed before the connection opened/);
});

test("a socket that never opens rejects on the timeout", async () => {
  const socket = fakeSocket();
  await assert.rejects(waitForSocketOpen(socket, 20), /did not open within 20ms/);
});

// Regression coverage for per-tool-call root traces: Mastra's tool wrapper
// parents its `tool_call` span from `execOptions.tracingContext`, and without
// it EVERY voice tool execution became its own trace on the Traces page. The
// call's tracing context must ride the execute options.

test("tool execute options carry the call's tracing context", () => {
  const tracingContext = { currentSpan: { id: "root" } };
  assert.deepEqual(toolExecuteOptions("call-1", tracingContext), {
    toolCallId: "call-1",
    messages: [],
    tracingContext,
  });
});

test("tool execute options omit the key entirely when no trace exists", () => {
  assert.deepEqual(toolExecuteOptions("call-1", undefined), {
    toolCallId: "call-1",
    messages: [],
  });
});
