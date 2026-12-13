import assert from "node:assert/strict";
import { test } from "node:test";

import { callerOriginTools, isCallerOriginRun } from "../caller-origin.js";
import {
  buildPhoneCallTools,
  phoneCallPolicy,
  type CallMessage,
  type HandOffRequest,
  type PhoneCallControl,
} from "./call-tools.js";
import { extractJsonSchema } from "./realtime-session.js";
import { selectVoiceTools } from "./tool-policy.js";
import {
  decodeTransferTargets,
  findTransferTarget,
  parseTransferTargets,
  TransferTargetsError,
} from "./transfer-targets.js";

type Exec = (input: unknown, options?: unknown) => Promise<unknown>;

function harness(transferTargets = [{ name: "Front desk", number: "+81312345678" }], callSid: string | null = "CA1") {
  const events: string[] = [];
  const messages: CallMessage[] = [];
  const handOffs: HandOffRequest[] = [];
  const control: PhoneCallControl = {
    hangUpAfterPlayback: () => events.push("hangup"),
    transferAfterPlayback: (target, summary) => events.push(`transfer:${target.number}:${summary}`),
  };
  const tools = buildPhoneCallTools({
    call: { agentSlug: "rosa", callSid, direction: "inbound", callerNumber: "+819011112222" },
    control,
    transferTargets,
    takeMessage: async (message) => {
      messages.push(message);
    },
    handOff: (request) => handOffs.push(request),
  });
  const run = (id: string, input: unknown) => (tools[id]!.execute as Exec)(input, {});
  return { tools, events, messages, handOffs, run };
}

test("a phone call offers exactly the four call tools, none of them withheld by the voice policy", () => {
  const { tools } = harness();
  assert.deepEqual(Object.keys(tools).sort(), ["end_call", "hand_off", "take_message", "transfer_call"]);
  // A call tool that declared approval would silently vanish from every call.
  assert.deepEqual(selectVoiceTools(tools).withheld, []);
});

test("no transfer list (or no call SID) means no transfer_call to fail at mid-call", () => {
  assert.equal("transfer_call" in harness([]).tools, false);
  assert.equal("transfer_call" in harness(undefined, null).tools, false);
});

test("transfer_call only offers the owner's names, never a number", () => {
  const { tools } = harness([
    { name: "Front desk", number: "+81312345678" },
    { name: "Sato (bookings)", number: "+81398765432" },
  ]);
  const schema = extractJsonSchema(tools.transfer_call!);
  const target = (schema.properties as Record<string, { enum?: string[] }>).target;
  assert.deepEqual(target?.enum, ["Front desk", "Sato (bookings)"]);
});

test("transfer_call hands the listed target's number to the bridge", async () => {
  const h = harness();
  await h.run("transfer_call", { target: "Front desk", summary: "Tanaka, moving a booking" });
  assert.deepEqual(h.events, ["transfer:+81312345678:Tanaka, moving a booking"]);
});

test("end_call asks the bridge to hang up after playback", async () => {
  const h = harness();
  await h.run("end_call", {});
  assert.deepEqual(h.events, ["hangup"]);
});

test("take_message attaches Twilio's caller ID, not a number the model heard", async () => {
  const h = harness();
  await h.run("take_message", { caller_name: " Tanaka ", reason: "Move Friday to Saturday", urgency: "urgent" });
  assert.deepEqual(h.messages, [
    { callerName: "Tanaka", callerIdNumber: "+819011112222", reason: "Move Friday to Saturday", urgency: "urgent" },
  ]);
});

test("hand_off only queues — the work starts after the call", async () => {
  const h = harness();
  const result = await h.run("hand_off", { task: "Check Saturday 7pm", told_caller: "We'll call back today", urgency: "normal" });
  assert.deepEqual(h.handOffs, [{ task: "Check Saturday 7pm", toldCaller: "We'll call back today", urgency: "normal" }]);
  assert.deepEqual(result, { queued: true, startsWhen: "the call ends" });
});

test("the phone policy names the transfer targets and carries the guide", () => {
  const policy = phoneCallPolicy({
    transferTargets: [{ name: "Front desk", number: "+81312345678" }],
    guide: "Open 11:00–22:00, closed Tuesdays.",
  });
  assert.match(policy, /transfer the caller to: Front desk/);
  assert.match(policy, /## Reception guide[\s\S]*closed Tuesdays/);
  assert.doesNotMatch(policy, /\+81312345678/, "the model never needs the number itself");
  assert.match(phoneCallPolicy({ transferTargets: [] }), /take a message instead/);
});

test("transfer targets are validated whole, and a corrupt stored list reads as none", () => {
  assert.deepEqual(parseTransferTargets([{ name: " Front desk ", number: "+81 3-1234-5678" }]), [
    { name: "Front desk", number: "+81312345678" },
  ]);
  assert.throws(() => parseTransferTargets([{ name: "x", number: "03-1234-5678" }]), TransferTargetsError);
  assert.throws(
    () => parseTransferTargets([{ name: "A", number: "+81312345678" }, { name: "a", number: "+81312345679" }]),
    /listed twice/,
  );
  assert.deepEqual(decodeTransferTargets("{not json"), []);
  assert.equal(findTransferTarget([{ name: "Front desk", number: "+1" }], "front DESK")?.number, "+1");
});

test("a caller-origin run gates everything but reads and team-only writes", () => {
  assert.equal(isCallerOriginRun({ call_origin: "phone" }), true);
  assert.equal(isCallerOriginRun({ get: (key: string) => (key === "call_origin" ? "phone" : undefined) }), true);
  assert.equal(isCallerOriginRun({}), false);
  for (const gated of [
    "mastra_workspace_execute_command",
    "mastra_workspace_write_file",
    "send_email",
    "line_push",
    "browser_upload",
    "project_upsert",
    "agent_update",
    "some_mcp_tool",
  ]) {
    assert.equal(Object.keys(callerOriginTools({ [gated]: {} }, { call_origin: "phone" })).length, 0, gated);
  }
  for (const free of ["mastra_workspace_read_file", "exa_web_search", "table_row_add", "group_post", "agent_run"]) {
    assert.equal(Object.keys(callerOriginTools({ [free]: {} }, { call_origin: "phone" })).length, 1, free);
  }
});

test("a call can leave at most three messages and three hand-offs", async () => {
  const h = harness();
  for (let i = 0; i < 3; i++) {
    await h.run("take_message", { reason: `m${i}`, urgency: "low" });
    await h.run("hand_off", { task: `t${i}`, told_caller: "later", urgency: "low" });
  }
  await assert.rejects(() => h.run("take_message", { reason: "m3", urgency: "low" }));
  await assert.rejects(() => h.run("hand_off", { task: "t3", told_caller: "later", urgency: "low" }), /combine/);
  assert.equal(h.messages.length, 3);
  assert.equal(h.handOffs.length, 3);
});
