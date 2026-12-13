import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ToolCallFilter } from "@mastra/core/processors";

import { ChannelPostNotes, cardNote, questionNote, withChannelPostNotes } from "./channel-post-notes.js";

const CARD = {
  spec: {
    root: "card",
    elements: {
      card: { type: "Card", props: { title: "領収書の登録確認", subtitle: "未登録" }, children: ["fields", "note"] },
      fields: { type: "Fields", children: ["amount", "payee"] },
      amount: { type: "Field", props: { label: "金額（税込）", value: "¥24,530" } },
      payee: { type: "Field", props: { label: "支払先", value: "French Omoto" } },
      note: { type: "Text", props: { content: "重複の可能性があります。" } },
    },
  },
};

const QUESTION = {
  question: "この内容で登録してよいですか？",
  options: [{ label: "この内容で登録" }, { label: "修正する" }],
  fields: [{ label: "利用日", value: "2026-11-11" }],
  choices: [{ label: "プロジェクト名", options: ["③岩国包括", "④岩国オンライン"], selected: ["③岩国包括"], multiple: true }],
};

type Message = { role: string; content: unknown };

const call = (id: string, toolName: string, input: unknown) => ({ type: "tool-call", toolCallId: id, toolName, input });
const result = (id: string, toolName: string, value: unknown) => ({
  type: "tool-result",
  toolCallId: id,
  toolName,
  output: { type: "json", value },
});

/** A channel thread: one earlier turn that posted a card and a question, then the press. */
function thread(overrides: { cardResult?: unknown; questionResult?: unknown } = {}): Message[] {
  return [
    { role: "system", content: "You are Hana." },
    { role: "user", content: [{ type: "text", text: "はい" }] },
    {
      role: "assistant",
      content: [call("c1", "gws_pull_token", {}), call("c2", "render_card", CARD), call("c3", "ask_user", QUESTION)],
    },
    {
      role: "tool",
      content: [
        result("c1", "gws_pull_token", { status: "ok" }),
        result("c2", "render_card", overrides.cardResult ?? { ok: true, messageId: "1.2" }),
        result("c3", "ask_user", overrides.questionResult ?? { ok: true, question_id: "q", note: "Posted." }),
      ],
    },
    { role: "user", content: [{ type: "text", text: "[Answer: この内容で登録]" }] },
  ];
}

const textsOf = (message: Message): string[] =>
  (message.content as Array<{ type: string; text?: string }>).filter((p) => p.type === "text").map((p) => p.text ?? "");

describe("channel post notes: what the notes say", () => {
  it("a card, in reading order", () => {
    assert.equal(
      cardNote(CARD),
      "[You posted this card in the chat: 領収書の登録確認; 未登録; 金額（税込）: ¥24,530; 支払先: French Omoto; 重複の可能性があります。]",
    );
    assert.equal(cardNote({ spec: { root: "x", elements: {} } }), null);
  });

  it("a table by its headers and first rows, a chart and a link by name", () => {
    const note = cardNote({
      spec: {
        root: "card",
        elements: {
          card: { type: "Card", props: { title: "Sales" }, children: ["t", "c", "b"] },
          t: { type: "Table", props: { headers: ["Day", "Total"], rows: [["Mon", 1], ["Tue", 2], ["Wed", 3], ["Thu", 4], ["Fri", 5], ["Sat", 6]] } },
          c: { type: "Chart", props: { title: "By day" } },
          b: { type: "LinkButton", props: { label: "Open", url: "https://example.com" } },
        },
      },
    });
    assert.match(String(note), /table \(6 rows\): Day \| Total; Mon \| 1; .*Fri \| 5; \(1 more rows\); chart: By day; link: Open\]$/);
  });

  it("a question with its buttons, facts and pickers", () => {
    assert.equal(
      questionNote(QUESTION),
      '[You asked this in the chat, with buttons: "この内容で登録してよいですか？". buttons: この内容で登録 / 修正する. facts shown: 利用日: 2026-11-11. picker "プロジェクト名" pre-set to ③岩国包括]',
    );
    assert.equal(questionNote({ options: [] }), null);
  });

  it("never grows past its cap", () => {
    const rows = Array.from({ length: 5 }, () => ["x".repeat(600)]);
    const note = cardNote({ spec: { root: "c", elements: { c: { type: "Card", props: { title: "T" }, children: ["t"] }, t: { type: "Table", props: { headers: ["h"], rows } } } } });
    assert.equal(String(note).length, 1500);
  });
});

describe("channel post notes: in the prompt", () => {
  it("puts a line beside each earlier card and question that posted", () => {
    const prompt = thread();
    const next = withChannelPostNotes(prompt, []);
    assert.notEqual(next, prompt);
    const texts = textsOf(next[2]!);
    assert.equal(texts.length, 2);
    assert.match(texts[0]!, /^\[You posted this card in the chat: 領収書の登録確認/);
    assert.match(texts[1]!, /^\[You asked this in the chat, with buttons: "この内容で登録してよいですか？"/);
    // The calls themselves are still there for the filter that follows.
    assert.equal((next[2]!.content as unknown[]).length, 5);
  });

  it("says nothing of a card or question that was not posted", () => {
    const next = withChannelPostNotes(thread({ cardResult: { ok: false, issues: ["too many fields"] }, questionResult: { ok: false, note: "ask in plain text" } }), []);
    assert.deepEqual(textsOf(next[2]!), []);
  });

  it("leaves this run's own calls alone", () => {
    const prompt = thread();
    const steps = [{ toolCalls: [{ toolCallId: "c2" }, { toolCallId: "c3" }] }];
    assert.equal(withChannelPostNotes(prompt, steps), prompt);
  });

  it("returns the same prompt when no such tool was used", () => {
    const prompt: Message[] = [
      { role: "user", content: [{ type: "text", text: "hi" }] },
      { role: "assistant", content: [call("c1", "skill", {})] },
      { role: "tool", content: [result("c1", "skill", { ok: true })] },
    ];
    assert.equal(withChannelPostNotes(prompt, []), prompt);
  });

  it("with the filter that follows it: the calls go, the lines stay", async () => {
    const prompt = thread();
    const noted = await new ChannelPostNotes().processLLMRequest({ prompt, steps: [] } as never);
    const filtered = await new ToolCallFilter().processLLMRequest({ prompt: (noted as { prompt: unknown }).prompt, steps: [] } as never);
    const final = (filtered as { prompt: Message[] }).prompt;
    const assistant = final.find((m) => m.role === "assistant")!;
    assert.deepEqual((assistant.content as Array<{ type: string }>).map((p) => p.type), ["text", "text"]);
    assert.equal(final.some((m) => m.role === "tool"), false);
    assert.equal(JSON.stringify(final).includes("tool-call"), false);
    // Without the notes, that turn leaves nothing behind at all.
    const bare = (await new ToolCallFilter().processLLMRequest({ prompt, steps: [] } as never)) as { prompt: Message[] };
    assert.equal(bare.prompt.some((m) => m.role === "assistant"), false);
  });
});
