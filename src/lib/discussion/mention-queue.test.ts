import assert from "node:assert/strict";
import { test } from "node:test";
import type { DiscussionRunRequestBase } from "./agent-runs";
import {
  advancedQueue,
  MENTION_QUEUE_KEY,
  pendingRepliesFor,
  queuedAgents,
  queueMetadata,
  reviveQueue,
  sequenceRequests,
} from "./mention-queue";

type GroupRequest = DiscussionRunRequestBase & {
  channel: { id: string; slug: string; purpose: string | null };
  onboarding?: { step: string };
};

const admin = { client: "at send" } as unknown as DiscussionRunRequestBase["admin"];
const laterAdmin = { client: "at hand-on" } as unknown as DiscussionRunRequestBase["admin"];
const agents = ["ada", "bob", "cy", "dee"].map((slug) => ({ id: `${slug}-id`, slug, name: slug.toUpperCase() }));

function requests(): GroupRequest[] {
  return agents.map((agent) => ({
    admin,
    tenantId: "tenant",
    message: { id: "message", body: "<@a:ada|ADA> <@a:bob|BOB> thoughts?", created_at: "2026-09-29T00:00:00.000Z" },
    threadRootId: "message",
    replyParentId: null,
    agent,
    requestedByUserId: "user",
    requestedByEmail: null,
    requestedByName: "Wei",
    locale: "ja",
    names: new Map([["user:user", "Wei"], ["agent:ada", "ADA"]]),
    channel: { id: "group", slug: "general", purpose: null },
    // Peers leave the agent itself out, so they differ per agent.
    peers: agents.filter((peer) => peer.slug !== agent.slug),
  }));
}

test("requests are numbered in mention order and told the order when there are several", () => {
  const sequenced = sequenceRequests(requests());
  assert.deepEqual(sequenced.map((request) => request.queuePosition), [0, 1, 2, 3]);
  for (const request of sequenced) assert.deepEqual(request.mentionOrder, ["ADA", "BOB", "CY", "DEE"]);
  const [alone] = sequenceRequests(requests().slice(0, 1));
  assert.equal(alone!.queuePosition, 0);
  assert.equal(alone!.mentionOrder, undefined, "a single agent has nobody to share the order with");
});

test("only the working agent's row carries the queue, and nothing when nobody waits", () => {
  const [first, ...rest] = sequenceRequests(requests());
  assert.equal(queueMetadata(first!, []), null);
  const stored = queueMetadata(first!, rest) as Record<string, unknown>;
  const base = stored.base as Record<string, unknown>;
  // The database client is recreated at hand-on; agent and peers are per entry.
  for (const key of ["admin", "agent", "peers"]) assert.ok(!(key in base), key);
  assert.deepEqual(base.names, [["user:user", "Wei"], ["agent:ada", "ADA"]]);
  assert.deepEqual(JSON.parse(JSON.stringify(stored)), stored, "stored as plain JSON");
  assert.deepEqual(queuedAgents(stored), agents.slice(1));
});

test("the next agents are revived whole, numbered after the run that carried them", () => {
  const [first, ...rest] = sequenceRequests(requests());
  const next = reviveQueue<GroupRequest>(queueMetadata(first!, rest), laterAdmin);
  assert.equal(next.length, 3);
  next.forEach((request, index) => {
    const original = rest[index]!;
    assert.equal(request.admin, laterAdmin);
    assert.ok(request.names instanceof Map);
    assert.deepEqual([...request.names], [...original.names]);
    assert.equal(request.queuePosition, index + 1);
    assert.deepEqual(
      { ...request, admin: null, names: null },
      { ...original, admin: null, names: null },
    );
  });

  // The next run carries the rest the same way: positions keep counting.
  const [second, ...after] = next;
  const third = reviveQueue<GroupRequest>(queueMetadata(second!, after), laterAdmin);
  assert.deepEqual(third.map((request) => [request.agent.slug, request.queuePosition]), [["cy", 2], ["dee", 3]]);
  assert.deepEqual(third[0]!.peers, agents.filter((peer) => peer.slug !== "cy"));
});

test("a queue is handed on once", () => {
  const [first, ...rest] = sequenceRequests(requests());
  const stored = queueMetadata(first!, rest);
  const handedOn = advancedQueue(stored, "2026-09-29T00:05:00.000Z");
  assert.deepEqual(reviveQueue(handedOn, laterAdmin), []);
  assert.deepEqual(queuedAgents(handedOn), []);
  assert.equal(advancedQueue(null, "2026-09-29T00:05:00.000Z"), null);
});

test("unreadable metadata means nobody is waiting", () => {
  for (const value of [undefined, null, "queue", [], {}, { base: {}, next: [] }, { base: { names: [] }, next: "x" }]) {
    assert.deepEqual(queuedAgents(value), [], JSON.stringify(value));
    assert.deepEqual(reviveQueue(value, laterAdmin), [], JSON.stringify(value));
  }
  // A malformed entry is dropped; the rest of the queue survives.
  const [first, ...rest] = sequenceRequests(requests());
  const stored = queueMetadata(first!, rest) as { next: unknown[] };
  stored.next.splice(1, 0, { agent: { id: 1 } }, "junk");
  assert.deepEqual(queuedAgents(stored).map((agent) => agent.slug), ["bob", "cy", "dee"]);
});

test("a discussion shows the working agent, then the ones waiting behind it, where the answer will land", () => {
  const [first, ...rest] = sequenceRequests(requests());
  const pending = pendingRepliesFor(
    [
      {
        id: "run-1",
        agent_id: "ada-id",
        status: "running",
        progress: "Reading the group",
        metadata: {
          feed_channel: { reply_parent_id: "thread-1" },
          [MENTION_QUEUE_KEY]: queueMetadata(first!, rest),
        },
      },
      { id: "run-2", agent_id: "solo-id", status: "queued", metadata: { feed_channel: {} } },
    ],
    "feed_channel",
  );
  assert.deepEqual(pending, [
    { runId: "run-1", agentId: "ada-id", status: "running", progress: "Reading the group", threadRootId: "thread-1" },
    { runId: "run-1:next:0", agentId: "bob-id", status: "waiting", progress: null, threadRootId: "thread-1" },
    { runId: "run-1:next:1", agentId: "cy-id", status: "waiting", progress: null, threadRootId: "thread-1" },
    { runId: "run-1:next:2", agentId: "dee-id", status: "waiting", progress: null, threadRootId: "thread-1" },
    { runId: "run-2", agentId: "solo-id", status: "queued", progress: null, threadRootId: null },
  ]);
  // Once handed on, the finished run no longer vouches for anyone.
  const handedOn = pendingRepliesFor(
    [{
      id: "run-1",
      agent_id: "ada-id",
      status: "running",
      metadata: { [MENTION_QUEUE_KEY]: advancedQueue(queueMetadata(first!, rest), "now") },
    }],
    "feed_channel",
  );
  assert.equal(handedOn.length, 1);
});
