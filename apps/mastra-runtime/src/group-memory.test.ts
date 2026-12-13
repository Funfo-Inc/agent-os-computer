import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import type { MastraCompositeStore } from "@mastra/core/storage";

import { channelMirrorHandlers } from "./channel-mirror.js";
import { resolveChannelsForAgent } from "./channels.js";
import { channelGroupResource, rehomeGroupThread, type ThreadRunState } from "./group-memory.js";
import { setLiveAgents } from "./live-agents.js";

process.env.TENANT_ID ??= "t_test";
process.env.FUNFO_GATEWAY_SECRET ??= "secret";

type Row = { id: string; resourceId: string; metadata: Record<string, unknown> };

/** A memory store holding `rows` and working-memory `notes`, recording every resource move. */
function fakeStorage(rows: Row[], notes: Record<string, string> = {}) {
  const moves: Array<{ threadId: string; resourceId: string }> = [];
  const memory = {
    async listThreads({ filter }: { filter: { metadata?: Record<string, unknown>; resourceId?: string } }) {
      const threads = rows.filter(
        (row) =>
          (!filter.resourceId || row.resourceId === filter.resourceId) &&
          Object.entries(filter.metadata ?? {}).every(([key, value]) => row.metadata[key] === value),
      );
      return { threads };
    },
    async getResourceById({ resourceId }: { resourceId: string }) {
      return resourceId in notes ? { workingMemory: notes[resourceId] } : null;
    },
    async updateResource({ resourceId, workingMemory }: { resourceId: string; workingMemory: string }) {
      notes[resourceId] = workingMemory;
    },
    async patchThread({ id, metadata }: { id: string; metadata: Record<string, unknown> }) {
      const row = rows.find((candidate) => candidate.id === id);
      if (row) row.metadata = metadata;
    },
    async updateThreadResourceId({ threadId, resourceId }: { threadId: string; resourceId: string }) {
      moves.push({ threadId, resourceId });
      const row = rows.find((candidate) => candidate.id === threadId);
      if (row) row.resourceId = resourceId;
    },
  };
  const storage = { getStore: async (name: string) => (name === "memory" ? memory : undefined) };
  return { storage: storage as unknown as MastraCompositeStore, moves, notes };
}

const groupThread = (overrides: Partial<Row> = {}): Row => ({
  id: "thread-1",
  resourceId: "lark:ou_first",
  metadata: {
    channel_platform: "lark",
    channel_externalThreadId: "lark:oc_group:",
    channel_externalChannelId: "oc_group",
    channel_ownerId: "sfa",
  },
  ...overrides,
});

const idle: ThreadRunState = {
  getActiveThreadRunId: () => undefined,
  listSuspendedRuns: async () => ({ runs: [] }),
};

const move = (storage: MastraCompositeStore, agent: ThreadRunState | null) =>
  rehomeGroupThread({
    storage,
    agentSlug: "sfa",
    platform: "lark",
    externalThreadId: "lark:oc_group:",
    channelId: "oc_group",
    agent,
  });

describe("channelGroupResource", () => {
  it("names the group, not a person, per platform", () => {
    assert.equal(channelGroupResource("lark", "oc_group"), "lark-group:oc_group");
    assert.equal(channelGroupResource("slack", "slack:C123"), "slack-group:C123");
  });

  it("stays header-safe and free of the agent-scope separator", () => {
    const resource = channelGroupResource("teams", "teams:19:abc@thread.tacv2;messageid=1#x");
    assert.match(resource, /^teams-group:[\x21-\x7e]+$/);
    assert.ok(!resource.includes("#"));
  });
});

