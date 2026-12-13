import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createSlackAdapter } from "@chat-adapter/slack";

import type { GroupMessageLike } from "../lark-group-thread.js";
import type { FetchSlackChannelMessages, FetchSlackThreadMessages } from "../slack-channel-context.js";
import {
  CHANNEL_HISTORY_MAX,
  createChannelHistoryTool,
  slackCursorFrom,
  slackTsAfter,
  type SlackHistoryAdapter,
} from "./channel-history.js";

const CHANNEL = "C0CKA364PPA";
const NOW = Date.parse("2026-11-26T09:00:00Z");
const HOUR = 3_600_000;
const ts = (at: number) => (at / 1000).toFixed(6);

type Result = {
  ok: boolean;
  note: string;
  messages?: Array<{ id: string; at: string; sender: string; you?: boolean; text: string; files?: string[]; replies?: number }>;
  older?: boolean;
  files?: Array<{ name: string; path?: string; note?: string }>;
};

function said(at: number, text: string, name = "Aoi", extra: Partial<GroupMessageLike> & { raw?: Record<string, unknown> } = {}): GroupMessageLike {
  return {
    id: ts(at),
    text,
    author: { userId: `U_${name.toUpperCase()}`, fullName: name },
    metadata: { dateSent: new Date(at) },
    attachments: [],
    ...extra,
    raw: { ts: ts(at), ...extra.raw },
  };
}

const slackTurn = (threadId = `slack:${CHANNEL}:${ts(NOW)}`, isDM = false) => ({
  get: (key: string) => (key === "channel" ? { platform: "slack", threadId, messageId: ts(NOW), isDM, userId: "U_REN" } : undefined),
});

function setup(options: {
  channel?: GroupMessageLike[];
  thread?: GroupMessageLike[];
  nextCursor?: string;
  fail?: Error;
  adapter?: SlackHistoryAdapter | null;
} = {}) {
  const channelReads: Array<{ channelId: string; limit: number; cursor?: string }> = [];
  const threadReads: Array<{ threadId: string; limit: number; cursor?: string }> = [];
  const saved: Array<{ agentSlug: string; messageId: string; filename: string; bytes: string }> = [];
  const fetchChannelMessages: FetchSlackChannelMessages = async (channelId, opts) => {
    channelReads.push({ channelId, limit: opts.limit, cursor: opts.cursor });
    if (options.fail) throw options.fail;
    return { messages: options.channel ?? [], nextCursor: options.nextCursor };
  };
  const fetchMessages: FetchSlackThreadMessages = async (threadId, opts) => {
    threadReads.push({ threadId, limit: opts.limit, cursor: opts.cursor });
    if (options.fail) throw options.fail;
    return { messages: options.thread ?? [], nextCursor: options.nextCursor };
  };
  const adapter = options.adapter === undefined ? { fetchChannelMessages, fetchMessages } : options.adapter;
  const tool = createChannelHistoryTool({
    adapterFor: (slug) => (slug === "hana" ? (adapter ?? undefined) : undefined),
    saveFile: (agentSlug, messageId, filename, bytes) => {
      saved.push({ agentSlug, messageId, filename, bytes: bytes.toString() });
      return `slack-inbound/${messageId}/${filename}`;
    },
    now: () => NOW,
  });
  const run = (input: Record<string, unknown> = {}, requestContext: { get: (key: string) => unknown } = slackTurn()) =>
    (tool.execute as unknown as (input: unknown, context: unknown) => Promise<Result>)(input, {
      agent: { agentId: "hana" },
      requestContext,
    });
  return { run, channelReads, threadReads, saved };
}

