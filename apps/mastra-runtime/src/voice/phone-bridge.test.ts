import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test, type TestContext } from "node:test";
import { OpenAIRealtimeWS } from "openai/realtime/ws";
import type { RealtimeClientEvent } from "openai/resources/realtime/realtime";
import type { WebSocket } from "ws";

import { attachTwilioBridge, openingPromptFor, type BridgeDeps, type PhoneStreamAuth } from "./bridges.js";
import { buildPhoneCallTools, type PhoneCallInfo } from "./call-tools.js";
import { parseTwilioFrame, transferCallTwiml, inboundCallTwiml } from "./twilio-protocol.js";
import type { TransferTarget } from "./transfer-targets.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const FRONT_DESK: TransferTarget = { name: "Front desk", number: "+81312345678" };

/** A stream that proved itself: what the server's token check returns for Twilio's own stream. */
const TWILIO_STREAM: PhoneStreamAuth = { verifyStart: () => ({ ok: true, agentSlug: "rosa" }) };

async function call(
  t: TestContext,
  overrides: Partial<BridgeDeps> = {},
  options: { auth?: PhoneStreamAuth; sendStart?: boolean; resolved?: string[] } = {},
) {
  // The realtime socket: records what the session sends the model.
  const rt = new EventEmitter() as EventEmitter & {
    socket: EventEmitter & { readyState: number };
    send: (event: RealtimeClientEvent) => void;
    close: () => void;
  };
  const toModel: RealtimeClientEvent[] = [];
  rt.socket = Object.assign(new EventEmitter(), { readyState: 1 });
  rt.send = (event) => { toModel.push(event); };
  rt.close = () => rt.socket.emit("close");
  let sessionsOpened = 0;
  t.mock.method(OpenAIRealtimeWS, "create", async () => {
    sessionsOpened += 1;
    return rt as unknown as OpenAIRealtimeWS;
  });

  // Twilio's media-stream socket: records what the bridge sends Twilio.
  const twilio = new EventEmitter() as EventEmitter & { send: (frame: string) => void; close: () => void };
  const toTwilio: Array<Record<string, unknown>> = [];
  let twilioClosed = false;
  twilio.send = (frame) => { toTwilio.push(JSON.parse(frame) as Record<string, unknown>); };
  twilio.close = () => { twilioClosed = true; };

  const offered: string[][] = [];
  const transfers: Array<{ call: PhoneCallInfo; target: TransferTarget; summary: string }> = [];
  attachTwilioBridge(twilio as unknown as WebSocket, {
    apiKey: "test-only",
    resolveAgent: (slug) => {
      options.resolved?.push(slug);
      return { slug: "rosa", instructions: "You are Receptionist Rosa." };
    },
    preparePhoneCall: ({ call: info, control }) => {
      const tools = buildPhoneCallTools({
        call: info,
        control,
        transferTargets: [FRONT_DESK],
        takeMessage: async () => {},
        handOff: () => {},
      });
      offered.push(Object.keys(tools).sort());
      return { tools, lanePolicy: "## On this phone call" };
    },
    transferCall: async (input) => {
      transfers.push(input);
    },
    ...overrides,
  }, options.auth ?? TWILIO_STREAM);

  const frame = (value: Record<string, unknown>) => twilio.emit("message", JSON.stringify(value));
  const start = (customParameters: Record<string, string> = { agentSlug: "rosa", from: "+819011112222" }) =>
    frame({ event: "start", streamSid: "MZ1", start: { callSid: "CA1", customParameters } });
  if (options.sendStart !== false) start();
  for (let i = 0; i < 5; i++) await tick();

  const modelEvent = (value: Record<string, unknown>) => rt.emit("event", value);
  /** The model finishes a response that calls `name`. */
  const modelCalls = async (name: string, args: Record<string, unknown>) => {
    modelEvent({ type: "response.created", response: { id: `r-${name}` } });
    modelEvent({
      type: "response.done",
      response: {
        id: `r-${name}`,
        status: "completed",
        output: [{ type: "function_call", status: "completed", call_id: `c-${name}`, name, arguments: JSON.stringify(args) }],
      },
    });
    for (let i = 0; i < 5; i++) await tick();
  };
  const replies = () => toModel.filter((event) => event.type === "response.create").length;
  const marks = () => toTwilio.filter((f) => f.event === "mark");
  return {
    frame, start, modelCalls, modelEvent, replies, marks, toTwilio, toModel, offered, transfers,
    closed: () => twilioClosed,
    sessionsOpened: () => sessionsOpened,
  };
}

// The stream socket is public: anyone can open it and send frames. These cover
// what stands between that and a realtime session on the computer's OpenAI key.

test("a stream without a valid token gets no session and is hung up", async (t) => {
  const seen: Array<Record<string, string>> = [];
  const c = await call(t, {}, {
    auth: {
      verifyStart: (parameters) => {
        seen.push(parameters);
        return { ok: false, reason: "token missing" };
      },
    },
  });
  assert.equal(c.sessionsOpened(), 0, "no realtime session for a stream that did not prove itself");
  assert.deepEqual(c.offered, [], "no tools prepared either");
  assert.equal(c.closed(), true);
  assert.deepEqual(seen, [{ agentSlug: "rosa", from: "+819011112222" }], "the check sees the frame's parameters");
});

