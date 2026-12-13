import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createSlackAdapter } from "@chat-adapter/slack";

import {
  SLACK_BLOCKS_FALLBACK_KEY,
  SLACK_BLOCKS_KEY,
  answeredFormBlocks,
  formAnswerText,
  patchSlackBlocks,
  pickFirstNote,
  postsSlackBlocks,
  questionFormBlocks,
  readQuestionForm,
  usesLayout,
  type FactsStyle,
  type SlackQuestionForm,
} from "./slack-question-form.js";

type Block = Record<string, any>;

const PROJECTS = ["①防府", "②西条市", "③岩国包括", "④岩国オンライン", "⑤上越市", "新潟県", "新潟県三条市"];

function receiptForm(overrides: Partial<SlackQuestionForm> = {}): SlackQuestionForm {
  return {
    header: "領収書の登録確認",
    fields: [
      { label: "利用者", value: "Hana Sato" },
      { label: "利用日", value: "2026-11-11" },
      { label: "金額（税込）", value: "¥24,530" },
      { label: "支払先", value: "French Omoto <本店> & Co" },
    ],
    choices: [
      { label: "プロジェクト名", options: PROJECTS, selected: ["③岩国包括"], multiple: true },
      { label: "支払方法", options: ["自費立替", "会社の法人カード"], selected: ["自費立替"] },
    ],
    question: "この内容で登録してよいですか？",
    buttons: [
      { label: "この内容で登録", value: "v0" },
      { label: "修正する", value: "v1" },
    ],
    locale: "ja",
    ...overrides,
  };
}

const blocksOf = (form: SlackQuestionForm, style?: FactsStyle) => questionFormBlocks(form, style).blocks as Block[];

/** The facts a layout block shows, row by row. */
const rowsOf = (layout: Block): string[][] =>
  layout.rows.map((row: Block) => row.items.map((item: Block) => item.block.text.text));

/** What Slack sends back for the pickers of `blocks`, with these options chosen by index. */
function stateFor(blocks: Block[], chosen: Record<string, number[]>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const block of blocks) {
    if (block.type !== "input") continue;
    const picked = (chosen[block.block_id] ?? []).map((index) => block.element.options[index]);
    values[block.block_id] = {
      [block.element.action_id]:
        block.element.type === "multi_static_select"
          ? { type: block.element.type, selected_options: picked }
          : { type: block.element.type, selected_option: picked[0] ?? null },
    };
  }
  return values;
}

