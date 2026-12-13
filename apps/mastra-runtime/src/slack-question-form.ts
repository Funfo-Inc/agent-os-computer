// A Slack question with facts and pickers: the blocks, and reading them back.
//
// `ask_user` in Slack started as a question and buttons (slack-questions.ts),
// drawn through the chat SDK's card. An agent that needs someone to check a
// draft then spent turn after turn on it: which project, which payment
// method, is this right, and only then the confirmation. This is the one
// message that settles all of it:
//
//   facts the agent is sure of       two per row
//   pickers for what the person      one answer, or several (a receipt can
//   has to decide                    belong to more than one project)
//   the question and its buttons     one press
//
// The chat SDK's card has no multi-select and no pickers that keep their
// value until a button is pressed, so these are Slack's own blocks, posted as
// they are (`patchSlackBlocks`). Every picker sits in an `input` block: Slack
// then sends nothing while the person changes it, and the button's
// `block_actions` payload carries what every picker holds at that moment
// (`state.values`).
//
// Nothing is remembered here. What was shown and what was picked are read back
// from the payload's own copy of the message, so a press after a restart
// works, and the answer can carry the whole draft: in a channel thread the
// agent is not shown its earlier tool calls, so the answer has to say what it
// is an answer to.

import type { PromptLocale } from "./prompt-locale.js";

export type SlackQuestionField = { label: string; value: string };

export type SlackQuestionChoice = {
  label: string;
  options: string[];
  /** What is ticked when the message appears: the agent's best guess. */
  selected?: string[];
  /** Several answers. Otherwise exactly one. */
  multiple?: boolean;
};

export type SlackQuestionButton = { label: string; description?: string; value: string };

export type SlackQuestionForm = {
  header?: string;
  fields: SlackQuestionField[];
  choices: SlackQuestionChoice[];
  question: string;
  buttons: SlackQuestionButton[];
  locale: PromptLocale;
};

/** Slack's own limits. */
export const SLACK_FORM_LIMITS = {
  fields: 20,
  fieldsPerSection: 10,
  /** A layout block: at most 5 rows, and we put two facts in a row. */
  layoutRows: 5,
  factsPerRow: 2,
  choices: 5,
  options: 100,
  optionChars: 75,
  /** Up to this many options a single-answer picker shows them all as radio buttons. */
  radioOptions: 5,
} as const;

const FIELDS_BLOCK = "agentos_fields:";
const CHOICE_BLOCK = "agentos_choice:";
const PICK_ACTION = "agentos_pick:";
const QUESTION_BLOCK = "agentos_question";
const ACTIONS_BLOCK = "agentos_actions";
/** The same prefix slack-questions.ts routes presses by. */
const ANSWER_ACTION = "agentos_answer:";

const COPY: Record<
  PromptLocale,
  { several: string; choose: string; details: string; pickFirst: (label: string) => string }
> = {
  en: { several: "You can pick more than one.", choose: "Choose", details: "Details", pickFirst: (l) => `Pick an option for "${l}" first.` },
  ja: { several: "複数選択できます。", choose: "選択してください", details: "内容", pickFirst: (l) => `先に「${l}」を選んでください。` },
  "zh-CN": { several: "可以多选。", choose: "请选择", details: "内容", pickFirst: (l) => `请先选择“${l}”。` },
};

/** What a picker with nothing picked is told, in the reader's language. */
export function pickFirstNote(locale: PromptLocale, label: string): string {
  return COPY[locale].pickFirst(label);
}