describe("channel_history", () => {
  it("reads the channel this turn came from, oldest first", async () => {
    const root = said(NOW - 3 * HOUR, "会議の件", "Aoi", { raw: { reply_count: 2 } });
    const { run, channelReads } = setup({
      channel: [
        root,
        said(NOW - 2 * HOUR, "", "Mio", { raw: { subtype: "channel_join" } }),
        said(NOW - HOUR, "領収書です", "Hana", {
          author: { userId: "U_BOT", fullName: "Hana", isMe: true },
          attachments: [{ type: "image", name: "receipt.jpg" }, { type: "file" }],
        }),
      ],
    });
    const result = await run();

    assert.deepEqual(channelReads, [{ channelId: `slack:${CHANNEL}`, limit: 30, cursor: undefined }]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.messages, [
      { id: root.id, at: "2026-11-26 06:00 UTC", sender: "Aoi", text: "会議の件", replies: 2 },
      { id: ts(NOW - HOUR), at: "2026-11-26 08:00 UTC", sender: "Hana", you: true, text: "領収書です", files: ["receipt.jpg", "a file"] },
    ]);
    assert.equal(result.older, false);
    assert.match(result.note, /^2 messages, oldest first, times in UTC\. Nothing older\.$/);
  });

  it("pages further back from a message id or a time", async () => {
    const oldest = said(NOW - 5 * HOUR, "older");
    const { run, channelReads } = setup({ channel: [oldest], nextCursor: oldest.id });
    const first = await run({ limit: 50, before: "1795679660.054549" });
    assert.equal(first.older, true);
    assert.match(first.note, new RegExp(`Older ones exist: call again with before "${oldest.id.replace(".", "\\.")}"\\.`));
    await run({ before: "2026-11-26T09:00:00Z" });
    assert.deepEqual(channelReads, [
      { channelId: `slack:${CHANNEL}`, limit: 50, cursor: "1795679660.054549" },
      { channelId: `slack:${CHANNEL}`, limit: 30, cursor: ts(NOW) },
    ]);
  });

  it("reads one thread's replies", async () => {
    const { run, threadReads, channelReads } = setup({ thread: [said(NOW - HOUR, "root"), said(NOW - HOUR / 2, "a reply", "Mio")] });
    const result = await run({ thread: "1795679660.054549", limit: 10 });
    assert.deepEqual(threadReads, [{ threadId: `slack:${CHANNEL}:1795679660.054549`, limit: 10, cursor: undefined }]);
    assert.deepEqual(channelReads, []);
    assert.deepEqual(result.messages?.map((m) => m.text), ["root", "a reply"]);
  });

  it("takes the channel from the turn, never from what it is asked", async () => {
    const { run, channelReads, threadReads } = setup();
    // A thread id that tries to name another channel is not an id at all.
    const refused = await run({ thread: "C0OTHER:1795679660.054549" });
    assert.equal(refused.ok, false);
    assert.deepEqual([channelReads, threadReads], [[], []]);

    await run({}, slackTurn(`slack:C0MINE:${ts(NOW)}`));
    assert.equal(channelReads[0]!.channelId, "slack:C0MINE");
  });

  it("has nothing to read off Slack or in a direct message", async () => {
    const { run, channelReads } = setup();
    const web = await run({}, { get: () => undefined });
    assert.equal(web.ok, false);
    const lark = await run({}, { get: (key) => (key === "channel" ? { platform: "lark", threadId: "lark:oc_1" } : undefined) });
    assert.equal(lark.ok, false);
    const dm = await run({}, slackTurn("slack:D9", true));
    assert.equal(dm.ok, false);
    assert.match(dm.note, /direct message/);
    assert.deepEqual(channelReads, []);
  });

  it("refuses what is not an id or a time", async () => {
    const { run, channelReads } = setup();
    assert.equal((await run({ before: "last week" })).ok, false);
    assert.equal((await run({ files_of: "the receipt" })).ok, false);
    assert.deepEqual(channelReads, []);
  });

  it("says so when Slack is not connected or does not answer", async () => {
    const off = await setup({ adapter: null }).run();
    assert.equal(off.ok, false);
    assert.match(off.note, /not connected/);

    const failed = await setup({ fail: new Error("ratelimited") }).run();
    assert.equal(failed.ok, false);
    assert.match(failed.note, /ratelimited/);
    assert.match(failed.note, /do not guess/);
  });

  it("returns a bounded amount of text, newest kept, and says more exists", async () => {
    const channel = Array.from({ length: CHANNEL_HISTORY_MAX }, (_, n) => said(NOW - (CHANNEL_HISTORY_MAX - n) * 60_000, "x".repeat(3000)));
    const { run } = setup({ channel });
    const result = await run({ limit: CHANNEL_HISTORY_MAX });
    assert.equal(result.ok, true);
    assert.ok(result.messages!.length < CHANNEL_HISTORY_MAX, "older ones wait for the next call");
    assert.ok(result.messages!.reduce((sum, m) => sum + m.text.length, 0) <= 30_000);
    assert.equal(result.messages!.at(-1)!.id, channel.at(-1)!.id, "the newest is kept");
    assert.equal(result.older, true);
    assert.match(result.note, new RegExp(`call again with before "${result.messages![0]!.id.replace(".", "\\.")}"`));
  });
});

