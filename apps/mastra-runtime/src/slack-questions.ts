// `ask_user` in Slack: the question with its options as buttons.
//
// In the web app `ask_user` hands the question to the control plane, which
// draws a card; the pick comes back as the person's next message,
// `[Answer: …]`, and the agent's turn has long ended by then (the two-turn
// pattern in tools/ask-user.ts). A channel turn had no card to draw, so the
// tool refused and the agent asked for a typed reply. Slack can draw buttons,
// and its apps already send button presses to this agent computer (the
// manifest's interactivity URL), so on a Slack turn the same tool posts ONE
// message: the question and one button per option.
//
// A press is turned into what the person would otherwise have typed. Slack's
// interactivity payload is rewritten as a `message` event from that person in
// that thread, signed with the app's own signing secret, and handed to the
// adapter's public `handleWebhook`, the door every real Slack message comes
// through. From there nothing knows it was a button: the same dedupe, queue,
// thread routing, memory thread and reply. Nothing is kept in memory for it,
// so a press after a restart works as long as the message is still there.
//
// Who may press: the person the agent was answering, whose id travels in the
// button's value (Slack signs the payload, so it can't be changed). Anyone
// else gets a note only they can see. A group's question is not theirs to
// answer: a confirmation of someone's receipt is that person's to give.
//
// After a press the message loses its buttons and says what was chosen and by
// whom, through the payload's own `response_url`.

import { createHmac, randomBytes } from "node:crypto";

import type { PromptLocale } from "./prompt-locale.js";
import {
  SLACK_BLOCKS_FALLBACK_KEY,
  SLACK_BLOCKS_KEY,
  answeredFormBlocks,
  formAnswerText,
  pickFirstNote,
  postsSlackBlocks,
  questionFormBlocks,
  readQuestionForm,
  usesLayout,
  type FactsStyle,
  type SlackQuestionChoice,
  type SlackQuestionField,
} from "./slack-question-form.js";

/** Action ids of the buttons: `agentos_answer:<option index>`. Core's own are `tool_approve:` / `tool_deny:`. */
export const SLACK_ANSWER_ACTION_PREFIX = "agentos_answer:";

/** Set on the `message` event built from a press, so the handlers can tell it from a typed message. */
export const SLACK_ANSWER_MARKER = "agentos_answer";

/** Core's request-context key for the turn's render context (reply-buttons.ts reads the same one). */
const RENDER_CONTEXT_KEY = "__mastra_chat_channel_render";

/** Slack cuts a button's text at 75 characters. The whole label travels in the value. */
const BUTTON_TEXT_MAX = 75;

export type SlackQuestionOption = { label: string; description?: string };

export type SlackQuestion = {
  header?: string;
  question: string;
  options: SlackQuestionOption[];
  /** The Slack user the question is for; null lets anyone in the conversation answer. */
  forUserId: string | null;
  /** Facts to check, shown two per row above the question (slack-question-form.ts). */
  fields?: SlackQuestionField[];
  /** What the person has to pick before pressing: one answer each, or several. */
  choices?: SlackQuestionChoice[];
  /** The language of the hints Slack shows on a picker. */
  locale?: PromptLocale;
};

/** A question with facts or pickers is drawn with Slack's own blocks, not the chat SDK's card. */
export function isQuestionForm(question: SlackQuestion): boolean {
  return Boolean(question.fields?.length || question.choices?.length);
}

type AnswerValue = { v: 1; u: string | null; l: string };

export function encodeAnswerValue(input: { forUserId: string | null; label: string }): string {
  return JSON.stringify({ v: 1, u: input.forUserId, l: input.label } satisfies AnswerValue);
}

export function decodeAnswerValue(raw: unknown): { forUserId: string | null; label: string } | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AnswerValue> | null;
    if (!parsed || parsed.v !== 1 || typeof parsed.l !== "string" || !parsed.l.trim()) return null;
    return { forUserId: typeof parsed.u === "string" && parsed.u ? parsed.u : null, label: parsed.l };
  } catch {
    return null;
  }
}