function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function unescapeMrkdwn(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

function cut(text: string, max: number): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

/** `*label*` on one line, the value under it: what Slack draws as one cell of a two-column row. */
function fieldText(field: SlackQuestionField): string {
  return `*${escapeMrkdwn(oneLine(field.label))}*\n${escapeMrkdwn(field.value.trim())}`;
}

function readFieldText(text: unknown): SlackQuestionField | null {
  if (typeof text !== "string") return null;
  const match = /^\*([^\n]*)\*\n([\s\S]*)$/.exec(text);
  if (!match) return null;
  return { label: unescapeMrkdwn(match[1]!), value: unescapeMrkdwn(match[2]!) };
}

const plain = (text: string) => ({ type: "plain_text", text, emoji: true });

/**
 * How the facts are drawn.
 *
 * `fields` is a section's `fields` array, Slack's classic two-column form. In
 * our apps' messages Slack draws it one fact per row at any window width
 * (seen in a customer's workspace, 2026-11-26; an ordinary app's message shows
 * the same array two per row, and Slack's reference does not say why).
 *
 * `layout` is Slack's layout block (2026-10-29): rows of side-by-side items,
 * each item a block of its own. It is the one block made for columns, so it is
 * what a form asks for first. Slack wraps a row whose items can't fit, and a
 * client that can't draw the block shows its `fallback`, which is the classic
 * form, so the worst case is what we had.
 */
export type FactsStyle = "layout" | "fields";

function classicFacts(fields: SlackQuestionField[], withIds: boolean): unknown[] {
  const blocks: unknown[] = [];
  const per = SLACK_FORM_LIMITS.fieldsPerSection;
  for (let start = 0; start < fields.length; start += per) {
    blocks.push({
      type: "section",
      ...(withIds ? { block_id: `${FIELDS_BLOCK}${start / per}` } : {}),
      fields: fields.slice(start, start + per).map((field) => ({ type: "mrkdwn", text: fieldText(field) })),
    });
  }
  return blocks;
}

/** The facts, two per row. `label` names the group for screen readers; it is not drawn. */
export function factsBlocks(fields: SlackQuestionField[], style: FactsStyle, label: string): unknown[] {
  if (fields.length === 0) return [];
  if (style === "fields") return classicFacts(fields, true);
  const blocks: unknown[] = [];
  const perRow = SLACK_FORM_LIMITS.factsPerRow;
  const perBlock = SLACK_FORM_LIMITS.layoutRows * perRow;
  for (let start = 0; start < fields.length; start += perBlock) {
    const chunk = fields.slice(start, start + perBlock);
    const rows: unknown[] = [];
    for (let at = 0; at < chunk.length; at += perRow) {
      rows.push({
        items: chunk.slice(at, at + perRow).map((field) => ({
          block: { type: "section", text: { type: "mrkdwn", text: fieldText(field) } },
        })),
      });
    }
    blocks.push({
      type: "layout",
      block_id: `${FIELDS_BLOCK}${start / perBlock}`,
      label: cut(oneLine(label) || "Details", 150),
      is_label_visible: false,
      rows,
      fallback: classicFacts(chunk, false),
    });
  }
  return blocks;
}

function optionOf(text: string, index: number) {
  return { text: plain(cut(oneLine(text), SLACK_FORM_LIMITS.optionChars)), value: String(index) };
}

function pickerElement(choice: SlackQuestionChoice, index: number, locale: PromptLocale): Record<string, unknown> {
  const options = choice.options.map(optionOf);
  const wanted = new Set((choice.selected ?? []).map(oneLine));
  const initial = options.filter((_, i) => wanted.has(oneLine(choice.options[i]!)));
  const action_id = `${PICK_ACTION}${index}`;
  if (choice.multiple) {
    return {
      type: "multi_static_select",
      action_id,
      placeholder: plain(COPY[locale].choose),
      options,
      ...(initial.length ? { initial_options: initial } : {}),
    };
  }
  const first = initial[0];
  if (options.length <= SLACK_FORM_LIMITS.radioOptions) {
    return { type: "radio_buttons", action_id, options, ...(first ? { initial_option: first } : {}) };
  }
  return {
    type: "static_select",
    action_id,
    placeholder: plain(COPY[locale].choose),
    options,
    ...(first ? { initial_option: first } : {}),
  };
}

/** The message, as Slack blocks, and the text a notification shows. */
export function questionFormBlocks(
  form: SlackQuestionForm,
  style: FactsStyle = "layout",
): { blocks: unknown[]; text: string } {
  const blocks: unknown[] = [];
  if (form.header?.trim()) blocks.push({ type: "header", text: plain(cut(oneLine(form.header), 150)) });

  blocks.push(...factsBlocks(form.fields, style, form.header?.trim() || COPY[form.locale].details));

  if (form.choices.length && form.fields.length) blocks.push({ type: "divider" });
  form.choices.forEach((choice, index) => {
    blocks.push({
      type: "input",
      block_id: `${CHOICE_BLOCK}${index}`,
      label: plain(cut(oneLine(choice.label), 150)),
      ...(choice.multiple ? { hint: plain(COPY[form.locale].several) } : {}),
      element: pickerElement(choice, index, form.locale),
    });
  });

  const described = form.buttons.filter((b) => b.description?.trim());
  const questionText = [
    escapeMrkdwn(form.question.trim()),
    ...described.map((b) => `• *${escapeMrkdwn(oneLine(b.label))}*: ${escapeMrkdwn(oneLine(b.description!))}`),
  ].join("\n");
  blocks.push({ type: "section", block_id: QUESTION_BLOCK, text: { type: "mrkdwn", text: questionText } });

  blocks.push({
    type: "actions",
    block_id: ACTIONS_BLOCK,
    elements: form.buttons.map((button, index) => ({
      type: "button",
      action_id: `${ANSWER_ACTION}${index}`,
      text: plain(cut(oneLine(button.label), SLACK_FORM_LIMITS.optionChars)),
      value: button.value,
      ...(index === 0 ? { style: "primary" } : {}),
    })),
  });

  const text = [
    form.header?.trim(),
    ...form.fields.map((f) => `${oneLine(f.label)}: ${oneLine(f.value)}`),
    form.question.trim(),
    form.buttons.map((b) => `[${oneLine(b.label)}]`).join(" "),
  ]
    .filter(Boolean)
    .join("\n");
  return { blocks, text };
}

// ---------------------------------------------------------------------------
// Reading a pressed message back
// ---------------------------------------------------------------------------

export type SlackPick = { label: string; values: string[]; multiple: boolean };

export type SlackFormReading = {
  /** True when the message is one of ours with facts or pickers; false for a plain question card. */
  isForm: boolean;
  question: string | null;
  fields: SlackQuestionField[];
  picks: SlackPick[];
};

type Block = Record<string, unknown>;
type PickState = {
  selected_option?: { text?: { text?: string } } | null;
  selected_options?: Array<{ text?: { text?: string } }> | null;
};

const asBlocks = (blocks: unknown): Block[] =>
  Array.isArray(blocks) ? blocks.filter((b): b is Block => Boolean(b) && typeof b === "object") : [];

const blockId = (block: Block): string => (typeof block.block_id === "string" ? block.block_id : "");

/** The facts of one of our fact blocks, in either style. */
function factsOf(block: Block): SlackQuestionField[] {
  const cells: unknown[] = [];
  if (Array.isArray(block.fields)) cells.push(...block.fields.map((cell) => (cell as { text?: unknown } | null)?.text));
  for (const row of Array.isArray(block.rows) ? block.rows : []) {
    const items = (row as { items?: unknown } | null)?.items;
    for (const item of Array.isArray(items) ? items : []) {
      const text = ((item as { block?: Block } | null)?.block?.text as { text?: unknown } | undefined)?.text;
      cells.push(text);
    }
  }
  const facts = cells.map(readFieldText).filter((field): field is SlackQuestionField => field !== null);
  if (facts.length > 0 || !Array.isArray(block.fallback)) return facts;
  // A layout block that came back without its rows: its fallback holds the same facts.
  return asBlocks(block.fallback).flatMap(factsOf);
}

/**
 * What the message showed and what its pickers hold now, from Slack's
 * `block_actions` payload: `message.blocks` and `state.values`.
 */
export function readQuestionForm(input: { blocks: unknown; stateValues: unknown }): SlackFormReading {
  const blocks = asBlocks(input.blocks);
  const values = (input.stateValues && typeof input.stateValues === "object" ? input.stateValues : {}) as Record<
    string,
    Record<string, PickState> | undefined
  >;
  const fields: SlackQuestionField[] = [];
  const picks: SlackPick[] = [];
  let question: string | null = null;
  let isForm = false;

  for (const block of blocks) {
    const id = blockId(block);
    if (id.startsWith(FIELDS_BLOCK)) {
      isForm = true;
      fields.push(...factsOf(block));
    } else if (id.startsWith(CHOICE_BLOCK)) {
      isForm = true;
      const element = (block.element ?? {}) as { type?: unknown; action_id?: unknown };
      const state = values[id]?.[String(element.action_id ?? "")] ?? {};
      const multiple = element.type === "multi_static_select";
      const chosen = multiple ? (state.selected_options ?? []) : state.selected_option ? [state.selected_option] : [];
      picks.push({
        label: String((block.label as { text?: unknown } | undefined)?.text ?? ""),
        values: chosen.map((option) => option?.text?.text ?? "").filter(Boolean),
        multiple,
      });
    } else if (id === QUESTION_BLOCK) {
      const text = (block.text as { text?: unknown } | undefined)?.text;
      if (typeof text === "string") question = unescapeMrkdwn(text.split("\n")[0] ?? "");
    }
  }
  return { isForm, question, fields, picks };
}

/**
 * What the agent reads when the button is pressed: the answer, then what it
 * was an answer to. Written the way a careful person would type it back.
 */
export function formAnswerText(answer: string, reading: SlackFormReading): string {
  const lines = [answer];
  if (reading.question) lines.push(`Question: ${oneLine(reading.question)}`);
  if (reading.picks.length) {
    lines.push("Picked on the card:");
    for (const pick of reading.picks) {
      if (pick.multiple || pick.values.length > 1) {
        lines.push(`- ${oneLine(pick.label)}:`);
        for (const value of pick.values) lines.push(`  - ${oneLine(value)}`);
      } else {
        lines.push(`- ${oneLine(pick.label)}: ${oneLine(pick.values[0] ?? "")}`);
      }
    }
  }
  if (reading.fields.length) {
    lines.push("Shown on the card:");
    for (const field of reading.fields) lines.push(`- ${oneLine(field.label)}: ${oneLine(field.value)}`);
  }
  return lines.join("\n");
}

/**
 * The message once answered: the facts and what was picked as one group of
 * facts, the question, and a last line saying what was chosen and by whom. The
 * pickers and the buttons are gone. Built from what was read back, so it comes
 * out the same in either style.
 */
export function answeredFormBlocks(input: {
  blocks: unknown;
  reading: SlackFormReading;
  answerLabel: string;
  presserId: string;
  style: FactsStyle;
  locale: PromptLocale;
}): unknown[] {
  const blocks = asBlocks(input.blocks);
  const header = blocks.find((block) => block.type === "header");
  const question = blocks.find((block) => blockId(block) === QUESTION_BLOCK);
  const headerText = String((header?.text as { text?: unknown } | undefined)?.text ?? "");
  const facts: SlackQuestionField[] = [
    ...input.reading.fields,
    ...input.reading.picks.map((pick) => ({
      label: pick.label,
      value: pick.values.map(oneLine).join("\n") || "—",
    })),
  ];
  return [
    ...(header ? [header] : []),
    ...factsBlocks(facts, input.style, headerText || COPY[input.locale].details),
    ...(question ? [question] : []),
    {
      type: "context",
      elements: [
        { type: "plain_text", text: cut(`✓ ${oneLine(input.answerLabel)}`, 2900), emoji: true },
        { type: "mrkdwn", text: `<@${input.presserId}>` },
      ],
    },
  ];
}

/** True when the message's facts were posted as a layout block. */
export function usesLayout(blocks: unknown): boolean {
  return asBlocks(blocks).some((block) => block.type === "layout");
}

// ---------------------------------------------------------------------------
// Posting Slack's own blocks through the adapter
// ---------------------------------------------------------------------------

/** On a message handed to `thread.post`: send these blocks as they are, not the card. */
export const SLACK_BLOCKS_KEY = "slackBlocks";

/**
 * Beside `slackBlocks`: the same message drawn only with blocks Slack has had
 * for years. Posted when Slack refuses the first set, so a newer block that a
 * workspace or an app type can't use never costs the message.
 */
export const SLACK_BLOCKS_FALLBACK_KEY = "slackBlocksFallback";

const PATCHED = Symbol.for("agent-os.slackBlocks.patched");

type BlocksAdapter = {
  postMessage?: (threadId: string, message: unknown) => Promise<unknown>;
  decodeThreadId?: (threadId: string) => { channel: string; threadTs?: string };
  withToken?: (options: Record<string, unknown>) => Promise<Record<string, unknown>>;
  webClient?: { chat?: { postMessage?: (args: Record<string, unknown>) => Promise<{ ts?: string }> } };
};

/**
 * Why Slack said no, when it answered and said no (`ok: false`): its error
 * code and what it said about the blocks. Null for anything else, a timeout or
 * a dropped connection, where the message may have been posted and a second
 * try could post it twice.
 */
function slackRefusal(err: unknown): string | null {
  const data = (err as { data?: { error?: unknown; response_metadata?: { messages?: unknown } } } | null)?.data;
  if (typeof data?.error !== "string") return null;
  const said = Array.isArray(data.response_metadata?.messages) ? data.response_metadata.messages.join(" | ") : "";
  return `${data.error}${said ? ` (${said.slice(0, 300)})` : ""}`;
}

/** True once `patchSlackBlocks` has run on this adapter: only then can a form be posted. */
export function postsSlackBlocks(adapter: unknown): boolean {
  return Boolean(adapter && typeof adapter === "object" && (adapter as Record<symbol, unknown>)[PATCHED]);
}

/**
 * Teach this Slack adapter to post Slack's own blocks: a message carrying
 * `slackBlocks` goes out with exactly those, through the adapter's own client
 * and token, to the thread the SDK addressed. Everything else is untouched.
 * The Lark adapter takes its native cards the same way (`larkCard`,
 * channels.ts). If the adapter no longer has what this needs, nothing is
 * patched and `postsSlackBlocks` stays false, so `ask_user` says it could not
 * post instead of posting a card without its pickers.
 */
export function patchSlackBlocks<A>(adapter: A): A {
  const target = adapter as unknown as BlocksAdapter & Record<symbol, unknown>;
  const original = target.postMessage;
  if (
    typeof original !== "function" ||
    typeof target.decodeThreadId !== "function" ||
    typeof target.withToken !== "function" ||
    typeof target.webClient?.chat?.postMessage !== "function"
  ) {
    console.error("[slack-question-form] the Slack adapter changed; questions with pickers will not post");
    return adapter;
  }
  if (target[PATCHED]) return adapter;
  target[PATCHED] = true;
  target.postMessage = async (threadId: string, message: unknown) => {
    const blocks = (message as Record<string, unknown> | null)?.[SLACK_BLOCKS_KEY];
    if (!Array.isArray(blocks)) return original.call(adapter, threadId, message);
    const { channel, threadTs } = target.decodeThreadId!(threadId);
    const text = (message as { fallbackText?: unknown }).fallbackText;
    const post = async (set: unknown[]) =>
      target.webClient!.chat!.postMessage!(
        await target.withToken!({
          channel,
          thread_ts: threadTs || undefined,
          text: typeof text === "string" ? text : "",
          blocks: set,
          unfurl_links: false,
          unfurl_media: false,
        }),
      );
    const fallback = (message as Record<string, unknown>)[SLACK_BLOCKS_FALLBACK_KEY];
    let result: { ts?: string };
    try {
      result = await post(blocks);
    } catch (err) {
      const refusal = slackRefusal(err);
      if (!Array.isArray(fallback) || !refusal) throw err;
      console.warn(`[slack-question-form] blocks_refused retrying=classic reason=${refusal}`);
      result = await post(fallback);
    }
    return { id: result.ts ?? "", threadId, raw: result };
  };
  return adapter;
}
