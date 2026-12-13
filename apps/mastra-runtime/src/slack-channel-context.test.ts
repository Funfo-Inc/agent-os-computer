import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { createSlackAdapter } from "@chat-adapter/slack";

import type { HydratableMessage } from "./lark-attachments.js";
import { groupContextStatusFor, resetGroupContextStatusForTests, type GroupMessageLike } from "./lark-group-thread.js";
import {
  createSlackChannelContext,
  isSlackChatter,
  isTopLevelSlackMessage,
  resetSlackChannelContextForTests,
  slackChannelOf,
  slackSenderLabel,
  type FetchSlackChannelMessages,
} from "./slack-channel-context.js";
import { SLACK_ANSWER_MARKER } from "./slack-questions.js";

const CHANNEL = "C0CKA364PPA";
const NOW = Date.parse("2026-11-26T09:00:00Z");
const HOUR = 3_600_000;

/** A Slack id for a moment: seconds and microseconds. */
function ts(at: number): string {
  return (at / 1000).toFixed(6);
}

type Extra = {
  subtype?: string;
  threadTs?: string;
  replies?: number;
  attachments?: GroupMessageLike["attachments"];
  author?: Partial<GroupMessageLike["author"]> & { isBot?: boolean };
  raw?: Record<string, unknown>;
};

function said(at: number, text: string, name = "Aoi", extra: Extra = {}): GroupMessageLike {
  return {
    id: ts(at),
    text,
    raw: {
      ts: ts(at),
      ...(extra.subtype ? { subtype: extra.subtype } : {}),
      ...(extra.threadTs ? { thread_ts: extra.threadTs } : {}),
      ...(extra.replies ? { reply_count: extra.replies, thread_ts: ts(at) } : {}),
      ...extra.raw,
    },
    author: { userId: `U_${name.toUpperCase()}`, fullName: name, userName: name.toLowerCase(), ...extra.author },
    metadata: { dateSent: new Date(at) },
    attachments: extra.attachments ?? [],
  };
}

const mentionAt = NOW;
const mention = (text = "@Hana register the receipt I posted above", extra: Extra = {}) => said(mentionAt, text, "Ren", extra);
const channelThread = { id: `slack:${CHANNEL}:${ts(mentionAt)}`, channelId: `slack:${CHANNEL}`, isDM: false };

function picture(name: string): GroupMessageLike["attachments"][number] {
  return {
    type: "image",
    name,
    mimeType: "image/jpeg",
    size: 1234,
    url: `https://files.slack.com/files-pri/T1-F1/${name}`,
    fetchData: async () => Buffer.from(name),
  };
}

/** The real hydrator's contract: our own address replaces Slack's, the bytes leave, a note names the saved path. */
function hydrator(calls: string[] = []) {
  return async (message: HydratableMessage): Promise<void> => {
    calls.push(message.id);
    for (const attachment of message.attachments) {
      attachment.url = `https://app.example/api/attachments/${attachment.name}?sig=x`;
      delete attachment.fetchData;
      const note = `[attached: ${attachment.name} — original file saved to workspace path: slack-inbound/${message.id}/${attachment.name}]`;
      message.text = message.text ? `${message.text}\n${note}` : note;
    }
  };
}

function setup(
  history: GroupMessageLike[],
  options: { nextCursor?: string; hydrate?: (message: HydratableMessage) => Promise<void>; fail?: Error; hang?: boolean } = {},
) {
  const requests: Array<{ channelId: string; limit: number; cursor?: string }> = [];
  const fetchChannelMessages: FetchSlackChannelMessages = async (channelId, opts) => {
    requests.push({ channelId, limit: opts.limit, cursor: opts.cursor });
    if (options.hang) return new Promise(() => {});
    if (options.fail) throw options.fail;
    return { messages: history, nextCursor: options.nextCursor };
  };
  const context = createSlackChannelContext({
    agentSlug: "hana",
    fetchChannelMessages,
    hydrate: options.hydrate,
    limits: { timeoutMs: 50 },
    now: () => NOW,
  });
  return { context, requests };
}