describe("channel_history files_of", () => {
  const target = ts(NOW - HOUR);
  const withFiles = (attachments: GroupMessageLike["attachments"]) => said(NOW - HOUR, "領収書です", "Aoi", { attachments });

  it("saves that message's files and gives their paths", async () => {
    const { run, channelReads, saved } = setup({
      channel: [
        withFiles([
          { type: "image", name: "receipt.jpg", mimeType: "image/jpeg", size: 7, fetchData: async () => Buffer.from("picture") },
          { type: "image", name: "receipt.jpg", mimeType: "image/jpeg", fetchData: async () => Buffer.from("second") },
        ]),
      ],
    });
    const result = await run({ files_of: target });

    // The newest message before the instant after it: the message itself.
    assert.deepEqual(channelReads, [{ channelId: `slack:${CHANNEL}`, limit: 1, cursor: slackTsAfter(target) }]);
    assert.equal(result.ok, true);
    assert.deepEqual(result.files, [
      { name: "receipt.jpg", path: `slack-inbound/${target}/receipt.jpg` },
      { name: "receipt.jpg", path: `slack-inbound/${target}/2-receipt.jpg` },
    ]);
    assert.deepEqual(saved.map((file) => [file.agentSlug, file.filename, file.bytes]), [
      ["hana", "receipt.jpg", "picture"],
      ["hana", "2-receipt.jpg", "second"],
    ]);
    assert.match(result.note, /^Saved 2 files to your files\./);
  });

  it("reads a reply's files from its thread", async () => {
    const { run, threadReads } = setup({
      thread: [withFiles([{ type: "file", name: "costs.xlsx", fetchData: async () => Buffer.from("x") }])],
    });
    const result = await run({ files_of: target, thread: "1795679660.054549" });
    assert.deepEqual(threadReads, [{ threadId: `slack:${CHANNEL}:1795679660.054549`, limit: 1, cursor: slackTsAfter(target) }]);
    assert.equal(result.files?.[0]?.path, `slack-inbound/${target}/costs.xlsx`);
  });

  it("says when there is no such message, or it has no files", async () => {
    const other = await setup({ channel: [said(NOW - 2 * HOUR, "another message")] }).run({ files_of: target });
    assert.equal(other.ok, false);
    assert.match(other.note, /also pass `thread`/);

    const none = await setup({ channel: [withFiles([])] }).run({ files_of: target });
    assert.equal(none.ok, true);
    assert.deepEqual(none.files, []);
  });

  it("skips a file that is too large or can't be downloaded, and keeps the rest", async () => {
    const { run, saved } = setup({
      channel: [
        withFiles([
          { type: "video", name: "walkthrough.mp4", size: 300 * 1024 * 1024, fetchData: async () => Buffer.from("never") },
          { type: "file", name: "broken.pdf", fetchData: async () => { throw new Error("403"); } },
          { type: "file", name: "no-download.pdf" },
          { type: "image", name: "ok.png", fetchData: async () => Buffer.from("ok") },
        ]),
      ],
    });
    const result = await run({ files_of: target });
    assert.equal(result.ok, true);
    assert.deepEqual(saved.map((file) => file.filename), ["ok.png"]);
    assert.match(result.files![0]!.note!, /too large/);
    assert.match(result.files![1]!.note!, /could not be downloaded \(403\)/);
    assert.match(result.files![2]!.note!, /no way to download/);
    assert.equal(result.files![3]!.path, `slack-inbound/${target}/ok.png`);
  });
});

describe("channel_history ids", () => {
  it("finds the instant after a message", () => {
    assert.equal(slackTsAfter("1795679660.054549"), "1795679660.054550");
    assert.equal(slackTsAfter("1795679660.999999"), "1795679661.000000");
    assert.equal(slackTsAfter("1795679660.5"), "1795679660.500001");
  });

  it("turns a time into an id and leaves an id alone", () => {
    assert.equal(slackCursorFrom(" 1795679660.054549 "), "1795679660.054549");
    assert.equal(slackCursorFrom("2026-11-26T09:00:00Z"), ts(NOW));
    assert.equal(slackCursorFrom("yesterday"), null);
  });
});

