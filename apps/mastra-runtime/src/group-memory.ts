import type { MastraCompositeStore } from "@mastra/core/storage";

import { agentScopedResourceId } from "./agent-scoped-storage.js";
import { getLiveAgent } from "./live-agents.js";

/**
 * One memory resource per chat-platform group (Lark, Slack, Teams, Discord, LINE).
 *
 * An agent's working memory is keyed by the run's resourceId
 * (`<resourceId>#agent:<slug>`, agent-scoped-storage.ts), and a memory
 * thread's resourceId is fixed when the thread is created. Core names a new
 * channel thread after the sender of its first message (`<platform>:<userId>`)
 * and runs every later message in that thread under it. Right for a DM. Wrong
 * for a group, which ran on the PERSONAL notes of whoever first mentioned the
 * agent there:
 *   - those notes, the same ones that person's DM with the agent loads, were
 *     loaded for every member's turn in the group;
 *   - whatever anyone in the group asked the agent to remember was written
 *     into that one person's notes, and followed them into their DM.
 *
 * A group conversation now has a resource of its own,
 * `<platform>-group:<channel>`, the way an Agent OS group has
 * `feed_channel:<id>`:
 *   - a new group thread gets it when it is created (channels.ts
 *     `resolveResourceId`);
 *   - an existing group thread moves to it on its next message, if the agent
 *     isn't busy in it (`rehomeGroupThread`, called by the channel handler).
 *     Core keeps a thread's runs and queued messages per (resource, thread),
 *     so a thread with a run in progress, or one suspended on an approval,
 *     stays put until a later message.
 *
 * The group's notes: when the first mentioner's notes served this group thread
 * and nothing else of this agent's, everything in them was learned in the
 * group, so the group keeps a copy. When they also served that person's DM or
 * other groups, they are that person's, and the group starts empty. Either
 * way the person's own notes are left as they were.
 */

/** The memory resource of a group conversation on a chat platform. */
export function channelGroupResource(platform: string, channelId: string): string {
  const bare = channelId.startsWith(`${platform}:`) ? channelId.slice(platform.length + 1) : channelId;
  // Encoded so the id stays header-safe ASCII and never contains the `#` that
  // separates it from the agent slug in the working-memory key.
  return `${platform}-group:${encodeURIComponent(bare)}`;
}

type ChannelThreadRow = { id: string; resourceId: string; metadata?: Record<string, unknown> | null };

type ChannelThreadStore = {
  listThreads(args: {
    filter: { metadata?: Record<string, unknown>; resourceId?: string };
    perPage: number;
  }): Promise<{ threads: ChannelThreadRow[] }>;
  updateThreadResourceId(args: { threadId: string; resourceId: string }): Promise<unknown>;
  patchThread(args: { id: string; metadata: Record<string, unknown> }): Promise<unknown>;
  getResourceById(args: { resourceId: string }): Promise<{ workingMemory?: string | null } | null>;
  updateResource(args: { resourceId: string; workingMemory: string }): Promise<unknown>;
};

/**
 * The memory thread core maps a channel conversation to for this agent: the
 * one stamped with its `channel_ownerId`, else a legacy row no agent has
 * claimed yet (core claims it on the next message).
 */
export async function findChannelThread(
  memoryStore: Pick<ChannelThreadStore, "listThreads">,
  input: { platform: string; externalThreadId: string; agentSlug: string },
): Promise<ChannelThreadRow | null> {
  const key = { channel_platform: input.platform, channel_externalThreadId: input.externalThreadId };
  const { threads: owned } = await memoryStore.listThreads({
    filter: { metadata: { ...key, channel_ownerId: input.agentSlug } },
    perPage: 1,
  });
  if (owned[0]) return owned[0];
  const { threads } = await memoryStore.listThreads({ filter: { metadata: key }, perPage: 10 });
  return threads.find((candidate) => !("channel_ownerId" in (candidate.metadata ?? {}))) ?? null;
}

/** The parts of a built agent that say whether a thread has work in flight. */
export type ThreadRunState = {
  getActiveThreadRunId?: (options: { resourceId: string; threadId: string }) => string | undefined;
  listSuspendedRuns?: (options: { threadId?: string }) => Promise<{ runs: unknown[] }>;
};

export type RehomeOutcome =
  /** No thread yet: `resolveResourceId` names the new one. */
  | { status: "none" }
  | { status: "already"; threadId: string }
  /** A run is in progress or suspended (or that can't be checked): try again next message. */
  | { status: "busy"; threadId: string }
  | { status: "moved"; threadId: string; from: string; to: string; notes: "copied" | "fresh" };