describe("slack question form: the blocks", () => {
  it("draws the facts two per row, a picker per choice, then the question and its buttons", () => {
    const blocks = blocksOf(receiptForm());
    assert.deepEqual(blocks.map((b) => b.type), ["header", "layout", "divider", "input", "input", "section", "actions"]);
    assert.equal(blocks[0]!.text.text, "領収書の登録確認");
    // Slack's layout block: each row holds two facts, each fact a block of its own.
    const facts = blocks[1]!;
    assert.equal(facts.block_id, "agentos_fields:0");
    assert.deepEqual(rowsOf(facts), [
      ["*利用者*\nHana Sato", "*利用日*\n2026-11-11"],
      ["*金額（税込）*\n¥24,530", "*支払先*\nFrench Omoto &lt;本店&gt; &amp; Co"],
    ]);
    assert.deepEqual(facts.rows[0].items[0], { block: { type: "section", text: { type: "mrkdwn", text: "*利用者*\nHana Sato" } } });
    // The group is named for screen readers, and the name is not drawn.
    assert.deepEqual([facts.label, facts.is_label_visible], ["領収書の登録確認", false]);
    // A client that can't draw the block shows the classic form of the same facts.
    assert.deepEqual(facts.fallback, [
      {
        type: "section",
        fields: [
          { type: "mrkdwn", text: "*利用者*\nHana Sato" },
          { type: "mrkdwn", text: "*利用日*\n2026-11-11" },
          { type: "mrkdwn", text: "*金額（税込）*\n¥24,530" },
          { type: "mrkdwn", text: "*支払先*\nFrench Omoto &lt;本店&gt; &amp; Co" },
        ],
      },
    ]);
    assert.equal(blocks[5]!.text.text, "この内容で登録してよいですか？");
    const buttons = blocks[6]!.elements;
    assert.deepEqual(buttons.map((b: Block) => [b.action_id, b.text.text, b.value, b.style]), [
      ["agentos_answer:0", "この内容で登録", "v0", "primary"],
      ["agentos_answer:1", "修正する", "v1", undefined],
    ]);
  });

  it("an odd number of facts leaves the last one in a row of its own", () => {
    const fields = receiptForm().fields.slice(0, 3);
    const facts = blocksOf(receiptForm({ fields }))[1]!;
    assert.deepEqual(rowsOf(facts).map((row) => row.length), [2, 1]);
  });

  it("without a header the group is still named", () => {
    const facts = blocksOf(receiptForm({ header: undefined }))[0]!;
    assert.deepEqual([facts.type, facts.label, facts.is_label_visible], ["layout", "内容", false]);
  });

  it("the classic form is the same message with the facts in one section", () => {
    const classic = blocksOf(receiptForm(), "fields");
    assert.deepEqual(classic.map((b) => b.type), ["header", "section", "divider", "input", "input", "section", "actions"]);
    assert.equal(classic[1]!.block_id, "agentos_fields:0");
    assert.deepEqual(classic[1]!.fields.map((f: Block) => f.text), blocksOf(receiptForm())[1]!.fallback[0].fields.map((f: Block) => f.text));
    assert.equal(usesLayout(classic), false);
    assert.equal(usesLayout(blocksOf(receiptForm())), true);
    // Everything but the facts is the same in both.
    const layout = blocksOf(receiptForm());
    assert.deepEqual([layout[0], ...layout.slice(2)], [classic[0], ...classic.slice(2)]);
  });

  it("several answers is a multi-select with the guess ticked and a hint", () => {
    const picker = blocksOf(receiptForm())[3]!;
    assert.equal(picker.label.text, "プロジェクト名");
    assert.equal(picker.hint.text, "複数選択できます。");
    assert.equal(picker.element.type, "multi_static_select");
    assert.equal(picker.element.options.length, PROJECTS.length);
    assert.deepEqual(picker.element.initial_options, [{ text: { type: "plain_text", text: "③岩国包括", emoji: true }, value: "2" }]);
  });

  it("one answer is radio buttons for a few options and a dropdown for many", () => {
    const few = blocksOf(receiptForm())[4]!;
    assert.equal(few.element.type, "radio_buttons");
    assert.equal(few.element.initial_option.text.text, "自費立替");
    assert.equal(few.hint, undefined);
    const many = blocksOf(receiptForm({ choices: [{ label: "プロジェクト名", options: PROJECTS }] }))[3]!;
    assert.equal(many.element.type, "static_select");
    assert.equal(many.element.initial_option, undefined);
  });

  it("splits more than ten facts across groups, and needs no pickers", () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({ label: `L${i}`, value: `V${i}` }));
    const blocks = blocksOf(receiptForm({ header: undefined, fields, choices: [] }));
    // Slack allows five rows in a layout block.
    assert.deepEqual(blocks.map((b) => b.type), ["layout", "layout", "section", "actions"]);
    assert.deepEqual([blocks[0]!.rows.length, blocks[1]!.rows.length], [5, 1]);
    assert.deepEqual([blocks[0]!.block_id, blocks[1]!.block_id], ["agentos_fields:0", "agentos_fields:1"]);
    assert.equal(rowsOf(blocks[1]!)[0]![1], "*L11*\nV11");
    const classic = blocksOf(receiptForm({ header: undefined, fields, choices: [] }), "fields");
    assert.deepEqual(classic.map((b) => b.type), ["section", "section", "section", "actions"]);
    assert.deepEqual([classic[0]!.fields.length, classic[1]!.fields.length], [10, 2]);
  });

  it("gives a notification something to read", () => {
    const { text } = questionFormBlocks(receiptForm());
    assert.match(text, /^領収書の登録確認\n利用者: Hana Sato\n/);
    assert.match(text, /この内容で登録してよいですか？\n\[この内容で登録\] \[修正する\]$/);
  });
});

