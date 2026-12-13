import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { setLiveAgents } from "../live-agents.js";
import { __clearReplyButtons, replyButtonsMessage, takeReplyButtons } from "../reply-buttons.js";
import { showQrTool } from "./qr.js";
import { replyButtonsTool } from "./reply-buttons.js";

type Ctx = Parameters<NonNullable<typeof replyButtonsTool.execute>>[1];
type Out = { delivered: string; attached: number; note: string };

const run = (input: unknown, ctx: Ctx) =>
  (replyButtonsTool.execute as (i: unknown, c: Ctx) => Promise<Out>)(input, ctx);
const showQr = (input: unknown, ctx: Ctx) =>
  (showQrTool.execute as (i: unknown, c: Ctx) => Promise<{ shown: boolean; url: string; note?: string }>)(input, ctx);

function context(channel: Record<string, unknown> | null, agentSlug = "assistant"): Ctx {
  const entries: Record<string, unknown> = channel ? { channel } : { session_id: "s", user_id: "u" };
  return { agent: { agentId: agentSlug }, requestContext: { get: (k: string) => entries[k] } } as unknown as Ctx;
}

const dm = { platform: "lark", threadId: "lark:oc_dm:", messageId: "om_1", isDM: true, userId: "ou_alice" };
const group = { platform: "lark", threadId: "lark:oc_group:om_9", messageId: "om_9", isDM: false, userId: "ou_alice" };
const report = { label: "Open the report", url: "https://example.com/report/42" };

beforeEach(() => {
  __clearReplyButtons();
  setLiveAgents(new Map());
});

describe("reply_buttons", () => {
  it("queues buttons under the reply on a channel turn", async () => {
    const out = await run({ buttons: [report] }, context(dm));
    assert.equal(out.delivered, "under_reply");
    assert.equal(out.attached, 1);
    assert.deepEqual(takeReplyButtons(context(dm).requestContext), [report]);
  });

  it("says so off a channel instead of pretending", async () => {
    const out = await run({ buttons: [report] }, context(null));
    assert.equal(out.delivered, "none");
  });

  it("refuses a bad link and attaches nothing", async () => {
    await assert.rejects(run({ buttons: [report, { label: "x", url: "javascript:alert(1)" }] }, context(dm)), /only http\(s\)/);
    assert.deepEqual(takeReplyButtons(context(dm).requestContext), []);
  });

  it("sends a private link to the sender's DM, not the group", async () => {
    const posts: Array<{ threadId: string; message: unknown }> = [];
    setLiveAgents(
      new Map([
        [
          "assistant",
          {
            getChannels: () => ({
              adapters: {
                lark: {
                  openDM: async (userId: string) => `lark:${userId}:`,
                  postMessage: async (threadId: string, message: unknown) => posts.push({ threadId, message }),
                },
              },
            }),
          },
        ],
      ]) as never,
    );
    const out = await run({ buttons: [report], private: true, note: "Your report" }, context(group));
    assert.equal(out.delivered, "direct_message");
    assert.deepEqual(posts, [{ threadId: "lark:ou_alice:", message: replyButtonsMessage([report], "Your report") }]);
    assert.deepEqual(takeReplyButtons(context(group).requestContext), [], "nothing left for the group reply");
  });

  it("won't fall back to the group when a private send is impossible", async () => {
    await assert.rejects(run({ buttons: [report], private: true }, context(group)), /can't send the sender a private message/);
    assert.deepEqual(takeReplyButtons(context(group).requestContext), []);
  });

  it("a private link in a DM simply goes under the reply", async () => {
    const out = await run({ buttons: [report], private: true }, context(dm));
    assert.equal(out.delivered, "under_reply");
  });
});

describe("show_qr", () => {
  const signin = { url: "https://accounts.larksuite.com/device?code=ABCD", caption: "Lark にサインイン", code: "ABCD" };

  it("becomes a button on a channel turn, where no QR can be drawn", async () => {
    const out = await showQr(signin, context(dm));
    assert.equal(out.shown, true);
    assert.match(out.note ?? "", /button under your reply/);
    assert.match(out.note ?? "", /ABCD/, "the code still has to be said");
    assert.deepEqual(takeReplyButtons(context(dm).requestContext), [{ label: "Lark にサインイン", url: signin.url }]);
  });

  it("is unchanged in the web app, which draws the QR from the call", async () => {
    const out = await showQr(signin, context(null));
    assert.deepEqual(out, { shown: true, url: signin.url });
  });
});
