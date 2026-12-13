import assert from "node:assert/strict";
import { test } from "node:test";

import {
  REQUEST_CHANNEL_SYSTEM_PROMPT,
  REQUEST_CHANNEL_TOOL_ID,
  requestChannelTool,
} from "./request-channel";
import { REQUEST_CONNECTION_SYSTEM_PROMPT } from "./request-connection";
import { AGENTOS_TURN_KEY, CONNECT_CARDS_CONTEXT_KEY, TurnBinding } from "../agentos-turns";

// Exercises the tool body directly (input, context) the way the agentic loop
// calls it. Pure — no network, no env: the tool only vouches for the card the
// web chat renders from its args.

function contextWith(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return { requestContext: { get: (key: string) => map.get(key) } } as never;
}

const CHAT_CONTEXT = { session_id: "s-1", user_id: "u-1", agent_slug: "mei" };

type ExecuteResult = {
  ok: boolean;
  platform?: string;
  agent_slug?: string;
  note: string;
};

async function run(input: unknown, context: unknown): Promise<ExecuteResult> {
  const execute = requestChannelTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<ExecuteResult>;
  return execute(input, context);
}

test("slack / lark on a chat run → ok, echoing platform + executing agent", async () => {
  for (const platform of ["slack", "lark"]) {
    const result = await run({ platform }, contextWith(CHAT_CONTEXT));
    assert.equal(result.ok, true);
    assert.equal(result.platform, platform);
    assert.equal(result.agent_slug, "mei");
    assert.match(result.note, /End your turn/);
  }
});

test("platform ids are matched case-insensitively", async () => {
  const result = await run({ platform: " Slack " }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, true);
  assert.equal(result.platform, "slack");
});

test("no agent identity → soft refusal", async () => {
  const result = await run(
    { platform: "slack" },
    contextWith({ session_id: "s-1", user_id: "u-1" }),
  );
  assert.equal(result.ok, false);
  assert.match(result.note, /agent identity/);
});

test("no session (channel/background run) → soft refusal pointing at the Channels tab", async () => {
  const result = await run({ platform: "lark" }, contextWith({ agent_slug: "mei" }));
  assert.equal(result.ok, false);
  assert.match(result.note, /Channels tab/);
});

test("phone (or voice) shows the card, as the web card's `voice` id", async () => {
  for (const platform of ["phone", "voice", "Phone"]) {
    const result = await run({ platform }, contextWith(CHAT_CONTEXT));
    assert.equal(result.ok, true, platform);
    assert.equal(result.platform, "voice");
    assert.match(result.note, /phone number setup card/);
  }
});

test("LINE / iMessage / Discord / WeChat / Teams → refused toward the Channels tab, not as unknown", async () => {
  for (const platform of ["line", "imessage", "discord", "wechat", "teams"]) {
    const result = await run({ platform }, contextWith(CHAT_CONTEXT));
    assert.equal(result.ok, false);
    assert.match(result.note, /Channels tab/);
    assert.doesNotMatch(result.note, /Unknown platform/);
  }
});

test("unknown platform → soft refusal naming the valid ids", async () => {
  const result = await run({ platform: "telegram" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, false);
  assert.match(result.note, /Unknown platform/);
  assert.match(result.note, /slack, lark/);
});

test("the two cards point at each other, so 'Lark' can't mean the wrong one", () => {
  // A channel is where people reach the agent; the lark lane is the agent's
  // own sign-in. Each prompt must name the other tool.
  assert.match(REQUEST_CHANNEL_SYSTEM_PROMPT, /request_connection/);
  assert.match(REQUEST_CONNECTION_SYSTEM_PROMPT, new RegExp(REQUEST_CHANNEL_TOOL_ID));
  assert.match(REQUEST_CHANNEL_SYSTEM_PROMPT, /END YOUR TURN/);
  assert.match(REQUEST_CHANNEL_SYSTEM_PROMPT, /\[Channel connected: …\]/);
});

test("LINE's refusal points an agent with LINE tools at the line connection card", async () => {
  const result = await run({ platform: "line" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, false);
  assert.match(result.note, /request_connection/);
  assert.match(result.note, /lane 'line'/);
  assert.match(REQUEST_CHANNEL_SYSTEM_PROMPT, /'line' lane/);
});

test("in a group that draws cards → ok, and the turn carries the request for its reply card", async () => {
  const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "mei", conversationKey: "group:g1" });
  const entries = new Map<string, unknown>([
    ["agent_slug", "mei"],
    ["user_id", "u-1"],
    [AGENTOS_TURN_KEY, binding],
    [CONNECT_CARDS_CONTEXT_KEY, "1"],
  ]);
  const context = { requestContext: { get: (key: string) => entries.get(key) } } as never;
  const result = await run({ platform: "phone", note: "so customers can call" }, context);
  assert.equal(result.ok, true);
  assert.equal(result.platform, "voice");
  assert.match(result.note, /under your reply/);
  assert.deepEqual(binding.requests, [{ kind: "channel", platform: "voice", note: "so customers can call" }]);

  // A platform the card cannot set up adds nothing.
  await run({ platform: "discord" }, context);
  assert.equal(binding.requests.length, 1);
});

test("in a conversation another app draws → the card, and nobody named who may finish it", async () => {
  const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "mei", conversationKey: "client:c1" });
  const entries = new Map<string, unknown>([
    ["agent_slug", "mei"],
    [AGENTOS_TURN_KEY, binding],
    [CONNECT_CARDS_CONTEXT_KEY, "1"],
    ["client_conversation_id", "conv-1"],
  ]);
  const result = await run({ platform: "slack" }, { requestContext: { get: (key: string) => entries.get(key) } } as never);
  assert.equal(result.ok, true);
  assert.match(result.note, /don't say who can complete it/);
  assert.doesNotMatch(result.note, /only someone who can edit you/);
  assert.deepEqual(binding.requests, [{ kind: "channel", platform: "slack", note: null }]);
});

test("an Agent OS turn whose app does not draw cards refuses", async () => {
  const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "mei", conversationKey: "group:g1" });
  const entries = new Map<string, unknown>([["agent_slug", "mei"], ["user_id", "u-1"], [AGENTOS_TURN_KEY, binding]]);
  const result = await run({ platform: "slack" }, { requestContext: { get: (key: string) => entries.get(key) } } as never);
  assert.equal(result.ok, false);
  assert.deepEqual(binding.requests, []);
});