describe("slack question form: reading a pressed message back", () => {
  it("returns the facts as written and what each picker holds now", () => {
    const blocks = blocksOf(receiptForm());
    const reading = readQuestionForm({
      blocks,
      stateValues: stateFor(blocks, { "agentos_choice:0": [2, 3], "agentos_choice:1": [1] }),
    });
    assert.equal(reading.isForm, true);
    assert.equal(reading.question, "この内容で登録してよいですか？");
    assert.deepEqual(reading.fields[3], { label: "支払先", value: "French Omoto <本店> & Co" });
    assert.deepEqual(reading.picks, [
      { label: "プロジェクト名", values: ["③岩国包括", "④岩国オンライン"], multiple: true },
      { label: "支払方法", values: ["会社の法人カード"], multiple: false },
    ]);
  });

  it("reads the same facts from either form", () => {
    const form = receiptForm();
    for (const style of ["layout", "fields"] as const) {
      const blocks = blocksOf(form, style);
      const reading = readQuestionForm({ blocks, stateValues: stateFor(blocks, { "agentos_choice:0": [2], "agentos_choice:1": [0] }) });
      assert.deepEqual(reading.fields, form.fields, style);
      assert.equal(reading.picks.length, 2, style);
    }
    // Twelve facts come back in order from two groups.
    const fields = Array.from({ length: 12 }, (_, i) => ({ label: `L${i}`, value: `V${i}` }));
    const many = blocksOf(receiptForm({ fields, choices: [] }));
    assert.deepEqual(readQuestionForm({ blocks: many, stateValues: undefined }).fields, fields);
  });

  it("a layout block that comes back without its rows is read from its fallback", () => {
    const form = receiptForm();
    const blocks = blocksOf(form).map((block) => (block.type === "layout" ? { ...block, rows: undefined } : block));
    assert.deepEqual(readQuestionForm({ blocks, stateValues: undefined }).fields, form.fields);
  });

  it("a picker with nothing picked reads as empty", () => {
    const blocks = blocksOf(receiptForm());
    const reading = readQuestionForm({ blocks, stateValues: stateFor(blocks, { "agentos_choice:1": [0] }) });
    assert.deepEqual(reading.picks[0]!.values, []);
    assert.equal(pickFirstNote("ja", reading.picks[0]!.label), "先に「プロジェクト名」を選んでください。");
  });

  it("a plain question card is not a form", () => {
    const reading = readQuestionForm({
      blocks: [{ type: "section", text: { type: "mrkdwn", text: "Go?" } }, { type: "actions", elements: [] }],
      stateValues: undefined,
    });
    assert.deepEqual(reading, { isForm: false, question: null, fields: [], picks: [] });
  });

  it("the answer says what it answers: the pick, the picks on the card, the facts", () => {
    const blocks = blocksOf(receiptForm());
    const reading = readQuestionForm({
      blocks,
      stateValues: stateFor(blocks, { "agentos_choice:0": [2, 3], "agentos_choice:1": [0] }),
    });
    assert.equal(
      formAnswerText("[Answer: この内容で登録]", reading),
      [
        "[Answer: この内容で登録]",
        "Question: この内容で登録してよいですか？",
        "Picked on the card:",
        "- プロジェクト名:",
        "  - ③岩国包括",
        "  - ④岩国オンライン",
        "- 支払方法: 自費立替",
        "Shown on the card:",
        "- 利用者: Hana Sato",
        "- 利用日: 2026-11-11",
        "- 金額（税込）: ¥24,530",
        "- 支払先: French Omoto <本店> & Co",
      ].join("\n"),
    );
  });

  it("once answered, the picks join the facts and the buttons are gone", () => {
    const blocks = blocksOf(receiptForm());
    const reading = readQuestionForm({
      blocks,
      stateValues: stateFor(blocks, { "agentos_choice:0": [2, 3], "agentos_choice:1": [0] }),
    });
    const answered = answeredFormBlocks({
      blocks,
      reading,
      answerLabel: "この内容で登録",
      presserId: "U1",
      style: "layout",
      locale: "ja",
    }) as Block[];
    assert.deepEqual(answered.map((b) => b.type), ["header", "layout", "section", "context"]);
    // One group, two per row: the four facts, then what was picked.
    assert.deepEqual(rowsOf(answered[1]!), [
      ["*利用者*\nHana Sato", "*利用日*\n2026-11-11"],
      ["*金額（税込）*\n¥24,530", "*支払先*\nFrench Omoto &lt;本店&gt; &amp; Co"],
      ["*プロジェクト名*\n③岩国包括\n④岩国オンライン", "*支払方法*\n自費立替"],
    ]);
    assert.equal(answered[2]!.block_id, "agentos_question");
    assert.deepEqual(answered[3]!.elements, [
      { type: "plain_text", text: "✓ この内容で登録", emoji: true },
      { type: "mrkdwn", text: "<@U1>" },
    ]);
    for (const gone of ['"input"', '"actions"', '"divider"']) assert.equal(JSON.stringify(answered).includes(gone), false, gone);
  });

  it("an answered message in the classic form keeps the classic form", () => {
    const blocks = blocksOf(receiptForm(), "fields");
    const reading = readQuestionForm({
      blocks,
      stateValues: stateFor(blocks, { "agentos_choice:0": [2, 3], "agentos_choice:1": [0] }),
    });
    const answered = answeredFormBlocks({
      blocks,
      reading,
      answerLabel: "この内容で登録",
      presserId: "U1",
      style: "fields",
      locale: "ja",
    }) as Block[];
    assert.deepEqual(answered.map((b) => b.type), ["header", "section", "section", "context"]);
    assert.deepEqual(answered[1]!.fields.slice(4).map((f: Block) => f.text), ["*プロジェクト名*\n③岩国包括\n④岩国オンライン", "*支払方法*\n自費立替"]);
  });
});