describe("a mention in a Slack channel", () => {
  beforeEach(() => {
    resetGroupContextStatusForTests();
    resetSlackChannelContextForTests();
  });

  it("gets the channel's recent messages above it, oldest first, with names", async () => {
    const { context, requests } = setup([
      said(NOW - 3 * HOUR, "領収書をアップします", "Aoi"),
      said(NOW - 2 * HOUR, "了解です", "Hana", { author: { isMe: true } }),
    ]);
    const message = mention();
    const turn = await context.prepare(channelThread, message);

    assert.equal(turn?.thread, channelThread, "the thread is not re-keyed: a mention keeps its own Slack thread");
    assert.deepEqual(requests, [{ channelId: `slack:${CHANNEL}`, limit: 30, cursor: ts(mentionAt) }]);
    const lines = message.text.split("\n");
    assert.match(lines[0]!, /^\[Group context — the 2 most recent messages in this Slack channel from the last 24 hours, oldest first\./);
    assert.equal(lines[1], "- 2026-11-26 06:00 UTC · Aoi: 領収書をアップします");
    assert.equal(lines[2], "- 2026-11-26 07:00 UTC · Hana (you): 了解です");
    assert.equal(lines[3], "[End of group context]");
    assert.equal(lines.at(-1), "@Hana register the receipt I posted above");
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "included", count: 2, firstWindow: true, truncated: false });
  });

  it("leaves a direct message, a reply inside a thread and a button press alone", async () => {
    const { context, requests } = setup([said(NOW - HOUR, "hello")]);
    assert.equal(await context.prepare({ id: "slack:D9", channelId: "slack:D9", isDM: true }, mention()), null);

    const reply = mention("go on", { threadTs: ts(NOW - HOUR) });
    assert.equal(await context.prepare(channelThread, reply), null);
    assert.equal(reply.text, "go on");

    const press = mention("[Answer: Register it]", { raw: { [SLACK_ANSWER_MARKER]: true } });
    assert.equal(await context.prepare(channelThread, press), null);

    assert.deepEqual(requests, [], "none of them reads the channel");
    assert.equal(groupContextStatusFor(reply.id), null);
  });

  it("leaves out Slack's own notices and anything older than a day", async () => {
    const { context } = setup([
      said(NOW - 30 * HOUR, "from the day before"),
      said(NOW - 5 * HOUR, "", "Mio", { subtype: "channel_join" }),
      said(NOW - 4 * HOUR, "a reminder", "Reminder", { subtype: "bot_message", author: { isBot: true } }),
      said(NOW - HOUR, "still here"),
    ]);
    const message = mention();
    await context.prepare(channelThread, message);
    assert.doesNotMatch(message.text, /from the day before/);
    assert.doesNotMatch(message.text, /Mio/);
    assert.match(message.text, /Reminder: a reminder/);
    assert.match(message.text, /Aoi: still here/);
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "included", count: 2, firstWindow: true, truncated: false });
  });

  it("says when the day holds more than it read", async () => {
    const { context } = setup([said(NOW - 2 * HOUR, "one"), said(NOW - HOUR, "two")], { nextCursor: ts(NOW - 2 * HOUR) });
    const message = mention();
    await context.prepare(channelThread, message);
    assert.match(message.text, /\(older messages beyond these were not loaded\)/);
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "included", count: 2, firstWindow: true, truncated: true });
  });

  it("is not cut when what Slack still holds is older than a day", async () => {
    const { context } = setup([said(NOW - 30 * HOUR, "old"), said(NOW - HOUR, "new")], { nextCursor: ts(NOW - 30 * HOUR) });
    const message = mention();
    await context.prepare(channelThread, message);
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "included", count: 1, firstWindow: true, truncated: false });
  });

  it("says so when nothing was said before it", async () => {
    const { context } = setup([said(NOW - 40 * HOUR, "long ago")]);
    const message = mention("@Hana hello");
    const turn = await context.prepare(channelThread, message);
    assert.equal(message.text, "@Hana hello");
    assert.ok(turn);
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "empty", firstWindow: true });
  });

  it("points at a thread's replies instead of loading them", async () => {
    const root = said(NOW - HOUR, "会議の件", "Aoi", { replies: 3 });
    const { context } = setup([root]);
    const message = mention();
    await context.prepare(channelThread, message);
    assert.match(message.text, new RegExp(`Aoi: 会議の件\\n  \\[3 replies in its thread — \`channel_history\` with thread "${root.id.replace(".", "\\.")}" reads them\\]`));
  });

  it("cuts one very long message, not the rest", async () => {
    const { context } = setup([said(NOW - HOUR, "x".repeat(5000)), said(NOW - HOUR / 2, "short")]);
    const message = mention();
    await context.prepare(channelThread, message);
    assert.match(message.text, /x{1500}… \(cut\)/);
    assert.doesNotMatch(message.text, /x{1501}/);
    assert.match(message.text, /Aoi: short/);
  });

  it("runs the mention without the block when Slack fails, and says so", async () => {
    const { context } = setup([], { fail: new Error("ratelimited") });
    const message = mention("@Hana hello");
    const turn = await context.prepare(channelThread, message);
    assert.ok(turn, "the mention still runs");
    assert.equal(message.text, "@Hana hello");
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "error" });
  });

  it("does not hold a mention up when Slack takes too long", async () => {
    const { context } = setup([], { hang: true });
    const message = mention("@Hana hello");
    const started = Date.now();
    await context.prepare(channelThread, message);
    assert.ok(Date.now() - started < 2_000);
    assert.equal(message.text, "@Hana hello");
    assert.deepEqual(groupContextStatusFor(message.id), { kind: "error" });
  });
});

