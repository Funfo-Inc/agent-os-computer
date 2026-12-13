import assert from "node:assert/strict";
import { test } from "node:test";

import { AGENTOS_TURN_KEY, CONNECT_CARDS_CONTEXT_KEY, MAX_TURN_REQUESTS, TurnBinding } from "../agentos-turns";
import { connectionLaneIdsForTools } from "./auth-requirements";
import { requestConnectionTool } from "./request-connection";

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
  lane?: string;
  agent_slug?: string;
  note: string;
};

async function run(input: unknown, context: unknown): Promise<ExecuteResult> {
  const execute = requestConnectionTool.execute as unknown as (
    input: unknown,
    context: unknown,
  ) => Promise<ExecuteResult>;
  return execute(input, context);
}

test("valid lane on a chat run → ok, echoing lane + executing agent", async () => {
  const result = await run({ lane: "gws" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, true);
  assert.equal(result.lane, "gws");
  assert.equal(result.agent_slug, "mei");
  assert.match(result.note, /End your turn/);
});

test("no agent identity → soft refusal", async () => {
  const result = await run(
    { lane: "gws" },
    contextWith({ session_id: "s-1", user_id: "u-1" }),
  );
  assert.equal(result.ok, false);
  assert.match(result.note, /agent identity/);
});

test("no session_id (channel/system run) → soft refusal pointing at the Connections tab", async () => {
  const result = await run(
    { lane: "gws" },
    contextWith({ user_id: "u-1", agent_slug: "mei" }),
  );
  assert.equal(result.ok, false);
  assert.match(result.note, /Connections tab/);
});

test("unknown lane → soft refusal naming the valid ids", async () => {
  const result = await run({ lane: "notion" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, false);
  assert.match(result.note, /gws/);
  assert.match(result.note, /funfo-pos/);
  assert.match(result.note, /slack/);
});

test("slack is a card lane — the agent's own sign-in to the user's Slack", async () => {
  const result = await run({ lane: "slack" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, true);
  assert.equal(result.lane, "slack");
  assert.match(result.note, /Slack connect card/);
});

test("browser-credential → refused toward browser_request_signin (its own card)", async () => {
  const result = await run({ lane: "browser-credential" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, false);
  assert.match(result.note, /browser_request_signin/);
});

// --- connectionLaneIdsForTools (the auto-attach condition) -------------------

test("lane derivation: connection-kind tools imply their lane, deduped", () => {
  assert.deepEqual(
    connectionLaneIdsForTools(["gbp_list_reviews", "gbp_reply_review", "gws_pull_token"]),
    ["gbp", "gws"],
  );
});

test("lane derivation: the exa research pair counts (secret-kind, lane-marked)", () => {
  assert.deepEqual(connectionLaneIdsForTools(["exa_get_contents", "exa_agent_run"]), ["exa"]);
  // Search alone is deliberately laneless (mirrors the control-plane registry).
  assert.deepEqual(connectionLaneIdsForTools(["exa_web_search"]), []);
});

test("lane derivation: lane-less tools imply nothing", () => {
  assert.deepEqual(connectionLaneIdsForTools(["write_todos", "show_qr", "browser_fill_secret"]), []);
  assert.deepEqual(connectionLaneIdsForTools([]), []);
  assert.deepEqual(connectionLaneIdsForTools(null), []);
});

test("line is a card lane: the LINE Official Account the agent runs, and every line tool rides it", async () => {
  const result = await run({ lane: "line" }, contextWith(CHAT_CONTEXT));
  assert.equal(result.ok, true);
  assert.equal(result.lane, "line");
  assert.match(result.note, /LINE connect card/);
  // An agent carrying only LINE tools (LINE りん) gets the card tool attached.
  assert.deepEqual(
    connectionLaneIdsForTools([
      "line_followers",
      "line_push",
      "line_notify",
      "line_rich_menu",
      "line_stats",
      "line_reply_buttons",
    ]),
    ["line"],
  );
});

// An Agent OS group draws the card under the agent's reply. A group message
// carries no tool calls, so the turn itself has to remember what was asked.

function groupTurn(extra: Record<string, unknown> = {}) {
  const binding = new TurnBinding({ turnId: "turn-1", agentSlug: "mei", conversationKey: "group:g1" });
  const entries = new Map<string, unknown>([
    ["agent_slug", "mei"],
    ["user_id", "u-1"],
    [AGENTOS_TURN_KEY, binding],
    [CONNECT_CARDS_CONTEXT_KEY, "1"],
    ...Object.entries(extra),
  ]);
  return { binding, context: { requestContext: { get: (key: string) => entries.get(key) } } as never };
}

test("in a group that draws cards → ok, and the turn carries the request for its reply card", async () => {
  const { binding, context } = groupTurn();
  const result = await run({ lane: "gws", note: "  to read the calendar  " }, context);
  assert.equal(result.ok, true);
  assert.equal(result.agent_slug, "mei");
  assert.match(result.note, /under your reply/);
  assert.match(result.note, /only someone who manages you/);
  assert.deepEqual(binding.requests, [{ kind: "connection", lane: "gws", note: "to read the calendar" }]);
});

// A conversation in another app (the client API): those people have no Agent
// OS account, and their app says how a card is finished. The first real run
// had the agent tell them only an agent manager could complete it.
test("in a conversation another app draws → the card, and nobody named who may finish it", async () => {
  const { binding, context } = groupTurn({ user_id: undefined, client_conversation_id: "conv-1" });
  const result = await run({ lane: "github" }, context);
  assert.equal(result.ok, true);
  assert.match(result.note, /under your reply/);
  assert.match(result.note, /don't say who can complete it/);
  assert.match(result.note, /\[Connected: …\]/);
  assert.doesNotMatch(result.note, /only someone who manages you/);
  assert.deepEqual(binding.requests, [{ kind: "connection", lane: "github", note: null }]);
});

test("asking twice for the same lane is one card; a refused lane adds none", async () => {
  const { binding, context } = groupTurn();
  await run({ lane: "gws" }, context);
  await run({ lane: "gws", note: "again" }, context);
  await run({ lane: "browser-credential" }, context);
  await run({ lane: "nope" }, context);
  assert.deepEqual(binding.requests, [{ kind: "connection", lane: "gws", note: "again" }]);
});

test("a turn stops adding cards past its cap, and says so", async () => {
  const { binding, context } = groupTurn();
  for (let index = 0; index < MAX_TURN_REQUESTS; index += 1) {
    binding.addRequest({ kind: "channel", platform: `p${index}`, note: null });
  }
  const result = await run({ lane: "gws" }, context);
  assert.equal(result.ok, false);
  assert.match(result.note, /End your turn/);
  assert.equal(binding.requests.length, MAX_TURN_REQUESTS);
});

test("an Agent OS turn whose app does not draw cards refuses, as a chat channel does", async () => {
  const { binding, context } = groupTurn({ [CONNECT_CARDS_CONTEXT_KEY]: undefined });
  const result = await run({ lane: "gws" }, context);
  assert.equal(result.ok, false);
  assert.match(result.note, /Connections tab/);
  assert.deepEqual(binding.requests, []);
});
