import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { AgentChannels } from "@mastra/core/channels";
import { createLarkAdapter } from "@larksuite/vercel-chat-adapter";

import { isLinkOnlyCard, patchLarkCardMarkdown } from "./channels.js";
import {
  __clearReplyButtons,
  attachReplyButtons,
  installReplyButtons,
  MAX_REPLY_BUTTONS,
  normalizeReplyButton,
  replyButtonsMessage,
  ReplyButtonsProcessor,
  takeReplyButtons,
  type ReplyButton,
} from "./reply-buttons.js";

/** A request context for one channel turn, plus core's render context when given. */
function turnContext(
  channel: Record<string, unknown> | null,
  render?: { chatThread: { post: (m: unknown) => Promise<unknown> }; platform?: string },
): { get: (key: string) => unknown } {
  return {
    get: (key: string) =>
      key === "channel" ? channel : key === "__mastra_chat_channel_render" ? render : undefined,
  };
}

const groupTurn = { platform: "lark", threadId: "lark:oc_group:om_1", messageId: "om_1", isDM: false, userId: "ou_alice" };
const button = (n: number): ReplyButton => ({ label: `Doc ${n}`, url: `https://example.com/doc/${n}` });

const finalStep = { type: "step-finish", payload: { stepResult: { isContinued: false } } };
const toolStep = { type: "step-finish", payload: { stepResult: { isContinued: true } } };

beforeEach(() => __clearReplyButtons());

describe("normalizeReplyButton", () => {
  it("keeps http(s) links and trims the label", () => {
    assert.deepEqual(normalizeReplyButton({ label: "  Open\n report ", url: " https://example.com/r?id=1 " }), {
      label: "Open report",
      url: "https://example.com/r?id=1",
    });
  });

  it("refuses anything that is not a plain http(s) link", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "example.com/no-scheme", "https://user:pw@example.com/"]) {
      assert.ok("error" in normalizeReplyButton({ label: "x", url }), url);
    }
    assert.ok("error" in normalizeReplyButton({ label: "  ", url: "https://example.com" }), "empty label");
  });

  it("caps long labels", () => {
    const b = normalizeReplyButton({ label: "あ".repeat(60), url: "https://example.com" });
    assert.ok(!("error" in b) && b.label.length === 40 && b.label.endsWith("…"));
  });
});

describe("attach / take", () => {
  it("does nothing off a channel", () => {
    assert.equal(attachReplyButtons(turnContext(null), [button(1)]), null);
  });

  it("dedupes by URL and caps a turn at the limit", () => {
    const ctx = turnContext(groupTurn);
    const first = attachReplyButtons(ctx, [button(1), button(1), button(2)])!;
    assert.equal(first.attached.length, 2);
    assert.equal(first.skipped.length, 1);
    const more = attachReplyButtons(ctx, [button(3), button(4), button(5), button(6)])!;
    assert.equal(more.attached.length, MAX_REPLY_BUTTONS - 2);
    assert.deepEqual(more.skipped, [button(6)]);
    assert.equal(takeReplyButtons(ctx).length, MAX_REPLY_BUTTONS);
    assert.equal(takeReplyButtons(ctx).length, 0, "taken once");
  });

  it("keeps turns apart: another message in the same chat is another turn", () => {
    attachReplyButtons(turnContext(groupTurn), [button(1)]);
    const other = turnContext({ ...groupTurn, messageId: "om_2" });
    assert.deepEqual(takeReplyButtons(other), []);
    assert.equal(takeReplyButtons(turnContext(groupTurn)).length, 1);
  });
});

describe("ReplyButtonsProcessor", () => {
  it("posts the turn's buttons once, on the final step only", async () => {
    const posted: unknown[] = [];
    const ctx = turnContext(groupTurn, { chatThread: { post: async (m) => posted.push(m) }, platform: "lark" });
    attachReplyButtons(ctx, [button(1), button(2)]);
    const processor = new ReplyButtonsProcessor();
    await processor.processOutputStream({ part: toolStep, requestContext: ctx });
    assert.equal(posted.length, 0, "a step that continues into tools is not the end");
    await processor.processOutputStream({ part: finalStep, requestContext: ctx });
    assert.deepEqual(posted, [replyButtonsMessage([button(1), button(2)])]);
    await processor.processOutputStream({ part: finalStep, requestContext: ctx });
    assert.equal(posted.length, 1);
  });

  it("drops the buttons when the turn errors or is stopped", async () => {
    for (const type of ["error", "abort"]) {
      const posted: unknown[] = [];
      const ctx = turnContext(groupTurn, { chatThread: { post: async (m) => posted.push(m) } });
      attachReplyButtons(ctx, [button(1)]);
      const processor = new ReplyButtonsProcessor();
      await processor.processOutputStream({ part: { type }, requestContext: ctx });
      await processor.processOutputStream({ part: finalStep, requestContext: ctx });
      assert.equal(posted.length, 0, type);
    }
  });

  it("never fails the turn when the post fails", async () => {
    const ctx = turnContext(groupTurn, { chatThread: { post: async () => Promise.reject(new Error("429")) } });
    attachReplyButtons(ctx, [button(1)]);
    const part = await new ReplyButtonsProcessor().processOutputStream({ part: finalStep, requestContext: ctx });
    assert.equal(part, finalStep);
  });
});