function buttonText(label: string): string {
  const oneLine = label.replace(/\s+/g, " ").trim();
  const chars = [...oneLine];
  return chars.length > BUTTON_TEXT_MAX ? `${chars.slice(0, BUTTON_TEXT_MAX - 1).join("")}…` : oneLine;
}

/**
 * The chat-SDK card the Slack adapter turns into Block Kit: the question, what
 * each option means when the agent said so, and one button per option. The
 * fallback text is what a notification shows.
 */
export function slackQuestionMessage(question: SlackQuestion): {
  card: Record<string, unknown>;
  fallbackText: string;
  slackBlocks?: unknown[];
  slackBlocksFallback?: unknown[];
} {
  const described = question.options.filter((o) => o.description?.trim());
  const lines = described.map((o) => `• **${o.label}**: ${o.description!.trim()}`);
  const text = [question.question.trim(), ...(lines.length ? ["", ...lines] : [])].join("\n");
  const buttons = question.options.map((option, index) => ({
    type: "button",
    id: `${SLACK_ANSWER_ACTION_PREFIX}${index}`,
    label: buttonText(option.label),
    value: encodeAnswerValue({ forUserId: question.forUserId, label: option.label }),
    ...(index === 0 ? { style: "primary" } : {}),
  }));
  const card = {
    type: "card",
    ...(question.header?.trim() ? { title: question.header.trim() } : {}),
    children: [
      { type: "text", content: text },
      { type: "actions", children: buttons },
    ],
  };
  if (isQuestionForm(question)) {
    const content = {
      header: question.header,
      fields: question.fields ?? [],
      choices: question.choices ?? [],
      question: question.question,
      buttons: question.options.map((option) => ({
        label: option.label,
        description: option.description,
        value: encodeAnswerValue({ forUserId: question.forUserId, label: option.label }),
      })),
      locale: question.locale ?? "en",
    };
    // The facts two per row (Slack's layout block), and the same message in
    // the classic form in case Slack refuses that block.
    const form = questionFormBlocks(content, "layout");
    // `card` is never drawn for a form: `postSlackQuestion` refuses to post one
    // through an adapter that would ignore the blocks.
    return {
      card,
      fallbackText: form.text,
      [SLACK_BLOCKS_KEY]: form.blocks,
      [SLACK_BLOCKS_FALLBACK_KEY]: questionFormBlocks(content, "fields").blocks,
    };
  }
  return {
    card,
    fallbackText: [question.question.trim(), question.options.map((o) => `[${o.label}]`).join(" ")].join("\n"),
  };
}

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

type RenderContext = {
  adapter?: unknown;
  chatThread?: { post?: (message: unknown) => Promise<unknown> };
  platform?: string;
};

/**
 * Post the question into the Slack thread this turn is answering. False when
 * this is not a Slack turn or the post failed: the caller then tells the agent
 * to ask in plain text, so a question is never lost.
 */