/**
 * Move an existing group thread onto its group's resource, unless it's there
 * already or the agent has work in flight in it. The thread and every message
 * in it move together, in one transaction (`updateThreadResourceId`); the
 * notes follow when they were the group's alone (see the top of this file).
 */
export async function rehomeGroupThread(input: {
  storage: Pick<MastraCompositeStore, "getStore">;
  agentSlug: string;
  platform: string;
  externalThreadId: string;
  channelId: string;
  /** Defaults to the live agent for `agentSlug`. */
  agent?: ThreadRunState | null;
}): Promise<RehomeOutcome> {
  const memoryStore = (await input.storage.getStore("memory")) as ChannelThreadStore | undefined;
  if (!memoryStore) return { status: "none" };
  const thread = await findChannelThread(memoryStore, input);
  if (!thread) return { status: "none" };
  const to = channelGroupResource(input.platform, input.channelId);
  if (thread.resourceId === to) return { status: "already", threadId: thread.id };
  const agent = input.agent !== undefined ? input.agent : (getLiveAgent(input.agentSlug) as ThreadRunState | undefined);
  if (!(await isIdle(agent, thread))) return { status: "busy", threadId: thread.id };
  const from = thread.resourceId;
  // Asked before the move, while this thread still counts under `from`.
  const groupOnly = await onlyThreadOf(memoryStore, from, input.agentSlug, thread.id);
  // Where it came from, so a later move of another thread from the same
  // person still sees this one (onlyThreadOf).
  await memoryStore.patchThread({ id: thread.id, metadata: { ...(thread.metadata ?? {}), [MOVED_FROM_KEY]: from } });
  await memoryStore.updateThreadResourceId({ threadId: thread.id, resourceId: to });
  const notes = groupOnly ? await copyNotes(memoryStore, input.agentSlug, from, to) : "fresh";
  console.log(
    `[group-memory] ${input.agentSlug}: ${input.platform} group thread ${thread.id} now has the group's own memory (notes ${notes})`,
  );
  return { status: "moved", threadId: thread.id, from, to, notes };
}

/** Thread metadata: the resource a group thread had before it moved to its group's. */
const MOVED_FROM_KEY = "groupMemoryMovedFrom";

/**
 * Whether `threadId` is the only conversation this agent has had under
 * `resourceId`: those still under it, plus group threads already moved off it.
 * Rows no agent has claimed yet (from before core stamped an owner) count as
 * this agent's.
 */
async function onlyThreadOf(
  memoryStore: ChannelThreadStore,
  resourceId: string,
  agentSlug: string,
  threadId: string,
): Promise<boolean> {
  try {
    const [current, moved] = await Promise.all([
      memoryStore.listThreads({ filter: { resourceId }, perPage: 100 }),
      memoryStore.listThreads({ filter: { metadata: { [MOVED_FROM_KEY]: resourceId } }, perPage: 100 }),
    ]);
    const all = [...current.threads, ...moved.threads];
    const ours = all.filter((candidate) => {
      const owner = candidate.metadata?.channel_ownerId;
      return owner === undefined || owner === agentSlug;
    });
    const complete = current.threads.length < 100 && moved.threads.length < 100;
    return complete && ours.length === 1 && ours[0]?.id === threadId;
  } catch {
    return false;
  }
}

/** Copy this agent's notes from one resource to another that has none yet. */
async function copyNotes(
  memoryStore: ChannelThreadStore,
  agentSlug: string,
  from: string,
  to: string,
): Promise<"copied" | "fresh"> {
  try {
    const source = await memoryStore.getResourceById({ resourceId: agentScopedResourceId(from, agentSlug) });
    const target = await memoryStore.getResourceById({ resourceId: agentScopedResourceId(to, agentSlug) });
    if (!source?.workingMemory?.trim() || target?.workingMemory?.trim()) return "fresh";
    await memoryStore.updateResource({ resourceId: agentScopedResourceId(to, agentSlug), workingMemory: source.workingMemory });
    return "copied";
  } catch (err) {
    console.warn(`[group-memory] ${agentSlug}: notes not copied to ${to}:`, err instanceof Error ? err.message : err);
    return "fresh";
  }
}

/** Whether nothing is running in or suspended on the thread. Unknown counts as busy. */
async function isIdle(agent: ThreadRunState | null | undefined, thread: ChannelThreadRow): Promise<boolean> {
  if (typeof agent?.getActiveThreadRunId !== "function" || typeof agent.listSuspendedRuns !== "function") {
    return false;
  }
  if (agent.getActiveThreadRunId({ resourceId: thread.resourceId, threadId: thread.id })) return false;
  try {
    const { runs } = await agent.listSuspendedRuns({ threadId: thread.id });
    return runs.length === 0;
  } catch {
    return false;
  }
}