/** What Slack's client throws when Slack answers `ok: false`. */
function slackSaysNo(error: string): Error {
  return Object.assign(new Error(`An API error occurred: ${error}`), {
    code: "slack_webapi_platform_error",
    data: { ok: false, error, response_metadata: { messages: ["[ERROR] unsupported type: layout"] } },
  });
}

describe("slack question form: posting Slack's own blocks", () => {
  it("the real adapter sends the blocks as they are, to the thread it was handed", async () => {
    const adapter = patchSlackBlocks(createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT", agentView: true }));
    assert.equal(postsSlackBlocks(adapter), true);
    const sent: Record<string, unknown>[] = [];
    (adapter.webClient.chat as unknown as { postMessage: (args: Record<string, unknown>) => Promise<unknown> }).postMessage = async (args) => {
      sent.push(args);
      return { ok: true, ts: "1795680000.000100" };
    };
    const { blocks, text } = questionFormBlocks(receiptForm());
    const result = (await adapter.postMessage("slack:C123:1795679660.054549", {
      card: { type: "card", children: [] },
      fallbackText: text,
      [SLACK_BLOCKS_KEY]: blocks,
    } as never)) as { id: string; threadId: string };
    assert.equal(result.id, "1795680000.000100");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.channel, "C123");
    assert.equal(sent[0]!.thread_ts, "1795679660.054549");
    assert.equal(sent[0]!.token, "xoxb-test");
    assert.equal(sent[0]!.text, text);
    assert.deepEqual(sent[0]!.blocks, blocks);
  });

  it("refused by Slack, the message is posted once more in the classic form", async () => {
    const adapter = patchSlackBlocks(createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT", agentView: true }));
    const sent: Record<string, unknown>[] = [];
    (adapter.webClient.chat as unknown as { postMessage: (args: Record<string, unknown>) => Promise<unknown> }).postMessage = async (args) => {
      sent.push(args);
      if (usesLayout(args.blocks)) throw slackSaysNo("invalid_blocks");
      return { ok: true, ts: "1795680000.000200" };
    };
    const layout = questionFormBlocks(receiptForm());
    const classic = questionFormBlocks(receiptForm(), "fields");
    const result = (await adapter.postMessage("slack:C123:1795679660.054549", {
      card: { type: "card", children: [] },
      fallbackText: layout.text,
      [SLACK_BLOCKS_KEY]: layout.blocks,
      [SLACK_BLOCKS_FALLBACK_KEY]: classic.blocks,
    } as never)) as { id: string };
    assert.equal(result.id, "1795680000.000200");
    assert.deepEqual(sent.map((args) => usesLayout(args.blocks)), [true, false]);
    assert.deepEqual(sent[1]!.blocks, classic.blocks);
    assert.equal(sent[1]!.thread_ts, "1795679660.054549");
  });

  it("with nothing to fall back to, Slack's refusal is the caller's to handle", async () => {
    const adapter = patchSlackBlocks(createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT", agentView: true }));
    (adapter.webClient.chat as unknown as { postMessage: () => Promise<unknown> }).postMessage = async () => {
      throw slackSaysNo("invalid_blocks");
    };
    await assert.rejects(
      adapter.postMessage("slack:C123:1795679660.054549", {
        card: { type: "card", children: [] },
        fallbackText: "x",
        [SLACK_BLOCKS_KEY]: questionFormBlocks(receiptForm()).blocks,
      } as never),
      /invalid_blocks/,
    );
  });

  it("a post that may have gone through is not sent twice", async () => {
    const adapter = patchSlackBlocks(createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT", agentView: true }));
    let posts = 0;
    (adapter.webClient.chat as unknown as { postMessage: () => Promise<unknown> }).postMessage = async () => {
      posts += 1;
      // No answer from Slack: nothing says the message was refused.
      throw new Error("A request error occurred: socket hang up");
    };
    await assert.rejects(
      adapter.postMessage("slack:C123:1795679660.054549", {
        card: { type: "card", children: [] },
        fallbackText: "x",
        [SLACK_BLOCKS_KEY]: questionFormBlocks(receiptForm()).blocks,
        [SLACK_BLOCKS_FALLBACK_KEY]: questionFormBlocks(receiptForm(), "fields").blocks,
      } as never),
      /socket hang up/,
    );
    assert.equal(posts, 1);
  });

  it("is applied once, and leaves an adapter it does not recognize alone", () => {
    const adapter = createSlackAdapter({ botToken: "xoxb-test", signingSecret: "s", botUserId: "U_BOT" });
    const first = patchSlackBlocks(adapter).postMessage;
    assert.equal(patchSlackBlocks(adapter).postMessage, first);
    const odd = { postMessage: async () => ({}) };
    patchSlackBlocks(odd);
    assert.equal(postsSlackBlocks(odd), false);
    assert.equal(postsSlackBlocks(undefined), false);
  });
});