export async function postSlackQuestion(requestContext: ContextReader, question: SlackQuestion): Promise<boolean> {
  const render = requestContext?.get?.(RENDER_CONTEXT_KEY) as RenderContext | undefined;
  if (typeof render?.chatThread?.post !== "function") return false;
  // A form through an adapter that can't post Slack's own blocks would come out
  // as a card without its pickers, and the agent would wait for picks nobody
  // could make.
  if (isQuestionForm(question) && !postsSlackBlocks(render.adapter)) {
    console.warn("[slack-questions] post_refused reason=adapter-cannot-post-blocks");
    return false;
  }
  try {
    await render.chatThread.post(slackQuestionMessage(question));
    return true;
  } catch (err) {
    console.warn(
      `[slack-questions] post_failed options=${question.options.length} reason=${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return false;
  }
}

// ---------------------------------------------------------------------------
// A press
// ---------------------------------------------------------------------------

/** The parts of Slack's `block_actions` payload this reads. */
export type SlackBlockActionsPayload = {
  api_app_id?: string;
  team?: { id?: string } | null;
  user?: { id?: string; team_id?: string };
  channel?: { id?: string };
  container?: { channel_id?: string; message_ts?: string; thread_ts?: string };
  message?: { ts?: string; thread_ts?: string; text?: string; blocks?: unknown[] };
  actions?: Array<{ action_id?: string; action_ts?: string }>;
  /** What every picker in the message holds at the moment of the press. */
  state?: { values?: unknown };
  response_url?: string;
};

export type SlackActionEvent = {
  actionId: string;
  value?: string;
  user?: { userId?: string };
  threadId?: string;
  raw?: unknown;
  adapter?: unknown;
};

type WebhookAdapter = {
  botUserId?: string;
  handleWebhook: (request: Request, options?: { waitUntil?: (task: Promise<unknown>) => void }) => Promise<Response>;
};

/** What a typed message would carry: Slack escapes these three in `text`. */
function escapeSlackText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The text the agent reads: the same `[Answer: …]` a web-app pick arrives as. */
export function answerText(label: string): string {
  return `[Answer: ${label.replace(/\s+/g, " ").trim()}]`;
}

/**
 * The `message` event a press stands for: from the person who pressed, as a
 * reply in the thread the question is in. In a channel it mentions the agent,
 * so it reads as addressed to it: an agent told to answer only mentions
 * answers a press too, and it is routed even in a thread the agent does not
 * follow.
 */
export function answerMessageEnvelope(input: {
  payload: SlackBlockActionsPayload;
  label: string;
  /** The whole message when it says more than the pick (a form's facts and picks). */
  text?: string;
  presserId: string;
  botUserId: string | null;
  now: number;
}): Record<string, unknown> | null {
  const { payload } = input;
  const channel = payload.channel?.id ?? payload.container?.channel_id;
  const messageTs = payload.message?.ts ?? payload.container?.message_ts;
  if (!channel || !messageTs) return null;
  const isDM = channel.startsWith("D");
  // Always inside a thread that exists: the one the question is in, or the
  // question's own. A message at the top of an agent-view DM would be a new
  // Slack session, which the adapter then tries to title and set a status on,
  // by a timestamp no real message has.
  const threadTs = payload.message?.thread_ts ?? payload.container?.thread_ts ?? messageTs;
  const pressedAt = payload.actions?.find((a) => a.action_id?.startsWith(SLACK_ANSWER_ACTION_PREFIX))?.action_ts;
  const ts = pressedAt && /^\d+\.\d+$/.test(pressedAt) ? pressedAt : (input.now / 1000).toFixed(6);
  const mention = !isDM && input.botUserId ? `<@${input.botUserId}> ` : "";
  const team = payload.team?.id ?? payload.user?.team_id;
  return {
    type: "event_callback",
    ...(team ? { team_id: team } : {}),
    ...(payload.api_app_id ? { api_app_id: payload.api_app_id } : {}),
    event_id: `EvAgentOs${randomBytes(8).toString("hex")}`,
    event_time: Math.floor(input.now / 1000),
    event: {
      type: "message",
      channel,
      channel_type: isDM ? "im" : channel.startsWith("G") ? "group" : "channel",
      user: input.presserId,
      text: `${mention}${escapeSlackText(input.text ?? answerText(input.label))}`,
      ts,
      event_ts: ts,
      thread_ts: threadTs,
      ...(team ? { team } : {}),
      [SLACK_ANSWER_MARKER]: true,
    },
  };
}

/** A request signed the way Slack signs its own, for the adapter's `handleWebhook`. */
export function signedSlackRequest(body: string, signingSecret: string, now: number): Request {
  const timestamp = String(Math.floor(now / 1000));
  const signature = `v0=${createHmac("sha256", signingSecret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
  return new Request("https://slack.invalid/agent-os/answer", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
    body,
  });
}

/** The message once answered: everything but its buttons, then what was chosen and by whom. */
export function answeredBlocks(blocks: unknown[] | undefined, label: string, presserId: string): unknown[] {
  const kept = (blocks ?? []).filter(
    (block) => !(block && typeof block === "object" && (block as { type?: unknown }).type === "actions"),
  );
  return [
    ...kept,
    {
      type: "context",
      elements: [
        { type: "plain_text", text: `✓ ${label.replace(/\s+/g, " ").trim()}`.slice(0, 2900), emoji: true },
        { type: "mrkdwn", text: `<@${presserId}>` },
      ],
    },
  ];
}

const NOT_YOURS: Record<PromptLocale, (userId: string) => string> = {
  en: (id) => `Only <@${id}> can answer this one.`,
  ja: (id) => `この質問に回答できるのは <@${id}> さんだけです。`,
  "zh-CN": (id) => `只有 <@${id}> 可以回答这个问题。`,
};

const NOT_SENT: Record<PromptLocale, string> = {
  en: "Your answer didn't go through. Reply in this thread instead.",
  ja: "回答を送信できませんでした。このスレッドに返信してください。",
  "zh-CN": "回答未能送出，请直接在此会话中回复。",
};

/** Where Slack takes replies to an interaction, and nowhere else. */
function isSlackResponseUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname === "hooks.slack.com";
  } catch {
    return false;
  }
}

async function respond(
  responseUrl: string | undefined,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  if (!responseUrl || !isSlackResponseUrl(responseUrl)) return false;
  try {
    const res = await fetchImpl(responseUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch (err) {
    console.warn(`[slack-questions] respond_failed reason=${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

/** One answer per question message, even when two presses race the update that removes the buttons. */
const ANSWERED_TTL_MS = 60 * 60 * 1000;
const answered = new Map<string, number>();

function claim(key: string, now: number): boolean {
  if (answered.size > 512) {
    for (const [k, at] of answered) if (now - at > ANSWERED_TTL_MS) answered.delete(k);
  }
  const at = answered.get(key);
  if (at !== undefined && now - at <= ANSWERED_TTL_MS) return false;
  answered.set(key, now);
  return true;
}

/** Test hook. */
export function __clearSlackAnswers(): void {
  answered.clear();
}

export type SlackAnswerHandlerDeps = (
  | { signingSecret: string; socketForwardingSecret?: never }
  | { socketForwardingSecret: string; signingSecret?: never }
) & {
  /** The reader's language for the two notes this may show the person who pressed. */
  locale?: (threadId: string) => PromptLocale;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

/**
 * Handles a press on one of our buttons. Returns false for any other action id
 * (core's tool-approval buttons), which the caller passes on to core.
 */
export function createSlackAnswerHandler(deps: SlackAnswerHandlerDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  return async function handleSlackAnswer(event: SlackActionEvent): Promise<boolean> {
    if (!event.actionId?.startsWith(SLACK_ANSWER_ACTION_PREFIX)) return false;
    const value = decodeAnswerValue(event.value);
    const payload = (event.raw ?? {}) as SlackBlockActionsPayload;
    const presserId = event.user?.userId ?? payload.user?.id ?? "";
    const channel = payload.channel?.id ?? payload.container?.channel_id;
    const messageTs = payload.message?.ts ?? payload.container?.message_ts;
    const adapter = event.adapter as WebhookAdapter | undefined;
    if (!value || !presserId || !channel || !messageTs || typeof adapter?.handleWebhook !== "function") {
      console.warn(`[slack-questions] press_ignored reason=incomplete action=${event.actionId}`);
      return true;
    }
    const locale = deps.locale?.(event.threadId ?? "") ?? "en";
    if (value.forUserId && value.forUserId !== presserId) {
      await respond(
        payload.response_url,
        { response_type: "ephemeral", replace_original: false, text: NOT_YOURS[locale](value.forUserId) },
        fetchImpl,
      );
      return true;
    }
    // A message with facts or pickers: every picker has to hold something, and
    // the answer carries the whole draft (slack-question-form.ts).
    const reading = readQuestionForm({ blocks: payload.message?.blocks, stateValues: payload.state?.values });
    const unpicked = reading.picks.find((pick) => pick.values.length === 0);
    if (unpicked) {
      await respond(
        payload.response_url,
        { response_type: "ephemeral", replace_original: false, text: pickFirstNote(locale, unpicked.label) },
        fetchImpl,
      );
      return true;
    }
    const at = now();
    const key = `${channel}:${messageTs}`;
    if (!claim(key, at)) return true;

    const envelope = answerMessageEnvelope({
      payload,
      label: value.label,
      text: reading.isForm
        ? formAnswerText(answerText(value.label), reading)
        : questionOf(payload.message?.text)
          ? `${answerText(value.label)}\nQuestion: ${questionOf(payload.message?.text)}`
          : undefined,
      presserId,
      botUserId: adapter.botUserId ?? null,
      now: at,
    });
    let delivered = false;
    if (envelope) {
      try {
        const request = deps.socketForwardingSecret !== undefined
          ? new Request("https://slack.invalid/agent-os/answer", {
              method: "POST",
              headers: { "content-type": "application/json", "x-slack-socket-token": deps.socketForwardingSecret },
              body: JSON.stringify({ type: "socket_event", eventType: "events_api", body: envelope, timestamp: at }),
            })
          : signedSlackRequest(JSON.stringify(envelope), deps.signingSecret, at);
        const res = await adapter.handleWebhook(request, {
          waitUntil: (task) => {
            void Promise.resolve(task).catch((err: unknown) => {
              console.warn(
                `[slack-questions] answer_run_failed reason=${err instanceof Error ? err.message : String(err)}`,
              );
            });
          },
        });
        delivered = res.ok;
        if (!delivered) console.warn(`[slack-questions] answer_refused status=${res.status}`);
      } catch (err) {
        console.warn(`[slack-questions] answer_failed reason=${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!delivered) {
      // Nothing reached the agent: leave the buttons and say so, so the person can press again or type.
      answered.delete(key);
      await respond(
        payload.response_url,
        { response_type: "ephemeral", replace_original: false, text: NOT_SENT[locale] },
        fetchImpl,
      );
      return true;
    }
    const answeredText = `${payload.message?.text ?? ""}\n✓ ${value.label}`.trim();
    const answeredAs = (style: FactsStyle) =>
      reading.isForm
        ? answeredFormBlocks({
            blocks: payload.message?.blocks,
            reading,
            answerLabel: value.label,
            presserId,
            style,
            locale,
          })
        : answeredBlocks(payload.message?.blocks, value.label, presserId);
    // The answered message keeps the style it was posted in. Refused in that
    // style, it is sent once more in the classic one, so the buttons still go.
    const style: FactsStyle = usesLayout(payload.message?.blocks) ? "layout" : "fields";
    const replaced = await respond(
      payload.response_url,
      { replace_original: true, text: answeredText, blocks: answeredAs(style) },
      fetchImpl,
    );
    if (!replaced && style === "layout" && reading.isForm) {
      console.warn("[slack-questions] answered_layout_refused retrying=classic");
      await respond(
        payload.response_url,
        { replace_original: true, text: answeredText, blocks: answeredAs("fields") },
        fetchImpl,
      );
    }
    return true;
  };
}

/**
 * The question of a plain question card, from the message's fallback text
 * (`question` then one line of `[option]`s): in a channel thread the agent is
 * not shown its earlier tool calls, so the answer says what it answers.
 */
function questionOf(fallbackText: string | undefined): string | null {
  if (!fallbackText) return null;
  const lines = fallbackText.split("\n");
  if (lines.length > 1 && /^\[.*\]$/.test(lines[lines.length - 1]!.trim())) lines.pop();
  const question = lines.join(" ").replace(/\s+/g, " ").trim();
  return question ? question.slice(0, 600) : null;
}

/** True for the `message` built from a press: there is no Slack message to put a reaction on. */
export function isSlackAnswerMessage(message: { raw?: unknown } | null | undefined): boolean {
  const raw = message?.raw;
  return Boolean(raw && typeof raw === "object" && (raw as Record<string, unknown>)[SLACK_ANSWER_MARKER] === true);
}
