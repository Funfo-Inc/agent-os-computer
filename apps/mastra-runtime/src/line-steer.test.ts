import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RequestContext } from "@mastra/core/request-context";

import {
  LINE_JOINED_NOTE,
  LINE_SENT_IN_TURN_NOTE,
  LineSteerNotes,
  RECENT_REPLY_MS,
  recentReplyNote,
  type LineReplies,
} from "./line-steer.js";

const NOW = 5_000_000;

type Message = Record<string, unknown>;

const customer = (id: string): Message => ({
  id,
  role: "signal",
  content: { parts: [], metadata: { signal: { id, type: "user" } } },
});
const reminder = (id: string): Message => ({
  id,
  role: "signal",
  content: { parts: [], metadata: { signal: { id, type: "system-reminder" } } },
});
const answer = (id: string): Message => ({ id, role: "assistant", content: { parts: [] } });

function replies(options: { lastSent?: number | null; held?: number; withStaff?: boolean } = {}) {
  const log: string[] = [];
  let held = options.held ?? 0;
  const fake: LineReplies = {
    withStaff: () => options.withStaff === true,
    lastSentTime: () => options.lastSent ?? null,
    settleHeld: async () => {
      log.push("settle");
    },
    dropHeldText: () => {
      log.push("drop");
      const dropped = held;
      held = 0;
      return dropped;
    },
  };
  return { fake, log };
}

function lineContext(channel: Record<string, unknown> = {}) {
  const requestContext = new RequestContext();
  requestContext.set("channel", { platform: "line", isDM: true, threadId: "line:Ucustomer", messageId: "m1", ...channel });
  return requestContext;
}

/** One turn: the same processor state across its steps, as core keeps it. */
function turn(fake: LineReplies, requestContext = lineContext()) {
  const processor = new LineSteerNotes({ agentSlug: "support", replies: () => fake, now: () => NOW });
  const state: Record<string, unknown> = {};
  let stepNumber = 0;
  return async (messages: Message[]) => {
    const result = await processor.processInputStep({
      requestContext,
      stepNumber: stepNumber++,
      state,
      messages,
      systemMessages: [{ role: "system", content: "Answer." }],
    } as never);
    const added = result?.systemMessages?.slice(1) ?? [];
    return added.map((message) => (message as { content: string }).content);
  };
}

describe("LineSteerNotes", () => {
  it("drops the held words and asks for one reply when the customer's message joins the turn", async () => {
    const { fake, log } = replies({ held: 1 });
    const step = turn(fake);
    assert.deepEqual(await step([customer("u1")]), []);
    assert.deepEqual(await step([customer("u1"), answer("a1"), customer("u2")]), [LINE_JOINED_NOTE]);
    assert.deepEqual(log, ["settle", "drop"]);
    // Every later step of the turn keeps the note (core resets system messages each step).
    assert.deepEqual(await step([customer("u1"), answer("a1"), customer("u2"), answer("a2")]), [LINE_JOINED_NOTE]);
    assert.deepEqual(log, ["settle", "drop"], "no second drop without a new message");
  });

  it("says part of the reply already went out when nothing was held any more", async () => {
    const { fake } = replies({ lastSent: NOW + 1 });
    const step = turn(fake);
    await step([customer("u1")]);
    assert.deepEqual(await step([customer("u1"), answer("a1"), customer("u2")]), [LINE_SENT_IN_TURN_NOTE]);
  });

  it("adds nothing when a message joins before anything was written or sent", async () => {
    const { fake, log } = replies({ lastSent: NOW - 60_000 });
    const step = turn(fake);
    await step([customer("u1")]);
    assert.deepEqual(await step([customer("u1"), customer("u2")]), []);
    assert.deepEqual(log, ["settle", "drop"]);
  });

  it("tells a turn its last reply went out seconds before the message came in", async () => {
    const { fake } = replies({ lastSent: NOW - 12_000 });
    const step = turn(fake);
    assert.deepEqual(await step([customer("u0"), answer("a0"), customer("u1")]), [recentReplyNote(12_000)]);
    assert.match(recentReplyNote(12_000), /12 seconds before this message came in/);
    assert.match(recentReplyNote(1_000), /1 second before/);
    assert.match(recentReplyNote(200), /just before this message came in/);
  });

  it("says nothing of a reply sent longer ago", async () => {
    const { fake } = replies({ lastSent: NOW - RECENT_REPLY_MS - 1 });
    const step = turn(fake);
    assert.deepEqual(await step([customer("u0"), answer("a0"), customer("u1")]), []);
  });

  it("says nothing of a recent reply in a turn a reminder started", async () => {
    const { fake } = replies({ lastSent: NOW - 5_000 });
    const step = turn(fake);
    assert.deepEqual(await step([customer("u1"), reminder("r1")]), []);
  });

  it("doesn't take an older message brought back into the conversation for one that joined", async () => {
    const { fake, log } = replies({ held: 1 });
    const step = turn(fake);
    await step([customer("u1")]);
    const recalled = { ...customer("u0"), createdAt: new Date(NOW - 3_600_000) };
    assert.deepEqual(await step([recalled, customer("u1"), answer("a1")]), []);
    assert.deepEqual(log, []);
    const joined = { ...customer("u2"), createdAt: new Date(NOW + 4_000).toISOString() };
    assert.deepEqual(await step([recalled, customer("u1"), answer("a1"), joined]), [LINE_JOINED_NOTE]);
  });

  it("in a group, asks for one reply when the member's mention joins, and says nothing of recent replies", async () => {
    const group = replies({ held: 1, lastSent: NOW - 1_000 });
    const groupStep = turn(group.fake, lineContext({ isDM: false, threadId: "line:Cgroup1" }));
    assert.deepEqual(await groupStep([customer("u1")]), [], "the last reply may have gone to someone else");
    assert.deepEqual(await groupStep([customer("u1"), answer("a1"), customer("u2")]), [LINE_JOINED_NOTE]);
    assert.deepEqual(group.log, ["settle", "drop"]);
  });

  it("leaves chats with staff and other platforms alone", async () => {
    const staff = replies({ held: 1, lastSent: NOW - 1_000, withStaff: true });
    const staffStep = turn(staff.fake);
    await staffStep([customer("u1")]);
    assert.deepEqual(await staffStep([customer("u1"), customer("u2")]), []);
    assert.deepEqual(staff.log, []);

    const lark = replies({ held: 1, lastSent: NOW - 1_000 });
    const larkStep = turn(lark.fake, lineContext({ platform: "lark" }));
    await larkStep([customer("u1")]);
    assert.deepEqual(await larkStep([customer("u1"), customer("u2")]), []);
    assert.deepEqual(lark.log, []);

    const web = new LineSteerNotes({ agentSlug: "support", replies: () => lark.fake });
    assert.equal(
      await web.processInputStep({ requestContext: new RequestContext(), stepNumber: 0, state: {}, messages: [], systemMessages: [] } as never),
      undefined,
    );
  });

  it("does nothing for an agent with no LINE connection", async () => {
    const processor = new LineSteerNotes({ agentSlug: "nobody", replies: () => undefined });
    const result = await processor.processInputStep({
      requestContext: lineContext(),
      stepNumber: 0,
      state: {},
      messages: [customer("u1")],
      systemMessages: [],
    } as never);
    assert.equal(result, undefined);
  });
});
