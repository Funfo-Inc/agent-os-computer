import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test, type TestContext } from "node:test";
import { OpenAIRealtimeWS } from "openai/realtime/ws";
import type { RealtimeClientEvent } from "openai/resources/realtime/realtime";

import { openRealtimeSession, type RealtimeSessionOptions } from "./realtime-session.js";
import { VOICE_CALL_STYLE } from "./call-instructions.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => { resolve = done; });
  return { promise, resolve };
}

async function setup(t: TestContext, tools: RealtimeSessionOptions["tools"] = {}, codec: RealtimeSessionOptions["codec"] = "web") {
  const rt = new EventEmitter() as EventEmitter & {
    socket: EventEmitter & { readyState: number };
    send: (event: RealtimeClientEvent) => void;
    close: () => void;
  };
  const sent: RealtimeClientEvent[] = [];
  const errors: Error[] = [];
  rt.socket = Object.assign(new EventEmitter(), { readyState: 1 });
  rt.send = (event) => { sent.push(event); };
  rt.close = () => rt.socket.emit("close");
  t.mock.method(OpenAIRealtimeWS, "create", async () => rt as unknown as OpenAIRealtimeWS);
  const session = await openRealtimeSession({
    apiKey: "test-only", instructions: "You check store sales reports.", codec, tools,
    onAudio() {}, onError: (error) => errors.push(error),
  });
  t.after(() => session.close());
  const event = (value: Record<string, unknown>) => rt.emit("event", value);
  const created = (id: string) => event({ type: "response.created", response: { id } });
  const done = (id: string, output: unknown[] = [], status = "completed") => event({ type: "response.done", response: { id, status, output } });
  const requests = () => sent.filter((message) => message.type === "response.create");
  const results = () => sent.filter((message) => message.type === "conversation.item.create");
  return { session, sent, errors, event, created, done, requests, results };
}

function toolCall(id: string, name = "lookup", args = "{}") {
  return { type: "function_call", status: "completed", call_id: id, name, arguments: args };
}

test("a fast tool cannot start a reply before the response containing its call is done", async (t) => {
  let executions = 0;
  const b = await setup(t, { lookup: { execute: async () => { executions++; return "found"; } } });
  b.created("r1");
  b.event({ type: "response.function_call_arguments.done", response_id: "r1", call_id: "c1", name: "lookup", arguments: "{}" });
  await tick();
  assert.equal(b.requests().length, 0, "the parent response still owns the conversation");
  b.done("r1", [toolCall("c1")]);
  await tick();
  assert.equal(executions, 1);
  assert.equal(b.results().length, 1);
  assert.equal(b.requests().length, 1);
});

test("parallel tools publish both results before requesting exactly one continuation", async (t) => {
  const first = deferred();
  const second = deferred();
  const b = await setup(t, { first: { execute: () => first.promise }, second: { execute: () => second.promise } });
  b.created("r1");
  b.event({ type: "response.function_call_arguments.done", response_id: "r1", call_id: "c1", name: "first", arguments: "{}" });
  b.event({ type: "response.function_call_arguments.done", response_id: "r1", call_id: "c2", name: "second", arguments: "{}" });
  b.done("r1", [toolCall("c1", "first"), toolCall("c2", "second")]);
  first.resolve("one");
  await tick();
  assert.equal(b.results().length, 1);
  assert.equal(b.requests().length, 0, "wait for the other tool instead of overlapping replies");
  second.resolve("two");
  await tick();
  assert.equal(b.results().length, 2);
  assert.equal(b.requests().length, 1);
});

test("VAD commits user speech but only the session creates the reply", async (t) => {
  const b = await setup(t);
  const update = b.sent.find((message) => message.type === "session.update");
  assert.ok(update?.session.type === "realtime");
  assert.deepEqual(update.session.audio?.input?.turn_detection, {
    type: "server_vad", create_response: false, interrupt_response: true,
  });
  b.event({ type: "input_audio_buffer.speech_started" });
  b.event({ type: "input_audio_buffer.speech_stopped" });
  assert.equal(b.requests().length, 0);
  b.event({ type: "input_audio_buffer.committed", item_id: "user-1" });
  assert.equal(b.requests().length, 1);
  b.session.greet("hello");
  assert.equal(b.requests().length, 1, "reserve the slot before response.created arrives");
});

test("barge-in waits for the cancelled response to finish before answering new speech", async (t) => {
  const b = await setup(t);
  b.created("r1");
  b.event({ type: "input_audio_buffer.speech_started" });
  b.event({ type: "input_audio_buffer.speech_stopped" });
  b.event({ type: "input_audio_buffer.committed", item_id: "user-1" });
  assert.equal(b.requests().length, 0);
  b.done("r1", [], "cancelled");
  assert.equal(b.requests().length, 1);
});

