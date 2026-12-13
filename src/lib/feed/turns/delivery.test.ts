import assert from "node:assert/strict";
import { test } from "node:test";

import { turnFailureBody, turnFailureKind } from "./copy";
import {
  ACCESS_ERROR_PREFIX,
  classifyDeliveryResponse,
  groupConversationKey,
  turnDeliveryBody,
  UNSUPPORTED_ERROR,
  type TurnPrompt,
} from "./delivery";
import { runtimeRefSupportsTurns, usesTurnEngine } from "./engine";
import { pendingRepliesForTurns } from "./pending";
import type { TurnDelivery } from "./types";

function delivery(status: "ready" | "working", attempts: number, redeliveries = 0): TurnDelivery {
  return {
    turn: {
      id: "turn-1",
      tenant_id: "tenant-1",
      surface: "group",
      conversation_key: "group:group-1",
      project_id: null,
      anchor_kind: null,
      anchor_ref: null,
      ticket_id: null,
      client_conversation_id: null,
      mention_depth: 0,
      channel_id: "group-1",
      agent_id: "agent-1",
      agent_slug: "ada",
      status,
      trigger_message_id: "m1",
      after_turn_id: null,
      attempts,
      redeliveries,
      reply_message_id: null,
      last_error: null,
      requested_by: "user-1",
      locale: "ja",
      created_at: "2026-10-21T00:00:00Z",
      delivered_at: null,
      first_frame_at: null,
      completed_at: null,
      inputs: [],
    },
    channel: { id: "group-1", slug: "ops", name: "Ops", visibility: "members" },
    conversation: {
      surface: "group",
      key: "group:group-1",
      channel_id: "group-1",
      project_id: null,
      anchor_kind: null,
      anchor_ref: null,
      ticket_id: null,
      client_conversation_id: null,
    },

    inputs: [
      {
        id: "m1",
        parent_id: null,
        author_id: "user-1",
        agent_id: null,
        body: "<@a:ada|Ada> please read <file:11111111-1111-4111-8111-111111111111|q3.pdf>",
        status: "complete",
        card: null,
        turn_id: null,
        seq: 4,
        reactions: {},
        created_at: "2026-10-21T00:00:00Z",
        updated_at: "2026-10-21T00:00:00Z",
      },
    ],
  };
}

const names = new Map([
  ["user:user-1", "Wei"],
  ["agent:ada", "Ada"],
]);

const prompt: TurnPrompt = {
  conversation: { key: groupConversationKey("group-1"), surface: "group", id: "group-1", title: "#ops" },
  memory: { thread: "session-1", resource: "feed_channel:group-1" },
  asker: { id: "user-1", name: "Wei", email: "wei@example.com" },
  requestContext: { user_id: "user-1", trigger_kind: "feed_channel" },
  instructions: "You were mentioned in #ops.",
  context: null,
};

test("a start tells the agent who asked, in readable text, and counts the attempt", () => {
  const body = turnDeliveryBody(delivery("ready", 0), names, prompt);
  assert.equal(body.type, "turn.deliver");
  assert.equal(body.conversation.key, "group:group-1", "the adapter keys its thread by conversation, not by table");
  assert.deepEqual(body.memory, prompt.memory);
  assert.equal(body.turn.attempt, 1);
  assert.equal(body.turn.joinsRunningTurn, false);
  assert.equal(body.turn.redelivery, false);
  assert.deepEqual(body.messages[0].author, { kind: "person", id: "user-1", name: "Wei" });
  assert.match(body.messages[0].text, /^@Ada please read/);
  assert.doesNotMatch(body.messages[0].text, /<file:/, "file tokens become something the agent can use");
  assert.equal(body.messages[0].body, delivery("ready", 0).inputs[0].body, "the raw body travels too");
});

