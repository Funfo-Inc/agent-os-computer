/**
 * A WeChat turn acts as the member who connected the WeChat (channel-member.ts):
 * the member lands on the turn before the run is built, so the member-only tools
 * stay offered (member-only-tools.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  channelMemberLookup,
  clearChannelMemberCache,
  parseChannelMember,
  withChannelMember,
  type ChannelMember,
} from "./channel-member.js";
import { channelTurnWithoutMember } from "./member-only-tools.js";

const WEI: ChannelMember = { userId: "user-1", email: "member@example.com" };

function requestContext(initial: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries(initial));
  return { get: (key: string) => values.get(key), set: (key: string, value: unknown) => void values.set(key, value), values };
}

test("parses the control plane's answer", () => {
  assert.deepEqual(parseChannelMember({ userId: " user-1 ", email: "member@example.com" }), WEI);
  assert.deepEqual(parseChannelMember({ userId: "user-1", email: "" }), { userId: "user-1", email: null });
  assert.equal(parseChannelMember(null), null);
  assert.equal(parseChannelMember({ userId: "" }), null);
  assert.equal(parseChannelMember("user-1"), null);
});

test("caches a member for 5 minutes and no member for 30 seconds", async () => {
  clearChannelMemberCache();
  let clock = 0;
  let calls = 0;
  let answer: ChannelMember | null = null;
  const lookup = channelMemberLookup("sakura", "wechat", async () => {
    calls += 1;
    return answer;
  }, () => clock);

  assert.equal(await lookup(), null);
  clock = 29_000;
  assert.equal(await lookup(), null);
  assert.equal(calls, 1);
  answer = WEI;
  clock = 31_000;
  assert.deepEqual(await lookup(), WEI);
  assert.equal(calls, 2);
  clock = 31_000 + 4 * 60_000;
  assert.deepEqual(await lookup(), WEI);
  assert.equal(calls, 2);
  clock = 31_000 + 6 * 60_000;
  answer = null;
  assert.equal(await lookup(), null, "access removed: no member after the recheck");
  assert.equal(calls, 3);
});

test("a failed lookup keeps the last answer", async () => {
  clearChannelMemberCache();
  let clock = 0;
  let fail = false;
  const lookup = channelMemberLookup("sakura", "wechat", async () => {
    if (fail) throw new Error("control plane down");
    return WEI;
  }, () => clock);
  assert.deepEqual(await lookup(), WEI);
  fail = true;
  clock = 10 * 60_000;
  assert.deepEqual(await lookup(), WEI);
  clearChannelMemberCache();
  assert.equal(await lookup(), null, "nothing to fall back on");
});

test("stamps the member on the turn before the run is built", async () => {
  const rc = requestContext({ channel: { platform: "wechat", isDM: true, userId: "o9cq_wx" } });
  assert.equal(channelTurnWithoutMember(rc), true);
  let seenAtRun: unknown = null;
  const handlers = withChannelMember({}, async () => WEI);
  const handler = handlers.onDirectMessage;
  assert.equal(typeof handler, "function");
  await (handler as Function)({}, { text: "hi" }, async () => {
    seenAtRun = rc.get("user_id");
  }, { requestContext: rc });
  assert.equal(seenAtRun, "user-1");
  assert.equal(rc.get("user_email"), "member@example.com");
  assert.equal(channelTurnWithoutMember(rc), false, "the member-only tools stay offered");
});

test("runs the inner handler, and leaves the turn alone without a member", async () => {
  const rc = requestContext({ channel: { platform: "wechat", isDM: true } });
  const order: string[] = [];
  const handlers = withChannelMember(
    {
      onDirectMessage: async (_thread, _message, defaultHandler) => {
        order.push(`inner sees ${String(rc.get("user_id"))}`);
        await defaultHandler(_thread, _message);
      },
      onMention: false,
    },
    async () => null,
  );
  await (handlers.onDirectMessage as Function)({}, {}, async () => void order.push("run"), { requestContext: rc });
  assert.deepEqual(order, ["inner sees undefined", "run"]);
  assert.equal(rc.values.has("user_id"), false);
  assert.equal(channelTurnWithoutMember(rc), true);
  assert.equal(handlers.onMention, false, "a disabled handler stays disabled");
});

test("a lookup that throws never blocks the turn", async () => {
  const rc = requestContext({ channel: { platform: "wechat", isDM: true } });
  let ran = false;
  const handlers = withChannelMember({}, async () => {
    throw new Error("boom");
  });
  await (handlers.onSubscribedMessage as Function)({}, {}, async () => void (ran = true), { requestContext: rc });
  assert.equal(ran, true);
  assert.equal(rc.values.has("user_id"), false);
});