describe("pictures of a Slack channel's recent messages", () => {
  beforeEach(() => {
    resetGroupContextStatusForTests();
    resetSlackChannelContextForTests();
  });

  it("shows the model the newest ones and names where each was saved", async () => {
    const calls: string[] = [];
    const receipt = said(NOW - HOUR, "今日の領収書です", "Aoi", { attachments: [picture("receipt.jpg")] });
    const { context } = setup([receipt], { hydrate: hydrator(calls) });
    const message = mention();
    await context.prepare(channelThread, message);

    assert.deepEqual(calls, [receipt.id]);
    assert.equal(message.attachments.length, 1);
    assert.equal(message.attachments[0]!.url, "https://app.example/api/attachments/receipt.jpg?sig=x");
    assert.equal(message.attachments[0]!.fetchData, undefined);
    assert.match(
      message.text,
      new RegExp(`Aoi: 今日の領収書です\\n  \\[attached: receipt\\.jpg — original file saved to workspace path: slack-inbound/${receipt.id.replace(".", "\\.")}/receipt\\.jpg\\]`),
    );
  });

  it("loads five at most, newest first, and names the rest", async () => {
    const calls: string[] = [];
    const history = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      said(NOW - (8 - n) * HOUR, `photo ${n}`, "Aoi", { attachments: [picture(`p${n}.jpg`)] }),
    );
    const { context } = setup(history, { hydrate: hydrator(calls) });
    const message = mention();
    await context.prepare(channelThread, message);

    assert.deepEqual(calls, history.slice(2).reverse().map((m) => m.id), "the five newest, newest first");
    assert.equal(message.attachments.length, 5);
    assert.match(message.text, new RegExp(`photo 1\\n  \\[not loaded: p1\\.jpg — \`channel_history\` with files_of "${history[0]!.id.replace(".", "\\.")}" saves it to your files\\]`));
    assert.match(message.text, /photo 2\n {2}\[not loaded: p2\.jpg/);
    assert.match(message.text, /photo 3\n {2}\[attached: p3\.jpg/);
  });

  it("counts one message's several pictures against the same five", async () => {
    const calls: string[] = [];
    const album = said(NOW - 2 * HOUR, "album", "Aoi", { attachments: ["a", "b", "c", "d"].map((n) => picture(`${n}.jpg`)) });
    const newer = said(NOW - HOUR, "two more", "Mio", { attachments: [picture("x.jpg"), picture("y.jpg")] });
    const { context } = setup([album, newer], { hydrate: hydrator(calls) });
    const message = mention();
    await context.prepare(channelThread, message);

    assert.deepEqual(message.attachments.map((att) => att.name), ["x.jpg", "y.jpg", "a.jpg", "b.jpg", "c.jpg"]);
    assert.match(message.text, /\[not loaded: d\.jpg — `channel_history` with files_of "[\d.]+" saves it to your files\]/);
  });

  it("does not download or copy the same picture again on the next mention", async () => {
    const calls: string[] = [];
    const receipt = said(NOW - HOUR, "receipt", "Aoi", { attachments: [picture("receipt.jpg")] });
    const { context } = setup([receipt], { hydrate: hydrator(calls) });
    const first = mention();
    await context.prepare(channelThread, first);
    const second = said(NOW + 60_000, "@Hana and the total?", "Ren");
    await context.prepare({ ...channelThread, id: `slack:${CHANNEL}:${second.id}` }, second);

    assert.deepEqual(calls, [receipt.id], "loaded once");
    assert.equal(second.attachments.length, 1);
    assert.equal(second.attachments[0]!.url, "https://app.example/api/attachments/receipt.jpg?sig=x");
    assert.notEqual(second.attachments[0], first.attachments[0], "each mention gets its own copy of the entry");
    assert.match(second.text, /\[attached: receipt\.jpg — original file saved to workspace path:/);
  });

  it("never hands core a picture that still carries bytes", async () => {
    // The hydrator's fallback when no address could be made: a capped copy in
    // `fetchData`. Several of those in one stored message sink the write.
    const inline = async (message: HydratableMessage): Promise<void> => {
      for (const attachment of message.attachments) attachment.fetchData = async () => Buffer.from("capped");
      message.text = "[attached: receipt.jpg — original file saved to workspace path: slack-inbound/x/receipt.jpg]";
    };
    const { context } = setup([said(NOW - HOUR, "receipt", "Aoi", { attachments: [picture("receipt.jpg")] })], { hydrate: inline });
    const message = mention();
    await context.prepare(channelThread, message);
    assert.equal(message.attachments.length, 0);
    assert.match(message.text, /saved to workspace path: slack-inbound\/x\/receipt\.jpg/, "the agent can still open the saved file");
  });

  it("keeps a file the model can't be shown out of the attachments, with its note", async () => {
    // What the hydrator does with a spreadsheet: saved, noted, Slack's own
    // address left on it (which only the bot token can open).
    const sheet = async (message: HydratableMessage): Promise<void> => {
      for (const attachment of message.attachments) delete attachment.fetchData;
      message.text = "[file received and saved to workspace path: slack-inbound/x/costs.xlsx (application/vnd.ms-excel, 10 bytes) — read it from there]";
    };
    const file: GroupMessageLike["attachments"][number] = {
      type: "file",
      name: "costs.xlsx",
      mimeType: "application/vnd.ms-excel",
      url: "https://files.slack.com/files-pri/T1-F2/costs.xlsx",
      fetchData: async () => Buffer.from("x"),
    };
    const { context } = setup([said(NOW - HOUR, "costs", "Aoi", { attachments: [file] })], { hydrate: sheet });
    const message = mention();
    await context.prepare(channelThread, message);
    assert.equal(message.attachments.length, 0);
    assert.match(message.text, /Aoi: costs\n {2}\[file received and saved to workspace path: slack-inbound\/x\/costs\.xlsx/);
  });

  it("names a picture it could not load, and tries again next time", async () => {
    let attempts = 0;
    const flaky = async (message: HydratableMessage): Promise<void> => {
      attempts += 1;
      if (attempts === 1) throw new Error("download failed");
      await hydrator()(message);
    };
    const receipt = said(NOW - HOUR, "receipt", "Aoi", { attachments: [picture("receipt.jpg")] });
    const { context } = setup([receipt], { hydrate: flaky });
    const first = mention();
    await context.prepare(channelThread, first);
    assert.equal(first.attachments.length, 0);
    assert.match(first.text, /\[not loaded: receipt\.jpg — `channel_history` with files_of/);

    const second = said(NOW + 60_000, "@Hana again", "Ren");
    await context.prepare(channelThread, second);
    assert.equal(attempts, 2);
    assert.equal(second.attachments.length, 1);
  });

  it("names files and loads none without a hydrator", async () => {
    const { context } = setup([said(NOW - HOUR, "", "Aoi", { attachments: [picture("receipt.jpg")] })]);
    const message = mention();
    await context.prepare(channelThread, message);
    assert.equal(message.attachments.length, 0);
    assert.match(message.text, /Aoi: \[not loaded: receipt\.jpg — /);
  });
});

describe("slack channel helpers", () => {
  it("reads the channel out of a thread or channel id", () => {
    assert.equal(slackChannelOf("slack:C0CKA364PPA:1795679660.054549"), "C0CKA364PPA");
    assert.equal(slackChannelOf("slack:C0CKA364PPA"), "C0CKA364PPA");
    assert.equal(slackChannelOf("slack:D9"), "D9");
    assert.equal(slackChannelOf("lark:oc_1"), null);
    assert.equal(slackChannelOf("slack:"), null);
  });

  it("tells a thread's first message from a reply", () => {
    assert.equal(isTopLevelSlackMessage({ raw: { ts: "1.1" } }), true);
    assert.equal(isTopLevelSlackMessage({ raw: { ts: "1.1", thread_ts: "1.1" } }), true);
    assert.equal(isTopLevelSlackMessage({ raw: { ts: "2.2", thread_ts: "1.1" } }), false);
  });

  it("tells a message from Slack's own notice", () => {
    assert.equal(isSlackChatter({ raw: { ts: "1.1" } }), true);
    assert.equal(isSlackChatter({ raw: { subtype: "file_share" } }), true);
    assert.equal(isSlackChatter({ raw: { subtype: "thread_broadcast" } }), true);
    assert.equal(isSlackChatter({ raw: { subtype: "channel_join" } }), false);
    assert.equal(isSlackChatter({ raw: { subtype: "channel_topic" } }), false);
  });

  it("never shows a raw Slack id as a name", () => {
    assert.equal(slackSenderLabel({ userId: "U1", fullName: "Aoi Tanaka", userName: "aoi" }), "Aoi Tanaka");
    assert.equal(slackSenderLabel({ userId: "U1", userName: "aoi" }), "aoi");
    assert.equal(slackSenderLabel({ userId: "U0CKA364PPA", fullName: "U0CKA364PPA", userName: "U0CKA364PPA" }), "someone");
    assert.equal(slackSenderLabel({ userId: "B1", fullName: "unknown", userName: "unknown", isBot: true } as never), "an app");
  });
});

describe("the real Slack adapter reads a channel for the mention", () => {
  beforeEach(() => {
    resetGroupContextStatusForTests();
    resetSlackChannelContextForTests();
  });

  it("asks Slack for the 30 messages before the mention and parses what comes back", async () => {
    const calls: Array<{ method: string; options: Record<string, unknown> }> = [];
    const state = { getList: async () => [], appendToList: async () => {}, get: async () => null, set: async () => {} };
    const chat = {
      getState: () => state,
      getLogger: () => ({ debug() {}, info() {}, warn() {}, error() {}, child() { return this; } }),
    };
    const adapter = createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT", agentView: true });
    // No test may reach Slack: anything but the history call below is refused
    // at `makeRequest`, which every Web API call goes through.
    (adapter as unknown as { _client: { makeRequest: (url: string) => Promise<never> } })._client.makeRequest = async (url: string) => {
      calls.push({ method: url, options: {} });
      throw new Error(`unexpected Slack API call: ${url}`);
    };
    // The client's methods are bound when it is built, so the stand-in
    // replaces the method itself.
    (adapter as unknown as { _client: { conversations: { history: (options: Record<string, unknown>) => Promise<unknown> } } })._client.conversations.history =
      async (options) => {
        calls.push({ method: "conversations.history", options });
        return {
          ok: true,
          has_more: false,
          // Slack answers newest first.
          messages: [
            { type: "message", user: "U_AOI", text: "今日の領収書です", ts: ts(NOW - HOUR), files: [{ id: "F1", name: "receipt.jpg", mimetype: "image/jpeg", size: 10, url_private: "https://files.slack.com/files-pri/T1-F1/receipt.jpg" }] },
            { type: "message", subtype: "channel_join", user: "U_MIO", text: "<@U_MIO> has joined the channel", ts: ts(NOW - 2 * HOUR) },
            { type: "message", user: "U_BOT", bot_id: "B_BOT", text: "登録しました。", ts: ts(NOW - 3 * HOUR), thread_ts: ts(NOW - 3 * HOUR), reply_count: 2 },
          ],
        };
      };
    (adapter as unknown as { lookupUser: (id: string) => Promise<unknown> }).lookupUser = async (id: string) =>
      id === "U_AOI" ? { displayName: "aoi", realName: "Aoi Tanaka" } : { displayName: "hana", realName: "Hana" };
    await adapter.initialize(chat as unknown as Parameters<typeof adapter.initialize>[0]);

    const context = createSlackChannelContext({
      agentSlug: "hana",
      fetchChannelMessages: ((channelId, options) => adapter.fetchChannelMessages(channelId, options)) as FetchSlackChannelMessages,
      hydrate: hydrator(),
      now: () => NOW,
    });
    const message = mention();
    await context.prepare(channelThread, message);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.method, "conversations.history");
    assert.equal(calls[0]!.options.channel, CHANNEL);
    assert.equal(calls[0]!.options.limit, 30);
    assert.equal(calls[0]!.options.latest, ts(mentionAt), "only what came before the mention");
    assert.equal(calls[0]!.options.inclusive, false);

    const lines = message.text.split("\n");
    assert.match(lines[0]!, /the 2 most recent messages in this Slack channel/);
    assert.match(lines[1]!, /^- 2026-11-26 06:00 UTC · Hana \(you\): 登録しました。$/);
    assert.match(lines[2]!, /^ {2}\[2 replies in its thread — `channel_history` with thread "/);
    assert.match(lines[3]!, /^- 2026-11-26 08:00 UTC · Aoi Tanaka: 今日の領収書です$/);
    assert.match(lines[4]!, /^ {2}\[attached: receipt\.jpg — original file saved to workspace path: /);
    assert.equal(message.attachments.length, 1, "the receipt's picture is handed to the turn");
    assert.doesNotMatch(message.text, /has joined the channel/);
  });
});