test("the token names the agent; the frame's own agentSlug is ignored", async (t) => {
  // A stream holding a token for one agent must not be able to voice another
  // by writing a different slug in its `start` frame.
  const resolved: string[] = [];
  const c = await call(t, {}, { sendStart: false, resolved, auth: { verifyStart: () => ({ ok: true, agentSlug: "rosa" }) } });
  c.start({ agentSlug: "private-assistant", token: "t" });
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(resolved, ["rosa"]);
  assert.equal(c.sessionsOpened(), 1);
});

test("a second start frame does not open a second session", async (t) => {
  let checks = 0;
  const c = await call(t, {}, {
    auth: {
      verifyStart: () => {
        checks += 1;
        return { ok: true, agentSlug: "rosa" };
      },
    },
  });
  c.start();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(checks, 1);
  assert.equal(c.sessionsOpened(), 1);
});

test("audio sent before the stream proved itself is not held", async (t) => {
  const c = await call(t, {}, { sendStart: false });
  for (let i = 0; i < 50; i++) c.frame({ event: "media", streamSid: "MZ1", media: { payload: "AAAA" } });
  c.start();
  for (let i = 0; i < 5; i++) await tick();
  const appended = c.toModel.filter((event) => event.type === "input_audio_buffer.append");
  assert.equal(appended.length, 0, "nothing a stranger sent before `start` reaches the model");
});

test("a socket that never sends start is closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = await call(t, {}, { sendStart: false, auth: { ...TWILIO_STREAM, startTimeoutMs: 1_000 } });
  assert.equal(c.closed(), false);
  t.mock.timers.tick(999);
  assert.equal(c.closed(), false);
  t.mock.timers.tick(1);
  assert.equal(c.closed(), true);
  assert.equal(c.sessionsOpened(), 0);
});

test("the phone lane offers the fixed tools and the phone rules, never the agent's roster", async (t) => {
  const c = await call(t);
  assert.deepEqual(c.offered, [["end_call", "hand_off", "take_message", "transfer_call"]]);
  const update = c.toModel.find((event) => event.type === "session.update") as { session: { instructions: string; tools: Array<{ name: string }> } };
  assert.match(update.session.instructions, /## On this phone call/);
  assert.deepEqual(update.session.tools.map((tool) => tool.name).sort(), c.offered[0]);
});

test("end_call hangs up only once the goodbye has played, and asks the model for nothing more", async (t) => {
  const c = await call(t);
  const before = c.replies();
  await c.modelCalls("end_call", {});
  assert.equal(c.marks().length, 1, "a mark follows the goodbye audio");
  assert.equal(c.closed(), false, "still playing");
  assert.equal(c.replies(), before, "the tool result must not start a new sentence");
  c.frame({ event: "mark", streamSid: "MZ1", mark: { name: (c.marks()[0]!.mark as { name: string }).name } });
  await tick();
  assert.equal(c.closed(), true);
});

test("the caller talking over the goodbye does not clear it", async (t) => {
  const c = await call(t);
  await c.modelCalls("end_call", {});
  c.modelEvent({ type: "input_audio_buffer.speech_started" });
  assert.equal(c.toTwilio.some((f) => f.event === "clear"), false);
});

test("transfer_call redirects the call after playback, with the call's own SID", async (t) => {
  const c = await call(t);
  await c.modelCalls("transfer_call", { target: "Front desk", summary: "Tanaka, booking change" });
  assert.equal(c.transfers.length, 0, "not while the agent is still speaking");
  c.frame({ event: "mark", streamSid: "MZ1", mark: { name: (c.marks()[0]!.mark as { name: string }).name } });
  await tick();
  assert.equal(c.transfers.length, 1);
  assert.equal(c.transfers[0]!.call.callSid, "CA1");
  assert.equal(c.transfers[0]!.call.callerNumber, "+819011112222");
  assert.deepEqual(c.transfers[0]!.target, FRONT_DESK);
  assert.equal(c.closed(), false, "Twilio ends the stream itself once the transfer starts");
});

test("a transfer Twilio refuses gives the call back to the agent", async (t) => {
  const c = await call(t, {
    transferCall: async () => {
      throw new Error("geo permissions");
    },
  });
  const before = c.replies();
  await c.modelCalls("transfer_call", { target: "Front desk", summary: "x" });
  c.frame({ event: "mark", streamSid: "MZ1", mark: { name: (c.marks()[0]!.mark as { name: string }).name } });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(c.closed(), false);
  assert.equal(c.replies(), before + 1, "the agent apologizes and offers to take a message");
});

test("protocol: marks parse, transfers ring then report back, and a resumed call carries its context", () => {
  assert.deepEqual(parseTwilioFrame(JSON.stringify({ event: "mark", mark: { name: "m1" } })), { kind: "mark", name: "m1" });
  const transfer = transferCallTwiml({ number: "+81312345678", actionUrl: "https://rt.example/x/transfer-status" });
  assert.match(transfer, /<Dial timeout="20" action="https:\/\/rt\.example\/x\/transfer-status" method="POST"><Number>\+81312345678<\/Number><\/Dial>/);
  const resumed = inboundCallTwiml({
    streamUrl: "wss://rt.example/voice/twilio/stream",
    agentSlug: "rosa",
    streamToken: "tok",
    resume: { transferTarget: "Front desk", context: "Tanaka & co" },
  });
  assert.match(resumed, /name="resume" value="transfer_unanswered"/);
  assert.match(resumed, /name="context" value="Tanaka &amp; co"/);
  assert.match(
    openingPromptFor({ resume: "transfer_unanswered", transferTarget: "Front desk", context: "booking change" }),
    /Front desk, but nobody answered[\s\S]*booking change[\s\S]*take a message/,
  );
});
