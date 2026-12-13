import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  SLACK_BOT_POST_COOLDOWN_MS,
  __clearSlackBotPosts,
  createSlackBotPostTool,
} from "./slack-bot-post.js";

const THREAD = "slack:C0CKA364PPA:1795679660.054549";

type Saved = { threadId: string; resourceId: string; role: string; content: { content: string } };

function fakeStorage(threads: Array<{ id: string; resourceId: string; metadata: Record<string, unknown> }>) {
  const saved: Saved[] = [];
  const memoryStore = {
    async listThreads({ filter }: { filter: { metadata?: Record<string, unknown> } }) {
      const want = Object.entries(filter.metadata ?? {});
      return { threads: threads.filter((t) => want.every(([k, v]) => t.metadata[k] === v)) };
    },
    async saveMessages({ messages }: { messages: Saved[] }) {
      saved.push(...messages);
    },
  };
  return { saved, storage: { getStore: async () => memoryStore } as never };
}

const hanaThread = {
  id: "thread-1",
  resourceId: "slack-group:C0CKA364PPA",
  metadata: { channel_platform: "slack", channel_externalThreadId: THREAD, channel_ownerId: "hana" },
};

function setup(options: { post?: (threadId: string, text: string) => Promise<unknown>; now?: () => number; threads?: typeof hanaThread[] } = {}) {
  const posts: Array<{ threadId: string; text: string }> = [];
  const { saved, storage } = fakeStorage(options.threads ?? [hanaThread]);
  const tool = createSlackBotPostTool({
    storage,
    now: options.now,
    adapterFor: (slug) =>
      slug === "hana"
        ? {
            postMessage:
              options.post ??
              (async (threadId: string, text: string) => {
                posts.push({ threadId, text });
              }),
          }
        : undefined,
  });
  const run = (input: { thread: string; text: string }, context: Record<string, unknown> = {}) =>
    (tool.execute as unknown as (input: unknown, context: unknown) => Promise<{ ok: boolean; note: string }>)(input, {
      agent: { agentId: "hana" },
      requestContext: { get: () => undefined },
      ...context,
    });
  return { posts, saved, run };
}

describe("slack_bot_post", () => {
  beforeEach(() => __clearSlackBotPosts());

  it("posts as the bot into a conversation the agent is in, and remembers what it wrote", async () => {
    const { posts, saved, run } = setup();
    const result = await run({ thread: THREAD, text: "  領収書の確認がまだです。  " });
    assert.equal(result.ok, true);
    assert.deepEqual(posts, [{ threadId: THREAD, text: "領収書の確認がまだです。" }]);
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.threadId, "thread-1");
    assert.equal(saved[0]!.resourceId, "slack-group:C0CKA364PPA");
    assert.equal(saved[0]!.role, "assistant");
    assert.equal(saved[0]!.content.content, "領収書の確認がまだです。");
  });

  it("won't post where the agent has never been", async () => {
    const { posts, run } = setup();
    const other = await run({ thread: "slack:C0OTHER123:1700000000.000100", text: "hello" });
    assert.equal(other.ok, false);
    assert.match(other.note, /not been part of that Slack conversation/);
    // Another agent's conversation is not this agent's.
    const { posts: none, run: runForOther } = setup({
      threads: [{ ...hanaThread, metadata: { ...hanaThread.metadata, channel_ownerId: "someone-else" } }],
    });
    assert.equal((await runForOther({ thread: THREAD, text: "hello" })).ok, false);
    assert.deepEqual([...posts, ...none], []);
  });

  it("takes only a Slack thread reference", async () => {
    const { posts, run } = setup();
    for (const thread of ["C0CKA364PPA", "lark:oc_1:om_1", "slack:c0cka364ppa:1.2", "https://example.slack.com/archives/C1/p1"]) {
      const result = await run({ thread, text: "hello" });
      assert.equal(result.ok, false, thread);
      assert.match(result.note, /thread_ref/);
    }
    assert.deepEqual(posts, []);
  });

  it("is not for answering a chat message: that turn has nobody we know behind it", async () => {
    const { posts, run } = setup();
    const slackTurn = new Map<string, unknown>([["channel", { platform: "slack", threadId: THREAD, isDM: false }]]);
    const result = await run({ thread: THREAD, text: "hello" }, { requestContext: { get: (key: string) => slackTurn.get(key) } });
    assert.equal(result.ok, false);
    assert.match(result.note, /reply in this conversation/);
    // A member's turn in an Agent OS conversation may use it.
    const memberTurn = new Map<string, unknown>([
      ["channel", { platform: "agentos", threadId: "agentos:g1", isDM: false }],
      ["user_id", "member-1"],
    ]);
    assert.equal((await run({ thread: THREAD, text: "hello" }, { requestContext: { get: (key: string) => memberTurn.get(key) } })).ok, true);
    assert.equal(posts.length, 1);
  });

  it("says so when Slack is not connected", async () => {
    const { run } = setup();
    const result = await run({ thread: THREAD, text: "hello" }, { agent: { agentId: "no-slack" } });
    assert.equal(result.ok, false);
    assert.match(result.note, /not connected/);
  });

  it("posts once per conversation every few minutes", async () => {
    let clock = 1_000_000;
    const { posts, run } = setup({ now: () => clock });
    assert.equal((await run({ thread: THREAD, text: "one" })).ok, true);
    clock += 60_000;
    const second = await run({ thread: THREAD, text: "two" });
    assert.equal(second.ok, false);
    assert.match(second.note, /Wait about 4 minutes/);
    clock += SLACK_BOT_POST_COOLDOWN_MS;
    assert.equal((await run({ thread: THREAD, text: "three" })).ok, true);
    assert.deepEqual(posts.map((p) => p.text), ["one", "three"]);
  });

  it("a post Slack refused is not counted, and nothing is remembered", async () => {
    let fail = true;
    const posts: string[] = [];
    const { saved, run } = setup({
      post: async (_threadId, text) => {
        if (fail) throw new Error("channel_not_found");
        posts.push(text);
      },
    });
    const refused = await run({ thread: THREAD, text: "hello" });
    assert.equal(refused.ok, false);
    assert.match(refused.note, /channel_not_found/);
    assert.equal(saved.length, 0);
    fail = false;
    assert.equal((await run({ thread: THREAD, text: "hello" })).ok, true);
    assert.deepEqual(posts, ["hello"]);
  });
});
