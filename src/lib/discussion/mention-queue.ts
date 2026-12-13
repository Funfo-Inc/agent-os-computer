import type { DiscussionMentionAgent, DiscussionRunRequestBase } from "@/lib/discussion/agent-runs";
import type { Json } from "@/lib/supabase/types";

/**
 * Agents `@`-mentioned together answer one at a time, in the order they were
 * mentioned (`agent-runs.ts`).
 *
 * Starting them all at once had two costs. Each agent's kickoff prompt was
 * built from the discussion as it stood when the message was sent, so they
 * answered blind to one another and often said the same thing. And the agent
 * computer runs only a few background runs at a time: past that, a run waits
 * for a slot and fails after two minutes, so a wide mention lost its tail.
 * One at a time, each agent reads the replies before its own, and a message
 * holds one slot however many agents it names.
 *
 * Only the agent that is working has a run row. Everyone after it rides on
 * that row's metadata under {@link MENTION_QUEUE_KEY}: a waiting agent can't
 * be a `queued` row of its own, because a queued row the agent computer has
 * never heard of is reaped as "never handed off" after ten minutes
 * (`background-runs-reconcile.ts`), and a long queue outlives that. When the
 * working run is reconciled, the engine revives the next request from here.
 *
 * Pure: no database, no runtime, so the stored shape is unit-tested.
 */

/** Metadata key on the working run's row that carries the agents after it. */
export const MENTION_QUEUE_KEY = "mention_queue";

type QueuedAgent = { agent: DiscussionMentionAgent; peers: DiscussionMentionAgent[] | null };

type StoredQueue = {
  /** The shared request, minus the database client, agent and peers. */
  base: Record<string, unknown> & { names: [string, string][] };
  next: QueuedAgent[];
  /** Set once the next agent has been started, so it is started only once. */
  advanced_at?: string;
};

/** Number each request and tell every agent the order it answers in. */
export function sequenceRequests<T extends DiscussionRunRequestBase>(requests: readonly T[]): T[] {
  const order = requests.length > 1 ? requests.map((request) => request.agent.name) : undefined;
  return requests.map((request, index) => ({ ...request, queuePosition: index, mentionOrder: order }));
}

/**
 * What the row of `request` carries for the agents after it, or null when
 * nobody waits. The shared request is stored once: the requests of one message
 * differ only in the agent and its peers (a peer list leaves the agent out).
 */
export function queueMetadata(
  request: DiscussionRunRequestBase,
  rest: readonly DiscussionRunRequestBase[],
): Json | null {
  if (rest.length === 0) return null;
  const base: StoredQueue["base"] = { ...request, names: [...request.names.entries()] };
  // The database client is recreated on revival; agent and peers are per entry.
  delete base.admin;
  delete base.agent;
  delete base.peers;
  const queue: StoredQueue = {
    base,
    next: rest.map((entry) => ({ agent: entry.agent, peers: entry.peers ?? null })),
  };
  // A JSON round trip drops `undefined` fields the column would refuse.
  return JSON.parse(JSON.stringify(queue)) as Json;
}

/** The agents still waiting behind a run, in answer order. Empty once advanced. */
export function queuedAgents(value: unknown): DiscussionMentionAgent[] {
  const queue = storedQueue(value);
  return queue && !queue.advanced_at ? queue.next.map((entry) => entry.agent) : [];
}

/** The same queue, marked as handed on. */
export function advancedQueue(value: unknown, at: string): Json | null {
  const queue = storedQueue(value);
  return queue ? ({ ...queue, advanced_at: at } as unknown as Json) : null;
}

/**
 * The requests for the agents after a finished run, next one first, each
 * numbered after the run that carried them. Empty when there is nobody left
 * or the queue was already handed on.
 */
export function reviveQueue<T extends DiscussionRunRequestBase>(value: unknown, admin: T["admin"]): T[] {
  const queue = storedQueue(value);
  if (!queue || queue.advanced_at) return [];
  const { names, ...base } = queue.base;
  const position = typeof base.queuePosition === "number" ? base.queuePosition : 0;
  return queue.next.map(
    (entry, index) =>
      ({
        ...base,
        admin,
        names: new Map(names),
        agent: entry.agent,
        peers: entry.peers ?? undefined,
        queuePosition: position + 1 + index,
      }) as unknown as T,
  );
}

/** A reply a discussion is waiting on, as the three discussion routes return it. */
export type PendingReply = {
  runId: string;
  agentId: string | null;
  /** The run's status, or `waiting` for an agent queued behind it. */
  status: string;
  progress: string | null;
  /** Thread the reply will land in, so the UI can show the indicator in place. */
  threadRootId: string | null;
};

/**
 * Every reply a discussion is waiting on: each working run, then the agents
 * queued behind it. The indicator belongs where the answer will land, not
 * where the mention was typed — `reply_parent_id` is null for channel-level
 * ones — and a queued agent answers in the same place as the run it waits on.
 */
export function pendingRepliesFor(
  runs: ReadonlyArray<{
    id: string;
    agent_id: string | null;
    status: string;
    progress?: string | null;
    metadata: unknown;
  }>,
  metadataKey: string,
): PendingReply[] {
  return runs.flatMap((run) => {
    const metadata = record(run.metadata);
    const replyParentId = record(metadata[metadataKey]).reply_parent_id;
    const threadRootId = typeof replyParentId === "string" ? replyParentId : null;
    return [
      {
        runId: run.id,
        agentId: run.agent_id,
        status: run.status,
        progress: run.progress ?? null,
        threadRootId,
      },
      ...queuedAgents(metadata[MENTION_QUEUE_KEY]).map((agent, index) => ({
        runId: `${run.id}:next:${index}`,
        agentId: agent.id,
        status: "waiting",
        progress: null,
        threadRootId,
      })),
    ];
  });
}

function storedQueue(value: unknown): StoredQueue | null {
  const queue = record(value);
  const base = record(queue.base);
  if (!Array.isArray(base.names) || !Array.isArray(queue.next)) return null;
  const next = queue.next.flatMap((entry): QueuedAgent[] => {
    const agent = mentionAgent(record(entry).agent);
    if (!agent) return [];
    const peers = record(entry).peers;
    return [{
      agent,
      peers: Array.isArray(peers)
        ? peers.map(mentionAgent).filter((peer): peer is DiscussionMentionAgent => Boolean(peer))
        : null,
    }];
  });
  const names = base.names.filter(
    (pair): pair is [string, string] =>
      Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string",
  );
  return {
    base: { ...base, names },
    next,
    advanced_at: typeof queue.advanced_at === "string" ? queue.advanced_at : undefined,
  };
}

function mentionAgent(value: unknown): DiscussionMentionAgent | null {
  const agent = record(value);
  return typeof agent.id === "string" && typeof agent.slug === "string" && typeof agent.name === "string"
    ? { id: agent.id, slug: agent.slug, name: agent.name }
    : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