describe("channel_history through the real Slack adapter", () => {
  function realAdapter() {
    const calls: Array<{ method: string; options: Record<string, unknown> }> = [];
    const state = { getList: async () => [], appendToList: async () => {}, get: async () => null, set: async () => {} };
    const chat = {
      getState: () => state,
      getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {}, child() { return this; } }),
    };
    const adapter = createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT", agentView: true });
    const client = (adapter as unknown as {
      _client: {
        makeRequest: (url: string) => Promise<never>;
        conversations: Record<"history" | "replies", (options: Record<string, unknown>) => Promise<unknown>>;
      };
    })._client;
    // No test may reach Slack: anything but the two reads below is refused.
    client.makeRequest = async (url: string) => {
      throw new Error(`unexpected Slack API call: ${url}`);
    };
    const root = { type: "message", user: "U_AOI", text: "会議の件", ts: ts(NOW - 2 * HOUR), thread_ts: ts(NOW - 2 * HOUR), reply_count: 1 };
    const reply = {
      type: "message",
      user: "U_MIO",
      text: "資料です",
      ts: ts(NOW - HOUR),
      thread_ts: ts(NOW - 2 * HOUR),
      files: [{ id: "F1", name: "slides.pdf", mimetype: "application/pdf", size: 5, url_private: "https://files.slack.com/files-pri/T1-F1/slides.pdf" }],
    };
    client.conversations.history = async (options) => {
      calls.push({ method: "conversations.history", options });
      return { ok: true, has_more: true, messages: [root] };
    };
    client.conversations.replies = async (options) => {
      calls.push({ method: "conversations.replies", options });
      return { ok: true, has_more: false, messages: [root, reply] };
    };
    (adapter as unknown as { lookupUser: (id: string) => Promise<unknown> }).lookupUser = async (id: string) => ({
      displayName: id === "U_AOI" ? "aoi" : "mio",
      realName: id === "U_AOI" ? "Aoi Tanaka" : "Mio Sato",
    });
    (adapter as unknown as { fetchSlackFile: () => Promise<Buffer> }).fetchSlackFile = async () => Buffer.from("slide");
    return { adapter, calls, chat, root, reply };
  }

  it("reads the channel, then a thread, then a reply's file", async () => {
    const { adapter, calls, chat, root, reply } = realAdapter();
    await adapter.initialize(chat as unknown as Parameters<typeof adapter.initialize>[0]);
    const saved: string[] = [];
    const tool = createChannelHistoryTool({
      adapterFor: () => adapter as unknown as SlackHistoryAdapter,
      saveFile: (_slug, messageId, filename, bytes) => {
        saved.push(`${messageId}/${filename}:${bytes.toString()}`);
        return `slack-inbound/${messageId}/${filename}`;
      },
      now: () => NOW,
    });
    const run = (input: Record<string, unknown>) =>
      (tool.execute as unknown as (input: unknown, context: unknown) => Promise<Result>)(input, {
        agent: { agentId: "hana" },
        requestContext: slackTurn(),
      });

    const channel = await run({ limit: 5, before: ts(NOW) });
    assert.deepEqual(calls[0], {
      method: "conversations.history",
      options: { token: "xoxb-test", channel: CHANNEL, limit: 5, latest: ts(NOW), inclusive: false },
    });
    assert.deepEqual(channel.messages, [{ id: root.ts, at: "2026-11-26 07:00 UTC", sender: "Aoi Tanaka", text: "会議の件", replies: 1 }]);
    assert.equal(channel.older, true);

    const thread = await run({ thread: root.ts });
    assert.equal(calls[1]!.method, "conversations.replies");
    assert.equal(calls[1]!.options.channel, CHANNEL);
    assert.equal(calls[1]!.options.ts, root.ts);
    assert.deepEqual(thread.messages?.map((m) => [m.sender, m.text, m.files]), [
      ["Aoi Tanaka", "会議の件", undefined],
      ["Mio Sato", "資料です", ["slides.pdf"]],
    ]);

    const files = await run({ files_of: reply.ts, thread: root.ts });
    assert.equal(calls[2]!.method, "conversations.replies");
    assert.equal(calls[2]!.options.latest, slackTsAfter(reply.ts));
    assert.deepEqual(files.files, [{ name: "slides.pdf", path: `slack-inbound/${reply.ts}/slides.pdf` }]);
    assert.deepEqual(saved, [`${reply.ts}/slides.pdf:slide`]);
  });
});