describe("rehomeGroupThread", () => {
  it("moves an idle group thread from its first sender to the group", async () => {
    const { storage, moves } = fakeStorage([groupThread()]);
    const outcome = await move(storage, idle);
    assert.deepEqual(outcome, {
      status: "moved",
      threadId: "thread-1",
      from: "lark:ou_first",
      to: "lark-group:oc_group",
      notes: "fresh",
    });
    assert.deepEqual(moves, [{ threadId: "thread-1", resourceId: "lark-group:oc_group" }]);
  });

  it("gives the group a copy of notes that only this group ever used", async () => {
    const { storage, notes } = fakeStorage([groupThread()], { "lark:ou_first#agent:sfa": "- **Preferences**: 表で" });
    const outcome = await move(storage, idle);
    assert.equal(outcome.status === "moved" && outcome.notes, "copied");
    assert.equal(notes["lark-group:oc_group#agent:sfa"], "- **Preferences**: 表で");
    assert.equal(notes["lark:ou_first#agent:sfa"], "- **Preferences**: 表で", "the person's own notes stay");
  });

  it("starts the group fresh when the notes also served the person's DM or another group", async () => {
    const dm = groupThread({
      id: "thread-dm",
      metadata: { ...groupThread().metadata, channel_externalThreadId: "lark:oc_dm:", channel_externalChannelId: "oc_dm" },
    });
    const { storage, notes } = fakeStorage([groupThread(), dm], { "lark:ou_first#agent:sfa": "私的なメモ" });
    const outcome = await move(storage, idle);
    assert.equal(outcome.status === "moved" && outcome.notes, "fresh");
    assert.equal(notes["lark-group:oc_group#agent:sfa"], undefined);
  });

  it("keeps a person's notes out of every group they started, however many and in any order", async () => {
    const group = (n: number) =>
      groupThread({
        id: `thread-${n}`,
        metadata: { ...groupThread().metadata, channel_externalThreadId: `lark:oc_g${n}:`, channel_externalChannelId: `oc_g${n}` },
      });
    const { storage, notes } = fakeStorage([group(1), group(2), group(3)], { "lark:ou_first#agent:sfa": "三つのグループのメモ" });
    for (const n of [1, 2, 3]) {
      const outcome = await rehomeGroupThread({
        storage,
        agentSlug: "sfa",
        platform: "lark",
        externalThreadId: `lark:oc_g${n}:`,
        channelId: `oc_g${n}`,
        agent: idle,
      });
      assert.equal(outcome.status === "moved" && outcome.notes, "fresh", `group ${n}`);
      assert.equal(notes[`lark-group:oc_g${n}#agent:sfa`], undefined);
    }
  });

  it("never overwrites notes the group already has", async () => {
    const { storage, notes } = fakeStorage([groupThread()], {
      "lark:ou_first#agent:sfa": "old",
      "lark-group:oc_group#agent:sfa": "the group's",
    });
    await move(storage, idle);
    assert.equal(notes["lark-group:oc_group#agent:sfa"], "the group's");
  });

  it("leaves a thread that is already the group's alone", async () => {
    const { storage, moves } = fakeStorage([groupThread({ resourceId: "lark-group:oc_group" })]);
    assert.deepEqual(await move(storage, idle), { status: "already", threadId: "thread-1" });
    assert.equal(moves.length, 0);
  });

  it("waits while a run is in progress, asking under the thread's current resource", async () => {
    const { storage, moves } = fakeStorage([groupThread()]);
    const asked: unknown[] = [];
    const running: ThreadRunState = {
      getActiveThreadRunId: (options) => {
        asked.push(options);
        return "run-1";
      },
      listSuspendedRuns: async () => ({ runs: [] }),
    };
    assert.equal((await move(storage, running)).status, "busy");
    assert.deepEqual(asked, [{ resourceId: "lark:ou_first", threadId: "thread-1" }]);
    assert.equal(moves.length, 0);
  });

  it("waits while a run is suspended on an approval", async () => {
    const { storage, moves } = fakeStorage([groupThread()]);
    const suspended: ThreadRunState = { ...idle, listSuspendedRuns: async () => ({ runs: [{ runId: "r" }] }) };
    assert.equal((await move(storage, suspended)).status, "busy");
    assert.equal(moves.length, 0);
  });

  it("does not move what it cannot check", async () => {
    const { storage, moves } = fakeStorage([groupThread()]);
    assert.equal((await move(storage, null)).status, "busy");
    const failing: ThreadRunState = { ...idle, listSuspendedRuns: async () => Promise.reject(new Error("db")) };
    assert.equal((await move(storage, failing)).status, "busy");
    assert.equal(moves.length, 0);
  });

  it("only touches this agent's thread, or one no agent has claimed", async () => {
    const other = groupThread({ id: "thread-other", metadata: { ...groupThread().metadata, channel_ownerId: "other" } });
    const { storage, moves } = fakeStorage([other]);
    assert.deepEqual(await move(storage, idle), { status: "none" });

    const { metadata } = groupThread();
    const { channel_ownerId: _owner, ...unclaimedMetadata } = metadata;
    const unclaimed = fakeStorage([other, groupThread({ id: "thread-legacy", metadata: unclaimedMetadata })]);
    assert.equal((await move(unclaimed.storage, idle)).status, "moved");
    assert.deepEqual(unclaimed.moves, [{ threadId: "thread-legacy", resourceId: "lark-group:oc_group" }]);
  });
});

type Handler = (thread: never, message: never, defaultHandler: (thread: never) => Promise<void>) => Promise<void>;

describe("channel handler", () => {
  afterEach(() => setLiveAgents(new Map()));

  const run = async (isDM: boolean) => {
    const { storage, moves } = fakeStorage([groupThread()]);
    setLiveAgents(new Map([["sfa", idle]]));
    const handlers = channelMirrorHandlers({ storage, agentSlug: "sfa", platform: "lark" });
    const order: string[] = [];
    const thread = { id: "lark:oc_group:", channelId: "oc_group", isDM };
    await (handlers.onMention as unknown as Handler)(thread as never, { id: "om_1", author: {} } as never, async () => {
      order.push(`dispatch after ${moves.length} move(s)`);
    });
    return order;
  };

  it("moves a group thread before core looks it up for the message", async () => {
    assert.deepEqual(await run(false), ["dispatch after 1 move(s)"]);
  });

  it("never moves a DM", async () => {
    assert.deepEqual(await run(true), ["dispatch after 0 move(s)"]);
  });
});

describe("resolveResourceId", () => {
  const config = resolveChannelsForAgent(undefined, "SFA", "sfa", {} as unknown as MastraCompositeStore);
  type Resolve = (args: { platform: string; thread: unknown; message: unknown; defaultResourceId: string }) => string;
  const resolve = (config as unknown as { resolveResourceId: Resolve }).resolveResourceId;

  it("names a new group thread after the group", () => {
    const thread = { isDM: false, channelId: "oc_group" };
    assert.equal(resolve({ platform: "lark", thread, message: {}, defaultResourceId: "lark:ou_first" }), "lark-group:oc_group");
  });

  it("keeps the sender for a DM", () => {
    const thread = { isDM: true, channelId: "oc_dm" };
    assert.equal(resolve({ platform: "lark", thread, message: {}, defaultResourceId: "lark:ou_me" }), "lark:ou_me");
  });
});
