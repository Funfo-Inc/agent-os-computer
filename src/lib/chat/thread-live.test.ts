import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createChatThreadTopics,
  type ThreadTopicChannel,
  type ThreadTopicClient,
  watchNoChatThread,
} from "./thread-live";

/** A fake Supabase client that, like the real one, hands back the same channel for a repeated topic. */
function fakeClient() {
  const channels = new Map<string, FakeChannel>();
  const created: string[] = [];
  const removed: string[] = [];
  class FakeChannel implements ThreadTopicChannel {
    broadcast: (() => void) | null = null;
    status: ((status: string) => void) | null = null;
    constructor(readonly topic: string, readonly isPrivate: boolean) {}
    on(_type: "broadcast", _filter: { event: string }, callback: () => void) {
      this.broadcast = callback;
      return this;
    }
    subscribe(callback: (status: string) => void) {
      this.status = callback;
    }
  }
  const client: ThreadTopicClient = {
    channel(topic, options) {
      let channel = channels.get(topic);
      if (!channel) {
        channel = new FakeChannel(topic, options.config.private);
        channels.set(topic, channel);
        created.push(topic);
      }
      return channel;
    },
    async removeChannel(channel) {
      const topic = (channel as FakeChannel).topic;
      channels.delete(topic);
      removed.push(topic);
    },
    realtime: { setAuth: async () => undefined },
  };
  return { client, channels, created, removed };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function listener() {
  const calls: string[] = [];
  return {
    calls,
    onChange: () => calls.push("change"),
    onJoined: (joined: boolean) => calls.push(joined ? "joined" : "refused"),
  };
}

test("a thread's private topic is joined and its broadcasts reach the viewer", async () => {
  const fake = fakeClient();
  const watch = createChatThreadTopics(() => fake.client);
  const viewer = listener();
  const leave = watch("s1", viewer);
  await settle();
  const channel = fake.channels.get("chat:s1")!;
  assert.equal(channel.isPrivate, true, "the topic is private: Realtime checks the thread's access rule");
  channel.status!("SUBSCRIBED");
  channel.broadcast!();
  channel.status!("CHANNEL_ERROR");
  assert.deepEqual(viewer.calls, ["joined", "change", "refused"]);
  leave();
  await settle();
  assert.deepEqual(fake.removed, ["chat:s1"]);
});

test("two views of one thread share a channel; the first to leave doesn't close it for the other", async () => {
  const fake = fakeClient();
  const watch = createChatThreadTopics(() => fake.client);
  const page = listener();
  const dock = listener();
  const leavePage = watch("s1", page);
  await settle();
  fake.channels.get("chat:s1")!.status!("SUBSCRIBED");
  const leaveDock = watch("s1", dock);
  await settle();
  assert.deepEqual(dock.calls, ["joined"], "a late joiner hears the topic is already live");
  leavePage();
  await settle();
  assert.deepEqual(fake.removed, []);
  fake.channels.get("chat:s1")!.broadcast!();
  assert.deepEqual(dock.calls, ["joined", "change"]);
  assert.deepEqual(page.calls, ["joined"], "a viewer that left hears nothing more");
  leaveDock();
  await settle();
  assert.deepEqual(fake.removed, ["chat:s1"]);
  assert.deepEqual(fake.created, ["chat:s1"]);
});

test("leaving before the join completes never opens the channel", async () => {
  const fake = fakeClient();
  const watch = createChatThreadTopics(() => fake.client);
  const leave = watch("s1", listener());
  leave();
  await settle();
  assert.deepEqual(fake.created, []);
});

test("coming straight back to a thread waits for the old channel to go, then joins afresh", async () => {
  const fake = fakeClient();
  let finishRemoval!: () => void;
  const slowRemoval = new Promise<void>((resolve) => {
    finishRemoval = resolve;
  });
  const client: ThreadTopicClient = {
    ...fake.client,
    removeChannel: async (channel) => {
      await slowRemoval;
      return fake.client.removeChannel(channel);
    },
  };
  const watch = createChatThreadTopics(() => client);
  const first = watch("s1", listener());
  await settle();
  const oldChannel = fake.channels.get("chat:s1")!;
  first();
  const viewer = listener();
  watch("s1", viewer);
  await settle();
  assert.equal(fake.created.length, 1, "no new channel while the old one is still being removed");
  finishRemoval();
  await settle();
  await settle();
  const newChannel = fake.channels.get("chat:s1")!;
  assert.notEqual(newChannel, oldChannel);
  newChannel.status!("SUBSCRIBED");
  assert.deepEqual(viewer.calls, ["joined"]);
});

test("without Realtime, a watcher is never told anything and stays on its poll", async () => {
  const calls: string[] = [];
  const stop = watchNoChatThread("s1", {
    onChange: () => calls.push("change"),
    onJoined: (joined) => calls.push(joined ? "joined" : "refused"),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  stop();
  assert.deepEqual(calls, []);
});