test("a tool result during speech waits for commit and uses one reply for both", async (t) => {
  const result = deferred();
  const b = await setup(t, { lookup: { execute: () => result.promise } });
  b.created("r1");
  b.done("r1", [toolCall("c1")]);
  b.event({ type: "input_audio_buffer.speech_started" });
  result.resolve("found");
  await tick();
  assert.equal(b.results().length, 1);
  assert.equal(b.requests().length, 0);
  b.event({ type: "input_audio_buffer.speech_stopped" });
  assert.equal(b.requests().length, 0, "the new user item is not in the conversation yet");
  b.event({ type: "input_audio_buffer.committed", item_id: "user-1" });
  assert.equal(b.requests().length, 1);
});

test("speech committed during a slow tool waits for its result", async (t) => {
  const result = deferred();
  const b = await setup(t, { lookup: { execute: () => result.promise } });
  b.created("r1");
  b.done("r1", [toolCall("c1")]);
  b.event({ type: "input_audio_buffer.speech_started" });
  b.event({ type: "input_audio_buffer.speech_stopped" });
  b.event({ type: "input_audio_buffer.committed", item_id: "user-1" });
  assert.equal(b.requests().length, 0);
  result.resolve("found");
  await tick();
  assert.equal(b.requests().length, 1);
});

test("cancelled or incomplete tool calls never execute", async (t) => {
  let executions = 0;
  const b = await setup(t, { lookup: { execute: async () => { executions++; } } });
  for (const status of ["cancelled", "incomplete", "failed"]) {
    b.created(status);
    b.event({ type: "response.function_call_arguments.done", response_id: status, call_id: status, name: "lookup", arguments: "{}" });
    b.done(status, [toolCall(status)], status);
  }
  await tick();
  assert.equal(executions, 0);
  assert.equal(b.results().length, 0);
  assert.equal(b.requests().length, 0);
});

test("duplicate calls and old completion events do not replay side effects or free a newer response", async (t) => {
  let executions = 0;
  const b = await setup(t, { lookup: { execute: async () => { executions++; return "found"; } } });
  b.created("r1");
  b.done("r1", [toolCall("c1"), toolCall("c1")]);
  await tick();
  b.done("r1", [toolCall("c1")]);
  b.session.greet();
  assert.equal(b.requests().length, 1);
  b.created("r2");
  b.done("r1", [toolCall("c1")]);
  b.session.greet();
  await tick();
  assert.equal(executions, 1);
  assert.equal(b.requests().length, 1);
});

test("closing discards late tool results and queued replies", async (t) => {
  const result = deferred();
  const b = await setup(t, { lookup: { execute: () => result.promise } });
  b.created("r1");
  b.done("r1", [toolCall("c1")]);
  b.session.close();
  result.resolve("late");
  b.event({ type: "input_audio_buffer.committed", item_id: "user-1" });
  await tick();
  assert.equal(b.results().length, 0);
  assert.equal(b.requests().length, 0);
});

test("an in-flight greeting created after speech starts is cancelled", async (t) => {
  const b = await setup(t);
  b.session.greet("hello");
  b.event({ type: "input_audio_buffer.speech_started" });
  b.created("greeting");
  assert.deepEqual(b.sent.at(-1), { type: "response.cancel", response_id: "greeting" });
  b.done("greeting", [], "cancelled");
  b.event({ type: "input_audio_buffer.speech_stopped" });
  b.event({ type: "input_audio_buffer.committed", item_id: "user-1" });
  assert.equal(b.requests().length, 2);
  assert.deepEqual(b.requests()[1], { type: "response.create" }, "the caller's request replaces greeting instructions");
});

for (const codec of ["phone", "web"] as const) {
  test(`${codec} calls and custom greetings retain the role, speaking style, and tool restrictions`, async (t) => {
    const b = await setup(t, { request_connection: { execute: async () => "blocked" } }, codec);
    const update = b.sent.find((message) => message.type === "session.update");
    assert.ok(update?.session.type === "realtime");
    const instructions = update.session.instructions!;
    assert.ok(instructions.startsWith("You check store sales reports."));
    assert.ok(instructions.includes(VOICE_CALL_STYLE));
    assert.ok(instructions.includes("request_connection"));
    b.session.greet("Ask which store to check.");
    const greeting = b.requests()[0]?.response?.instructions;
    assert.ok(greeting);
    assert.ok(greeting.startsWith(instructions), "a response override must not discard the session's instructions");
    assert.ok(greeting.endsWith("Ask which store to check."));
  });
}