describe("installReplyButtons", () => {
  it("puts the processor directly after core's channel renderer", () => {
    installReplyButtons();
    installReplyButtons();
    const get = (AgentChannels.prototype as unknown as { getOutputProcessors: (c?: unknown[]) => { id: string }[] })
      .getOutputProcessors;
    const processors = get.call({}, []);
    assert.deepEqual(processors.map((p) => p.id), ["chat-channel-render", "agent-os-reply-buttons"], "idempotent, ordered");
    assert.deepEqual(get.call({}, [{ id: "chat-channel-render" }]), [], "an agent's own renderer is left alone");
  });
});

describe("Lark rendering", () => {
  // The REAL adapter behind our patch; only the connected channel is faked.
  const makeAdapter = () => {
    const sent: Array<{ to: string; input: Record<string, unknown> }> = [];
    const adapter = patchLarkCardMarkdown(createLarkAdapter({ appId: "cli_test", appSecret: "secret", domain: "lark" }));
    (adapter as unknown as { channel: unknown }).channel = {
      send: async (to: string, input: Record<string, unknown>) => {
        sent.push({ to, input });
        return { messageId: "om_new" };
      },
    };
    return { adapter, sent };
  };

  it("draws reply buttons as open_url buttons in a real Lark card", async () => {
    const { adapter, sent } = makeAdapter();
    await adapter.postMessage("lark:oc_group:om_1", replyButtonsMessage([button(1), button(2)]) as never);
    const card = sent[0]?.input.card;
    assert.ok(card, "a card, not text");
    const json = JSON.stringify(card);
    assert.match(json, /"type":"open_url","default_url":"https:\/\/example.com\/doc\/1"/);
    assert.match(json, /"type":"open_url","default_url":"https:\/\/example.com\/doc\/2"/);
    assert.doesNotMatch(json, /"callback"/, "nothing that calls back into the agent");
  });

  it("still sends approval cards as text", async () => {
    const { adapter, sent } = makeAdapter();
    const approval = {
      type: "card",
      children: [
        { type: "text", content: "Requires approval to run." },
        {
          type: "actions",
          children: [
            { type: "button", id: "tool_approve:x", label: "Approve" },
            { type: "link-button", label: "Details", url: "https://example.com" },
          ],
        },
      ],
    };
    await adapter.postMessage("lark:oc_group:om_1", approval as never);
    assert.equal(sent[0]?.input.card, undefined);
    assert.equal(typeof sent[0]?.input.markdown, "string");
  });

  it("isLinkOnlyCard needs a link and no callback controls", () => {
    assert.equal(isLinkOnlyCard(replyButtonsMessage([button(1)]).card), true);
    assert.equal(isLinkOnlyCard({ type: "card", children: [{ type: "text", content: "hi" }] }), false);
    assert.equal(
      isLinkOnlyCard({ type: "card", children: [{ type: "actions", children: [{ type: "select", id: "s", options: [] }, { type: "link-button", label: "x", url: "https://x" }] }] }),
      false,
    );
  });

  it("stacks buttons one per row unless two short ones fit side by side", async () => {
    const rows = (buttons: ReplyButton[]) =>
      (replyButtonsMessage(buttons).card.children as { type: string; children: unknown[] }[])
        .filter((c) => c.type === "actions")
        .map((c) => c.children.length);
    assert.deepEqual(rows([button(1), button(2)]), [2]);
    assert.deepEqual(rows([1, 2, 3, 4, 5].map(button)), [1, 1, 1, 1, 1], "five in one row rendered as 'Open ···'");
    assert.deepEqual(rows([button(1), { label: "Open the quarterly sales report", url: "https://x" }]), [1, 1]);
    // Lark gets the native card: five full-width buttons, one per row.
    const { adapter, sent } = makeAdapter();
    await adapter.postMessage("lark:oc_group:om_1", replyButtonsMessage([1, 2, 3, 4, 5].map(button)) as never);
    const elements = (sent[0]?.input.card as { body: { elements: { tag: string; width: string }[] } }).body.elements;
    assert.deepEqual(elements.map((e) => [e.tag, e.width]), Array(5).fill(["button", "fill"]));
  });

  it("keeps every URL in the fallback text for channels without cards", () => {
    const { fallbackText } = replyButtonsMessage([button(1), button(2)], "Your sign-in link");
    assert.equal(fallbackText, "Your sign-in link\nDoc 1: https://example.com/doc/1\nDoc 2: https://example.com/doc/2");
  });
});