test("a turn always names the folder its files go in", () => {
  // A conversation the old engine answered in keeps that thread's folder.
  const legacy = { ...prompt, requestContext: { ...prompt.requestContext, session_id: "session-1" } };
  assert.deepEqual(turnDeliveryBody(delivery("ready", 0), names, legacy).requestContext, legacy.requestContext);

  // One that began on the turn engine has no thread: without a conversation
  // named, the agent computer opens no folder and refuses every file saved.
  const fresh = turnDeliveryBody(delivery("ready", 0), names, { ...prompt, memory: { ...prompt.memory, thread: null } });
  assert.equal(fresh.requestContext.session_id, undefined);
  assert.equal(fresh.requestContext.workspace_conversation, "group:group-1");
  assert.equal(fresh.requestContext.user_id, "user-1", "the rest of the context travels unchanged");
  assert.equal(prompt.requestContext.workspace_conversation, undefined, "the prompt it was given is not changed");

  // A project discussion and a ticket get theirs the same way.
  for (const key of ["artifact:p1:page:ded570ab", "topic:t1", "ticket:k1"]) {
    const body = turnDeliveryBody(delivery("ready", 0), names, {
      ...prompt,
      conversation: { ...prompt.conversation, key, surface: "project" },
    });
    assert.equal(body.requestContext.workspace_conversation, key);
  }
});

test("a follow-up for a running turn is marked as a redirect, not a new attempt", () => {
  const body = turnDeliveryBody(delivery("working", 1), names, prompt);
  assert.equal(body.turn.joinsRunningTurn, true);
  assert.equal(body.turn.attempt, 1);
  assert.equal(turnDeliveryBody(delivery("ready", 1, 1), names, prompt).turn.redelivery, true);
});

test("delivery answers: old images fail at once, transient trouble retries", () => {
  assert.deepEqual(classifyDeliveryResponse(202, ""), { ok: true });
  assert.deepEqual(classifyDeliveryResponse(404, "Not Found"), { ok: false, error: UNSUPPORTED_ERROR, retryable: false });
  assert.equal((classifyDeliveryResponse(401, "") as { retryable: boolean }).retryable, false);
  assert.equal((classifyDeliveryResponse(410, "agent missing") as { retryable: boolean }).retryable, false);
  assert.equal((classifyDeliveryResponse(409, "turn has ended") as { retryable: boolean }).retryable, true);
  assert.equal((classifyDeliveryResponse(503, "asleep") as { retryable: boolean }).retryable, true);
  assert.equal((classifyDeliveryResponse(500, "x".repeat(1000)) as { error: string }).error.length < 400, true);
});

test("a failed turn's note says what happened, in the asker's language", () => {
  assert.equal(turnFailureKind(UNSUPPORTED_ERROR), "unsupported");
  assert.equal(turnFailureKind("agent computer answered 503"), "unreachable");
  assert.equal(turnFailureKind(`${ACCESS_ERROR_PREFIX}the agent is no longer in this group`), "access");
  assert.match(turnFailureBody("access", "en", "Ada"), /^Ada didn't answer: access to this conversation changed/);
  assert.match(turnFailureBody("unsupported", "en", "Ada"), /^Ada can't answer here yet/);
  assert.match(turnFailureBody("lost", "ja", "Ada"), /^Ada が返信を終える前に/);
  assert.match(turnFailureBody("unreachable", "zh-CN", "Ada"), /^无法连接到 Ada/);
});

test("a group uses the turn engine unless it is switched back, and only on an agent computer with the adapter", () => {
  assert.equal(usesTurnEngine({ agent_engine: "turns" }), true);
  assert.equal(usesTurnEngine({ agent_engine: "legacy" }), false);
  assert.equal(runtimeRefSupportsTurns("ghcr.io/example/mastra-runtime:0.167.0-abc1234"), true);
  assert.equal(runtimeRefSupportsTurns("ghcr.io/example/mastra-runtime:0.166.0-88e5649"), false, "0.163.0-0.166.0 shipped without the adapter");
  assert.equal(runtimeRefSupportsTurns("ghcr.io/example/mastra-runtime:0.170.2"), true);
  assert.equal(runtimeRefSupportsTurns("ghcr.io/example/mastra-runtime:0.162.0-68289719"), false);
  assert.equal(runtimeRefSupportsTurns(null), false, "an unknown image counts as not ready");
});

test("live turns render as the group's existing waiting / typing rows", () => {
  assert.deepEqual(
    pendingRepliesForTurns([
      { id: "t1", agent_id: "a1", status: "working", threadRootId: null },
      { id: "t2", agent_id: "a2", status: "queued", threadRootId: "root-1" },
      { id: "t3", agent_id: "a3", status: "delivered", threadRootId: null },
    ]).map((reply) => [reply.runId, reply.status, reply.threadRootId]),
    [
      ["t1", "running", null],
      ["t2", "waiting", "root-1"],
      ["t3", "queued", null],
    ],
  );
});
