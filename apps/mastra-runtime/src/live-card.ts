import { activityForCard, activityPreview, type TurnActivity } from "./turn-activity.js";
// Lark replies as one live card.
//
// Core renders a channel turn as separate plain messages: each text segment
// posted when it ends. On Lark a turn becomes ONE card instead, patched in
// place while the agent works: the tool steps as small grey lines and the
// reply streaming in, then the finished reply with its link buttons
// (reply-buttons.ts) and a "✓ 4 steps · 38s" footer. A plain message can't be
// turned into a card later, which is why the buttons used to need a message
// of their own.
//
// How it hooks in: `installLiveCards` swaps core's channel renderer (output
// processor `chat-channel-render`) for a wrapper. On a Lark turn the wrapper
// feeds every chunk to the card, and hands core's renderer everything EXCEPT
// the text, so core still posts what it owns (approval prompts, generated
// files, safety blocks) and never posts the reply itself. An `error` reaches
// core as an `abort`, which closes its session without posting: the card
// shows the error. Every other platform, and any run without core's render
// context, goes straight to core as before.
//
// When it opens: on the first step, heads-up (`progress_update`), or line of
// reply text — so the notification preview says something — and never for a
// turn that stays silent. Updates are throttled to one every 1.5 s.
//
// Lark doesn't notify on a card update, so when the reply (or an error, or an
// approval wait) arrives after the card has sat for 30 s, it starts a NEW card:
// the person who walked away gets pinged, and the old card stays as the step
// log ("↓ continued below"). The same split happens when a DM steers the turn
// mid-run, so the answer to the new message lands under it. A reply too big
// for a card goes out as text, with the buttons in a card under it.
//
// A restart ends the run with the process, and nothing would ever touch its card
// again, leaving "Working on it…" up for good. So the shutdown handler closes open
// Lark cards first, saying what happened (closeLiveCardsOnShutdown). Agent OS
// turns stay out of it: their lease sweep hands them to the next boot. A hard kill
// (out of memory) never reaches the handler, so its card still stays open.
//
// A Lark turn whose run fails is run once more (lark-turn-failure.ts). Its card
// then doesn't end with the error: one already in the chat keeps its steps,
// drops the half-written reply and says it is trying again, and the second run
// draws a card of its own. A turn that had shown nothing yet stays silent.
//
// `LARK_LIVE_CARD=off` turns it all off: Lark replies post exactly as before.
//
// Agent OS groups (the `agentos` adapter) get the same live card, always on.
// What differs is where the card goes, so the session draws a platform-neutral
// ReplyCardView and a CardSink turns it into the platform's postable: Lark
// card JSON, or the view itself stored as the group message's card
// (agentos-card.ts). Agent OS notifies on the card's first post and on its
// completion, so its sink never splits a quiet card the way Lark's must.

import { AgentChannels } from "@mastra/core/channels";

import { agentosCardSink } from "./agentos-card.js";
import { humanizeChannelError } from "./channel-error-copy.js";
import { retryFailedLarkTurn } from "./lark-turn-failure.js";
import { normalizePromptLocale, type PromptLocale } from "./prompt-locale.js";
import {
  clampViewText,
  fitsLarkCard,
  larkViewMessage,
  type LarkCardMessage,
  type ReplyCardView,
} from "./lark-card.js";
import { channelTurn, channelTurnKey, isFinalStep, replyButtonsMessage, takeReplyButtons } from "./reply-buttons.js";

/** Core's request-context key for the turn's render context. */
const RENDER_CONTEXT_KEY = "__mastra_chat_channel_render";
/** Core's channel renderer; the wrapper keeps the id so nothing that looks it up notices. */
const CORE_RENDERER_ID = "chat-channel-render";
/** Where the wrapper keeps its session on core's per-run processor state. */
const STATE_KEY = "agentOsLiveCard";

export const LIVE_CARD_PUSH_INTERVAL_MS = 1_500;
export const LIVE_CARD_FRESH_AFTER_MS = 30_000;
/** The least time between two redraws that only move a teammate's progress line. */
export const DELEGATION_REDRAW_MS = 10_000;
/** Reply text a card waits for before opening, so the notification preview reads as something. */
const OPEN_AFTER_CHARS = 24;
const VISIBLE_STEPS = 6;
const MAX_NOTE_CHARS = 200;

/** `LARK_LIVE_CARD=off` turns the live card off. Read per turn, so a restart isn't needed. */
export function liveCardsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.LARK_LIVE_CARD ?? "").trim().toLowerCase();
  return !(value === "off" || value === "0" || value === "false");
}

export type CardLang = "en" | "ja" | "zh";

const KANA = /[぀-ヿ]/;
const HAN = /[一-鿿]/;
/** Common simplified characters modern Japanese never writes (們→们, 這→这, 発→发 …). */
const ZH_ONLY = /[们这么说识别档处运题问吗呢吧还给让对时从过见进帮发谢请个为开关账单钱现认订该东车业务报确]/;

/**
 * The language a piece of text is in, as far as the card's own words go.
 * Kanji alone can't tell: 「修正不要」 is Japanese and Chinese alike, so it
 * is null unless a simplified-only character gives Chinese away.
 */
export function detectCardLang(text: string | null | undefined): CardLang | null {
  if (!text) return null;
  if (KANA.test(text)) return "ja";
  if (ZH_ONLY.test(text)) return "zh";
  if (HAN.test(text)) return null;
  if (/[A-Za-z]{3}/.test(text)) return "en";
  return null;
}

type Copy = {
  working: string;
  steps: (n: number) => string;
  more: (n: number) => string;
  stopped: string;
  approval: string;
  continued: string;
  below: string;
  undelivered: string;
  /** Its turn died with a restart. In a group only an @-mention reaches the agent. */
  interrupted: (inGroup: boolean) => string;
  /** The run failed and the turn is being run again (lark-turn-failure.ts). */
  retrying: string;
  /** A teammate's run waits for a free slot (agent_run's dispatch pool). */
  queued: string;
  /** A teammate's run has started but done nothing yet. */
  starting: string;
};

const COPY: Record<CardLang, Copy> = {
  en: {
    working: "Working on it…",
    steps: (n) => (n === 1 ? "1 step" : `${n} steps`),
    more: (n) => `+${n} more`,
    stopped: "Stopped",
    approval: "Waiting for approval",
    continued: "Continued below",
    below: "Reply below",
    undelivered: "⚠️ This reply couldn't be delivered: Lark refused its content.",
    interrupted: (inGroup) =>
      `⚠️ The agent computer restarted before this finished. Please send it again${inGroup ? " with an @-mention" : ""}.`,
    retrying: "Interrupted by a temporary error. Trying again…",
    queued: "Waiting for a free slot",
    starting: "Starting",
  },
  ja: {
    working: "作業中…",
    steps: (n) => `${n} ステップ`,
    more: (n) => `ほか ${n} 件`,
    stopped: "停止しました",
    approval: "承認待ち",
    continued: "続きは下に",
    below: "回答は下に",
    undelivered: "⚠️ この返信は配信できませんでした（Lark が内容を受け付けませんでした）。",
    interrupted: (inGroup) =>
      `⚠️ エージェントコンピューターの再起動で、処理が途中で止まりました。お手数ですが、${inGroup ? "@ を付けて" : ""}もう一度送ってください。`,
    retrying: "一時的なエラーで中断しました。もう一度実行しています…",
    queued: "空きを待っています",
    starting: "開始しています",
  },
  zh: {
    working: "处理中…",
    steps: (n) => `${n} 个步骤`,
    more: (n) => `另有 ${n} 项`,
    stopped: "已停止",
    approval: "等待批准",
    continued: "继续见下方",
    below: "回复见下方",
    undelivered: "⚠️ 此回复无法送达：Lark 拒绝了其内容。",
    interrupted: (inGroup) => `⚠️ 智能体电脑重启，处理已中断。请${inGroup ? "在 @ 我后" : ""}重新发送。`,
    retrying: "因临时错误中断，正在重试…",
    queued: "正在等待空闲名额",
    starting: "正在开始",
  },
};

export function formatCardDuration(ms: number, lang: CardLang): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (lang === "en") return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
  const hour = lang === "ja" ? "時間" : "小时";
  return h ? `${h}${hour}${m}分` : m ? `${m}分${s}秒` : `${s}秒`;
}

/**
 * Tools that never show as a step: their effect is on the card itself. A memory
 * write shows ("Updating memory"), so people can see when the agent wrote
 * something down; its details stay off the card (turn-activity.ts).
 */
const HIDDEN_STEPS = new Set(["progress_update", "reply_buttons", "show_qr"]);

/**
 * Steps that show in a card's list but never open a card by themselves. A turn
 * that only wrote something down and chose not to answer (a group message the
 * agent lets pass) stays silent, as it was when memory writes were hidden.
 */
const QUIET_STEPS = new Set(["updateWorkingMemory"]);

/** Whether a card has a step worth posting it for. */
function hasLoudStep(steps: readonly { tool: string }[]): boolean {
  return steps.some((step) => !QUIET_STEPS.has(step.tool));
}

type StepFamily = { test: RegExp; emoji: string } & Record<CardLang, string>;

/**
 * What each kind of tool reads as. Words only, never arguments: a group is a
 * shared surface, so no query, path or URL goes on the card (the same rule as
 * the Slack and Teams tool trail in channels.ts).
 */
const STEP_FAMILIES: StepFamily[] = [
  { test: /(^|_)web_search$/, emoji: "🔎", en: "Searching the web", ja: "ウェブを検索", zh: "搜索网页" },
  { test: /^(exa_get_contents|gemini_url_context|web_fetch|fetch_url)$/, emoji: "🌐", en: "Reading a web page", ja: "ウェブページを確認", zh: "读取网页" },
  { test: /^browser_/, emoji: "🧭", en: "Using the browser", ja: "ブラウザを操作", zh: "操作浏览器" },
  { test: /^mastra_workspace_(execute_command|get_process_output|kill_process)$/, emoji: "💻", en: "Running a command", ja: "コマンドを実行", zh: "运行命令" },
  { test: /^mastra_workspace_(write_file|edit_file|ast_edit|delete|mkdir)$/, emoji: "✏️", en: "Editing files", ja: "ファイルを編集", zh: "编辑文件" },
  { test: /^mastra_workspace_/, emoji: "📄", en: "Reading files", ja: "ファイルを確認", zh: "查看文件" },
  { test: /^(skill|skill_read|skill_search|load_skill|search_skills)$/, emoji: "📘", en: "Reading a skill", ja: "スキルを確認", zh: "查看技能" },
  { test: /^updateWorkingMemory$/, emoji: "🧠", en: "Updating memory", ja: "メモリを更新", zh: "更新记忆" },
  { test: /^agent_run$/, emoji: "🤝", en: "Asking another agent", ja: "他のエージェントに依頼", zh: "请其他智能体协助" },
  { test: /^(table_[a-z_]+|data_table)$/, emoji: "📊", en: "Working with a table", ja: "テーブルを操作", zh: "处理表格" },
  { test: /^(task_[a-z_]+|write_todos|read_todos)$/, emoji: "🗂️", en: "Updating tasks", ja: "タスクを更新", zh: "更新任务" },
  { test: /^project_/, emoji: "📁", en: "Working in a project", ja: "プロジェクトを操作", zh: "处理项目" },
  { test: /^drive_/, emoji: "☁️", en: "Using Drive", ja: "ドライブを操作", zh: "使用云盘" },
  { test: /^html_link$/, emoji: "🔗", en: "Creating a page", ja: "ページを作成", zh: "创建页面" },
  { test: /^html_link_visibility$/, emoji: "🔗", en: "Changing who can open a page", ja: "ページの公開範囲を変更", zh: "更改页面的公开范围" },
  { test: /^file_link$/, emoji: "🔗", en: "Creating a file link", ja: "ファイルのリンクを作成", zh: "创建文件链接" },
  { test: /^chat_send_file$/, emoji: "📎", en: "Sending a file", ja: "ファイルを送信", zh: "发送文件" },
  { test: /^group_read$/, emoji: "💬", en: "Reading a group", ja: "グループを確認", zh: "查看群组" },
  { test: /^group_post$/, emoji: "💬", en: "Posting to a group", ja: "グループに投稿", zh: "发布到群组" },
  { test: /^project_chat_post$/, emoji: "💬", en: "Posting to a Project's chat", ja: "プロジェクトのチャットに投稿", zh: "发布到项目聊天" },
  { test: /^send_email$/, emoji: "✉️", en: "Sending an email", ja: "メールを送信", zh: "发送邮件" },
  { test: /^gpt_image_generate$/, emoji: "🎨", en: "Creating an image", ja: "画像を作成", zh: "生成图片" },
  { test: /^video_generate$/, emoji: "🎬", en: "Creating a video", ja: "動画を作成", zh: "生成视频" },
  { test: /^(video_edit|video_merge_audio|video_subtitle)$/, emoji: "✂️", en: "Editing a video", ja: "動画を編集", zh: "编辑视频" },
  { test: /^(gpt_ocr|zengin_ocr)$/, emoji: "🔍", en: "Reading a document", ja: "書類を読み取り", zh: "识别文档" },
  { test: /^transcribe_audio$/, emoji: "🎧", en: "Transcribing audio", ja: "音声を文字起こし", zh: "转写音频" },
  { test: /^transcribe_meeting$/, emoji: "🎙️", en: "Transcribing a meeting", ja: "会議を文字起こし", zh: "转写会议录音" },
  { test: /^voice_generate$/, emoji: "🔊", en: "Recording a voiceover", ja: "音声を収録", zh: "录制配音" },
  { test: /^voice_list$/, emoji: "🔊", en: "Finding a voice", ja: "声を探す", zh: "查找声音" },
  { test: /^music_generate$/, emoji: "🎵", en: "Composing background music", ja: "BGMを作成", zh: "生成背景音乐" },
];

const ACRONYMS = new Set(["api", "csv", "html", "json", "ocr", "pdf", "r2", "sql", "url"]);

/** `lark_message_search` → "Lark Message Search" (same rule as the web app's toolDisplayName). */
function humanizeToolName(name: string): string {
  const stripped = name.replace(/^mastra_workspace_/, "").replace(/^mastra_/, "").trim();
  if (!stripped) return "Tool";
  return stripped
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => (ACRONYMS.has(part.toLowerCase()) ? part.toUpperCase() : part.replace(/^\w/, (c) => c.toUpperCase())))
    .join(" ");
}

/** The step line for a tool call, or null for a tool that never shows. */
export function stepLabel(toolName: string, lang: CardLang): string | null {
  if (!toolName || HIDDEN_STEPS.has(toolName)) return null;
  const family = STEP_FAMILIES.find((f) => f.test.test(toolName));
  return family ? `${family.emoji} ${family[lang]}` : `⚙️ ${humanizeToolName(toolName)}`;
}

type Step = TurnActivity & { error: boolean };

/** Runs of the same step fold into "×3"; only the latest few show. */
export function compactSteps(steps: { label: string; error?: boolean }[], lang: CardLang): string[] {
  const runs: { label: string; n: number }[] = [];
  for (const step of steps) {
    const label = step.error ? `${step.label} ⚠️` : step.label;
    const last = runs[runs.length - 1];
    if (last && last.label === label) last.n += 1;
    else runs.push({ label, n: 1 });
  }
  const lines = runs.map(({ label, n }) => (n > 1 ? `${label} ×${n}` : label));
  if (lines.length <= VISIBLE_STEPS) return lines;
  return [COPY[lang].more(lines.length - VISIBLE_STEPS), ...lines.slice(-VISIBLE_STEPS)];
}

/** The card's language as the runtime's locale ("zh" is Simplified Chinese here). */
export function cardLangLocale(lang: CardLang): PromptLocale {
  return lang === "zh" ? "zh-CN" : lang;
}

/** The card's language for a locale the run knows, or null for one it doesn't. */
export function cardLangForLocale(locale: unknown): CardLang | null {
  const known = normalizePromptLocale(locale);
  return known === "zh-CN" ? "zh" : known;
}

/** A run error's own words, whatever shape it arrived in. */
function rawErrorText(raw: unknown): string {
  let message = "";
  if (raw instanceof Error) message = raw.message;
  else if (typeof raw === "string") message = raw;
  else if (raw && typeof raw === "object" && typeof (raw as { message?: unknown }).message === "string") {
    message = (raw as { message: string }).message;
  } else if (raw != null) {
    try {
      message = JSON.stringify(raw);
    } catch {
      message = String(raw);
    }
  }
  return message.trim() || "Unknown error";
}

/** What the chat reads for a run error, in the card's language: the same copy core's error post would carry. */
export function liveCardErrorCopy(raw: unknown, lang: CardLang = "en"): string {
  const message = rawErrorText(raw);
  const display = message.length > 500 ? `${message.slice(0, 500)}…` : message;
  return humanizeChannelError(display, cardLangLocale(lang)) ?? `❌ Error: ${display}`;
}

/**
 * A failed send, with what Lark answered: the SDK's error message alone is
 * just "Request failed with status code 403", and a gateway block (empty
 * body) reads very differently from a Lark error code.
 */
function describeSendError(err: unknown): string {
  const e = err as { message?: unknown; response?: unknown; cause?: { response?: unknown } } | null;
  const res = (e?.response ?? e?.cause?.response) as
    | { status?: number; data?: unknown; config?: { url?: string } }
    | undefined;
  const parts = [`reason=${err instanceof Error ? err.message : String(err)}`];
  if (res?.status) parts.push(`status=${res.status}`);
  if (res?.config?.url) parts.push(`url=${res.config.url}`);
  if (res && "data" in res) {
    const body = typeof res.data === "string" ? res.data : JSON.stringify(res.data ?? null);
    parts.push(`body=${(body || "(empty)").slice(0, 300)}`);
  }
  return parts.join(" ");
}

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

/** The slice of core's render context the card drives. */
type RenderContext = {
  platform?: string;
  chatThread?: { id: string; post: (message: unknown) => Promise<{ id?: string } | null | undefined> };
  adapter?: { editMessage: (threadId: string, messageId: string, message: unknown) => Promise<unknown> };
  channelToolNames?: Set<string>;
};

type OutputPart = { type?: string; payload?: Record<string, unknown> & { stepResult?: { isContinued?: unknown } } };

type CardSlot = {
  messageId: string | null;
  postedAt: number | null;
  /** When reply text last streamed in. */
  textAt: number | null;
  text: string;
  steps: Step[];
  note: string | null;
  /** A post or edit for this card is queued, so it is (about to be) in the chat. */
  queued: boolean;
  /** Sealed or finished: working updates no longer apply. */
  closed: boolean;
  /** The card couldn't be posted; the turn's output falls back to plain messages. */
  failed: boolean;
};

const emptyCard = (): CardSlot => ({
  messageId: null,
  postedAt: null,
  textAt: null,
  text: "",
  steps: [],
  note: null,
  queued: false,
  closed: false,
  failed: false,
});

const visibleText = (text: string) => text.replace(/[​-‍﻿]/g, "").trim();

export type LiveCardOutcome =
  | { kind: "done" }
  | { kind: "stopped" }
  | { kind: "error"; message: string }
  /** The run failed and the platform runs the turn again: this card is not the turn's last word. */
  | { kind: "retrying" };

/** What a card is saying when it is written: still working, sealed by a redirect, or the turn's last word. */
export type CardPhase = "working" | "continued" | "done" | "stopped" | "failed" | "approval";

/** Where a live card goes: one per platform. */
export type CardSink = {
  /** The postable (post or edit) for this view; `requestContext` is the run's. */
  message(view: ReplyCardView, phase: CardPhase, requestContext: ContextReader): unknown;
  /** Whether a finished reply fits its card; when not, the reply goes out as plain messages. */
  fits(message: unknown): boolean;
  /** A still-streaming view, cut so its card fits. */
  clamp(view: ReplyCardView): ReplyCardView;
  /** A card quiet this long starts a new one for its next news (the platform doesn't notify on edits). */
  freshAfterMs: number;
  /** The notice for a reply the platform refused outright, or null to say nothing. */
  undelivered(lang: CardLang): string | null;
  /** Told how the turn ended, once its last render is in the chat. */
  finished?(requestContext: ContextReader, outcome: LiveCardOutcome): void;
  /** Hands the platform the new session, for signals that don't travel in the stream (a redirect). */
  attach?(requestContext: ContextReader, session: LiveCardSession): void;
  /** Told the run produced a chunk (the platform watches for a wedged run). */
  touched?(requestContext: ContextReader): void;
  /** The platform draws a working step's live line (`activity[].detail`), so a teammate's progress is worth a redraw. */
  drawsStepDetail?: boolean;
  /**
   * A processor tripwire ends the turn as an error on the card. Without it a
   * tripwire with no step looks like an interrupted run and is run again.
   */
  endsOnTripwire?: boolean;
  /** Close this card when the agent computer shuts down: nothing else will. */
  closesOnShutdown?: boolean;
  /**
   * The turn's run failed with `rawError`. True when the platform runs the
   * turn again, so the card says that in place of the error; `giveUp` is called
   * if no second run starts after all.
   */
  retries?(requestContext: ContextReader, rawError: string, giveUp: () => Promise<void>): boolean;
};

export const larkCardSink: CardSink = {
  message: (view) => larkViewMessage(view),
  fits: (message) => fitsLarkCard((message as LarkCardMessage).larkCard),
  clamp: clampViewText,
  freshAfterMs: LIVE_CARD_FRESH_AFTER_MS,
  undelivered: (lang) => COPY[lang].undelivered,
  closesOnShutdown: true,
  retries: (requestContext, rawError, giveUp) => retryFailedLarkTurn(requestContext, rawError, giveUp),
};

/** Platforms whose group cards name the sender: they notify the people a post names. */
const NAMING_PLATFORMS = new Set(["lark", "agentos"]);

/** Live sessions by channel turn, so `progress_update` can put its heads-up on the card. */
const sessions = new Map<string, { session: LiveCardSession; at: number }>();
/** A run that never finishes (crash, lost stream) must not keep its entry forever. */
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

function registerSession(key: string, session: LiveCardSession): void {
  const now = Date.now();
  if (sessions.size > 64) {
    for (const [k, entry] of sessions) if (now - entry.at > SESSION_TTL_MS) sessions.delete(k);
  }
  sessions.set(key, { session, at: now });
}

function unregisterSession(key: string, session: LiveCardSession): void {
  if (sessions.get(key)?.session === session) sessions.delete(key);
}

/**
 * Put a heads-up on the turn's live card instead of posting it. False when
 * the turn has no live card (another platform, or the card couldn't post),
 * in which case the caller posts it as a message.
 */
export function noteLiveCard(requestContext: ContextReader, text: string): boolean {
  const key = channelTurnKey(requestContext);
  return key ? (sessions.get(key)?.session.setNote(text) ?? false) : false;
}

/** How far a teammate (`agent_run`) has got: its newest step anywhere below, and every step it and its own helpers took. */
export type DelegationProgress = { queued: boolean; tool: string | null; steps: number };

/**
 * Show a teammate's progress on the `agent_run` step `toolCallId` of the
 * turn's live card, and count it as the turn doing something (its silence
 * watchdog). False when the turn has no live card or no such step.
 */
export function noteLiveCardDelegation(
  requestContext: ContextReader,
  toolCallId: string,
  progress: DelegationProgress,
): boolean {
  const key = channelTurnKey(requestContext);
  return key ? (sessions.get(key)?.session.setDelegation(toolCallId, progress) ?? false) : false;
}

/** The line under a teammate's step: "Working with a table · 412 steps", in the card's language. */
export function delegationDetail(progress: DelegationProgress, lang: CardLang): string {
  const copy = COPY[lang];
  if (progress.queued) return copy.queued;
  const label = progress.tool ? stepLabel(progress.tool, lang) : null;
  const words = label ? label.slice(label.indexOf(" ") + 1) : null;
  const steps = Math.max(0, Math.floor(progress.steps));
  if (steps === 0) return words ?? copy.starting;
  return [words, copy.steps(steps)].filter(Boolean).join(" · ");
}

/**
 * How long a shutdown waits for Lark to take the closing cards. Below the
 * shutdown handler's deadline, which still has its own work to do.
 */
export const LIVE_CARD_SHUTDOWN_WAIT_MS = 5_000;

/**
 * The agent computer is going down: end every open Lark card with a line saying
 * so, so nobody waits on one that will never move again. Never throws, and never
 * outlasts `waitMs`. Returns how many cards it tried to close.
 */
export async function closeLiveCardsOnShutdown(waitMs: number = LIVE_CARD_SHUTDOWN_WAIT_MS): Promise<number> {
  const open = [...sessions.values()].map((entry) => entry.session).filter((session) => session.closesOnShutdown);
  if (open.length === 0) return 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  await Promise.race([Promise.allSettled(open.map((session) => session.interrupt())), expired]);
  clearTimeout(timer);
  return open.length;
}

export class LiveCardSession {
  readonly #render: RenderContext & Required<Pick<RenderContext, "chatThread" | "adapter">>;
  readonly #sink: CardSink;
  readonly #requestContext: ContextReader;
  readonly #key: string | null;
  readonly #intervalMs: number;
  readonly #freshAfterMs: number;
  readonly #now: () => number;
  readonly #startedAt: number;
  /** In a group, the sender to @-mention on the cards that have something for them (#view). */
  #mention: string | null;
  #lang: CardLang;
  #card: CardSlot = emptyCard();
  /** The turn's most recently posted card, for a notice when the reply can't be delivered. */
  #lastShown: CardSlot | null = null;
  #chain: Promise<void> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastPush = 0;
  #stepCount = 0;
  #lastDelegationPush = Number.NEGATIVE_INFINITY;
  #stepHasText = false;
  #approval = false;
  #finished = false;
  /** A follow-up joined the run: the next step answers it, in a new card. */
  #redirect: { author: string | null } | null = null;

  constructor(opts: {
    render: RenderContext & Required<Pick<RenderContext, "chatThread" | "adapter">>;
    requestContext: ContextReader;
    lang: CardLang;
    sink?: CardSink;
    intervalMs?: number;
    freshAfterMs?: number;
    now?: () => number;
  }) {
    this.#render = opts.render;
    this.#sink = opts.sink ?? larkCardSink;
    this.#requestContext = opts.requestContext;
    this.#lang = opts.lang;
    this.#intervalMs = opts.intervalMs ?? LIVE_CARD_PUSH_INTERVAL_MS;
    this.#freshAfterMs = opts.freshAfterMs ?? this.#sink.freshAfterMs;
    this.#now = opts.now ?? Date.now;
    this.#startedAt = this.#now();
    const turn = channelTurn(opts.requestContext);
    this.#mention = turn && NAMING_PLATFORMS.has(turn.platform) && !turn.isDM ? turn.userId : null;
    this.#key = channelTurnKey(opts.requestContext);
    if (this.#key) registerSession(this.#key, this);
    this.#sink.attach?.(opts.requestContext, this);
  }

  /**
   * A follow-up was delivered into the running turn. Core 1.75 puts no chunk
   * in the stream for it, so the platform says so: the model reads it from
   * its next step, and that step starts the card that answers it.
   */
  redirect(author: string | null): void {
    if (this.#finished) return;
    this.#redirect = { author };
  }

  get endsOnTripwire(): boolean {
    return this.#sink.endsOnTripwire === true;
  }

  /** The language the card's own words are in. */
  get lang(): CardLang {
    return this.#lang;
  }

  get closesOnShutdown(): boolean {
    return this.#sink.closesOnShutdown === true;
  }

  /** The process is going down under this turn. A quiet card gets a new one, so it pings (#isStale). */
  interrupt(): Promise<void> {
    return this.finish({ kind: "error", message: COPY[this.#lang].interrupted(this.#mention !== null) });
  }

  /** Feed one stream chunk. Never blocks: posts and edits run on the session's own queue. */
  observe(part: OutputPart): void {
    if (this.#finished || !part) return;
    this.#sink.touched?.(this.#requestContext);
    const payload = part.payload ?? {};
    switch (part.type) {
      case "step-start":
        this.#stepHasText = false;
        if (this.#redirect) {
          const { author } = this.#redirect;
          this.#redirect = null;
          this.#seal();
          if (this.#mention !== null && author) this.#mention = author;
        }
        return;
      case "text-delta": {
        const piece = typeof payload.text === "string" ? payload.text : "";
        if (!piece) return;
        if (!this.#stepHasText) {
          this.#stepHasText = true;
          // The reply arriving after a long quiet stretch: a new message, so it notifies.
          if (this.#isStale()) this.#seal();
          const card = this.#card;
          if (card.text.trim() && !card.text.endsWith("\n\n")) card.text += "\n\n";
        }
        this.#card.text += piece;
        this.#card.textAt = this.#now();
        this.#schedule();
        return;
      }
      case "step-finish":
        this.#stepHasText = false;
        // Short text that ended its step still deserves the card.
        if (visibleText(this.#card.text)) this.#schedule(true);
        return;
      case "tool-call": {
        const name = typeof payload.toolName === "string" ? payload.toolName : "";
        if (this.#render.channelToolNames?.has(name)) return;
        const label = stepLabel(name, this.#lang);
        if (!label) return;
        this.#stepCount += 1;
        this.#card.steps.push({ id: String(payload.toolCallId ?? ""), tool: name, label, status: "working", input: activityPreview(payload.args ?? payload.input, name), error: false });
        this.#schedule();
        return;
      }
      case "tool-result":
      case "tool-error": {
        const step = this.#card.steps.find((s) => s.id === String(payload.toolCallId ?? ""));
        if (step) {
          step.error = part.type === "tool-error" || payload.isError === true;
          step.status = step.error ? "failed" : "done";
          delete step.detail;
          step.result = activityPreview(payload.result ?? payload.error ?? payload.output, step.tool);
          this.#schedule();
        }
        return;
      }
      case "tool-call-approval":
        this.#approval = true;
        return;
      case "data-user-message": {
        // A DM steered the turn (or a follow-up redirected an Agent OS group
        // turn): what follows answers the new message, under it, and in a
        // group names whoever sent it.
        this.#seal();
        const author = redirectAuthor(part);
        if (this.#mention !== null && author) this.#mention = author;
        return;
      }
      default:
        return;
    }
  }

  /**
   * A teammate's progress, on its `agent_run` step. Every report counts as the
   * turn doing something, so a long hand-off isn't stopped as silent, even
   * when its step sits on a card a follow-up sealed. The card is redrawn only
   * when the line changes. False when the current card has no such working step.
   */
  setDelegation(toolCallId: string, progress: DelegationProgress): boolean {
    if (this.#finished) return false;
    this.#sink.touched?.(this.#requestContext);
    const step = this.#card.steps.find((s) => s.id === toolCallId);
    if (!step || step.status !== "working") return false;
    if (!this.#sink.drawsStepDetail) return true;
    const detail = delegationDetail(progress, this.#lang);
    if (step.detail === detail) return true;
    step.detail = detail;
    // The count moves on every report; one redraw in a while is enough to
    // show the work is moving, and an hour-long hand-off stays a few hundred writes.
    if (this.#now() - this.#lastDelegationPush < DELEGATION_REDRAW_MS) return true;
    this.#lastDelegationPush = this.#now();
    this.#schedule();
    return true;
  }

  /** The turn's heads-up, shown as the card's status line. */
  setNote(text: string): boolean {
    if (this.#finished || this.#card.failed) return false;
    const note = text.replace(/\s+/g, " ").trim();
    if (!note) return false;
    this.#card.note = note.length > MAX_NOTE_CHARS ? `${note.slice(0, MAX_NOTE_CHARS - 1)}…` : note;
    this.#schedule(true);
    return true;
  }

  /**
   * The run failed: `raw` is the error, `message` what the chat would read for
   * it. Where the platform runs the turn again, the card says that instead,
   * and the error is posted only if no second run starts.
   */
  async fail(raw: unknown, message: string): Promise<void> {
    if (this.#finished) return;
    const retrying =
      this.#sink.retries?.(this.#requestContext, rawErrorText(raw), async () => {
        try {
          await this.#render.chatThread.post(message);
        } catch (err) {
          console.warn(`[live-card] error_post_failed ${describeSendError(err)}`);
        }
      }) === true;
    await this.finish(retrying ? { kind: "retrying" } : { kind: "error", message });
  }

  /**
   * The turn is being run again. A card in the chat keeps its steps and says
   * so; its half-written reply goes, because the second run answers in full.
   * A card that was never posted stays unposted.
   */
  async #closeForRetry(outcome: LiveCardOutcome): Promise<void> {
    this.#finished = true;
    if (this.#key) unregisterSession(this.#key, this);
    const card = this.#card;
    card.closed = true;
    const view = this.#view({
      text: "",
      steps: compactSteps(card.steps, this.#lang),
      activity: activityForCard(card.steps),
      status: `↻ ${COPY[this.#lang].retrying}`,
    });
    this.#enqueue(async () => {
      // Decided here, once every earlier post has landed or been skipped.
      if (card.messageId === null || card.failed) return;
      await this.#upsert(card, this.#sink.message(view, "continued", this.#requestContext));
    });
    await this.#chain;
    this.#sink.finished?.(this.#requestContext, outcome);
  }

  /** Render the turn's last state and wait until it is in the chat. */
  async finish(outcome: LiveCardOutcome): Promise<void> {
    if (this.#finished) return;
    this.#clearTimer();
    // Only a finished reply keeps its links; a failed or stopped one drops them.
    const taken = takeReplyButtons(this.#requestContext);
    if (outcome.kind === "retrying") return this.#closeForRetry(outcome);
    const buttons = outcome.kind === "done" ? taken : [];
    if (outcome.kind === "done" && this.#approval) outcome = { kind: "error", message: "This tool requested a retired approval pause. Continue in the conversation after updating the agent computer." };
    const approval = false;
    const error = outcome.kind === "error" ? outcome.message : null;
    // Something new for a card that has sat quiet: its own message, so it notifies.
    if ((error || buttons.length > 0 || approval) && this.#isStale()) this.#seal();
    this.#finished = true;
    if (this.#key) unregisterSession(this.#key, this);

    const card = this.#card;
    card.closed = true;
    const text = visibleText(card.text);
    const lang = detectCardLang(text) ?? this.#lang;
    const copy = COPY[lang];
    const footer = this.#footer(outcome, lang);
    const shown = card.messageId !== null || card.queued;
    if (!shown && !text && !error && buttons.length === 0 && !approval) {
      await this.#chain;
      this.#sink.finished?.(this.#requestContext, outcome);
      return;
    }
    const view = this.#view(
      approval
        ? { text, steps: compactSteps(card.steps, lang), buttons, status: `⏸ ${copy.approval}` }
        : { text, error, buttons, status: footer, steps: compactSteps(card.steps, lang), activity: activityForCard(card.steps) },
      approval,
    );
    const phase: CardPhase = approval ? "approval" : outcome.kind === "error" ? "failed" : outcome.kind;

    this.#enqueue(async () => {
      if (!card.failed) {
        const message = this.#sink.message(view, phase, this.#requestContext);
        if (this.#sink.fits(message) && (await this.#upsert(card, message))) return;
        // Too big for a card (or the platform refused it): the card keeps the steps, the reply goes out as text.
        if (card.messageId !== null || hasLoudStep(card.steps)) {
          const status = [footer, `↓ ${copy.below}`].filter(Boolean).join(" · ");
          await this.#upsert(
            card,
            this.#sink.message(
              this.#view({ text: "", steps: compactSteps(card.steps, lang), status }),
              phase,
              this.#requestContext,
            ),
          );
        }
      }
      if (!(await this.#postPlain(text, buttons, error))) await this.#markUndelivered(lang, footer);
    });
    await this.#chain;
    this.#sink.finished?.(this.#requestContext, outcome);
  }

  /**
   * Lark refused the reply outright, card and text alike. Its gateway answers
   * some content with a bare 403 (a reply quoting `sleep 45` is enough), so
   * say so where the person is looking instead of leaving "↓ reply below"
   * over nothing: on the latest card, or as a short message of its own.
   */
  async #markUndelivered(lang: CardLang, footer: string | null): Promise<void> {
    console.warn("[live-card] reply_undelivered");
    const notice = this.#sink.undelivered(lang);
    if (!notice) return;
    const target = this.#lastShown;
    const view = this.#view(
      target ? { text: "", steps: compactSteps(target.steps, lang), error: notice, status: footer } : { text: "" },
    );
    if (target && (await this.#upsert(target, this.#sink.message(view, "failed", this.#requestContext)))) return;
    try {
      await this.#render.chatThread.post(notice);
    } catch (err) {
      console.warn(`[live-card] notice_post_failed ${describeSendError(err)}`);
    }
  }

  /**
   * The card has sat with no new reply text for a while. Lark doesn't notify
   * on edits, so whoever walked away would never learn that more arrived.
   */
  #isStale(): boolean {
    const { postedAt, textAt } = this.#card;
    return postedAt !== null && this.#now() - Math.max(postedAt, textAt ?? 0) > this.#freshAfterMs;
  }

  /** Close the current card as a log ("↓ continued below") and continue in a new one. */
  #seal(): void {
    const card = this.#card;
    const hasContent = Boolean(visibleText(card.text) || card.steps.length || card.note);
    if (!hasContent && card.messageId === null && !card.queued) return;
    card.closed = true;
    this.#clearTimer();
    const view = this.#view({
      text: card.text,
      steps: compactSteps(card.steps, this.#lang),
      activity: activityForCard(card.steps),
      status: `↓ ${COPY[this.#lang].continued}`,
    });
    this.#enqueue(async () => {
      if (card.failed) await this.#postPlain(visibleText(card.text), [], null);
      else await this.#upsert(card, this.#sink.message(this.#sink.clamp(view), "continued", this.#requestContext));
    });
    this.#card = emptyCard();
    this.#lastPush = 0;
  }

  #openWorthy(card: CardSlot): boolean {
    return hasLoudStep(card.steps) || card.note !== null || [...visibleText(card.text)].length >= OPEN_AFTER_CHARS;
  }

  /** Queue a working update for the current card, at most one per interval. */
  #schedule(open = false): void {
    const card = this.#card;
    if (this.#finished || card.closed || card.failed) return;
    if (!card.messageId && !card.queued && !open && !this.#openWorthy(card)) return;
    if (this.#timer) return; // the pending update renders the latest state
    const wait = Math.max(0, this.#lastPush + this.#intervalMs - this.#now());
    if (wait === 0) {
      this.#push(card);
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#push(this.#card);
    }, wait);
    this.#timer.unref?.();
  }

  #push(card: CardSlot): void {
    if (card.closed || card.failed) return;
    this.#lastPush = this.#now();
    card.queued = true;
    this.#enqueue(async () => {
      // A seal or the final render supersedes it; they render the latest state themselves.
      if (card.closed || card.failed) return;
      const view = this.#view({
        text: card.text,
        steps: compactSteps(card.steps, this.#lang),
      activity: activityForCard(card.steps),
        status: `⏳ ${card.note ?? COPY[this.#lang].working}`,
      });
      await this.#upsert(card, this.#sink.message(this.#sink.clamp(view), "working", this.#requestContext));
    });
  }

  /** Post the card, or edit it once posted. False when the platform refused. */
  async #upsert(card: CardSlot, message: unknown): Promise<boolean> {
    try {
      if (card.messageId === null) {
        const sent = await this.#render.chatThread.post(message);
        if (!sent?.id) throw new Error("the post returned no message id");
        card.messageId = sent.id;
        card.postedAt = this.#now();
        this.#lastShown = card;
      } else {
        await this.#render.adapter.editMessage(this.#render.chatThread.id, card.messageId, message);
      }
      return true;
    } catch (err) {
      console.warn(`[live-card] ${card.messageId === null ? "post" : "edit"}_failed ${describeSendError(err)}`);
      if (card.messageId === null) card.failed = true;
      return false;
    }
  }

  /**
   * The reply as core would have posted it: text, then the error, then the
   * buttons. False when the text or the error didn't make it.
   */
  async #postPlain(text: string, buttons: ReturnType<typeof takeReplyButtons>, error: string | null): Promise<boolean> {
    const post = async (message: unknown) => {
      try {
        await this.#render.chatThread.post(message);
        return true;
      } catch (err) {
        console.warn(`[live-card] fallback_post_failed ${describeSendError(err)}`);
        return false;
      }
    };
    let delivered = true;
    if (text && !(await post({ markdown: text }))) delivered = false;
    if (error && !(await post(error))) delivered = false;
    if (buttons.length > 0) await post(replyButtonsMessage(buttons));
    return delivered;
  }

  /**
   * In a group, a card @-mentions the sender once it has something for them:
   * the reply, an error, buttons, or an approval wait. A card that only shows
   * steps names no one, so the sender isn't pinged just because work started.
   * Lark notifies on a post, never on an edit, so the ping lands on the card
   * that answers: a reply after a quiet stretch is a new post (#isStale).
   */
  #view(view: ReplyCardView, waiting = false): ReplyCardView {
    const news = waiting || Boolean(visibleText(view.text) || view.error || view.buttons?.length);
    return this.#mention && news ? { ...view, mention: this.#mention } : view;
  }

  #footer(outcome: LiveCardOutcome, lang: CardLang): string | null {
    const copy = COPY[lang];
    const parts: string[] = [];
    if (outcome.kind === "stopped") parts.push(`⏹ ${copy.stopped}`);
    if (this.#stepCount > 0) parts.push(`${outcome.kind === "done" ? "✓ " : ""}${copy.steps(this.#stepCount)}`);
    if (this.#stepCount > 0 || outcome.kind !== "done") parts.push(formatCardDuration(this.#now() - this.#startedAt, lang));
    return parts.length > 0 ? parts.join(" · ") : null;
  }

  #enqueue(op: () => Promise<void>): void {
    this.#chain = this.#chain.then(op).catch((err: unknown) => {
      console.warn(`[live-card] update_failed reason=${err instanceof Error ? err.message : String(err)}`);
    });
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}

/** Who sent a message that redirected the running turn, off core's `data-user-message` chunk. */
function redirectAuthor(part: OutputPart): string | null {
  const carrier = (part as { data?: unknown }).data ?? part.payload;
  const attributes = (carrier as { attributes?: unknown } | undefined)?.attributes;
  const id = (attributes as { authorId?: unknown } | undefined)?.authorId;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

/** Test hook. */
export function __clearLiveCards(): void {
  sessions.clear();
}

type CoreRenderer = { id: string; processOutputStream: (args: never) => Promise<unknown> };

/** The bits of core's MessageList the card reads to pick its language. */
export type TurnMessages = {
  getLatestUserContent?: () => string | null;
  readonly get?: { all?: { db?: () => unknown[] } };
  getAllSystemMessages?: () => unknown[];
};

type RendererArgs = {
  part: OutputPart;
  state: Record<string, unknown>;
  requestContext?: ContextReader;
  messageList?: TurnMessages;
};

const TEXT_PARTS = new Set(["text-start", "text-delta", "text-end"]);
/** How far back the conversation is read when the latest message can't say. */
const LANG_LOOKBACK = 20;

function attempt<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** A stored message's own words: a plain string, the v2 `content.content`, or its text parts. */
function messageWords(message: unknown): string {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === "string") return content;
  if (!content || typeof content !== "object") return "";
  const { content: text, parts } = content as { content?: unknown; parts?: unknown };
  if (typeof text === "string") return text;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => (part && (part as { type?: unknown }).type === "text" ? String((part as { text?: unknown }).text ?? "") : ""))
    .join("\n");
}

/**
 * The card's language for a turn. The latest user message decides when it
 * can. Kanji alone can't (a Japanese store answering 「修正不要」 got Chinese
 * steps), so then the conversation so far decides, newest first, and then the
 * agent's own instructions — there only kana or simplified-only characters
 * count, since every system prompt also carries English context. With nothing
 * to go on, kanji still reads as Chinese.
 */
export function turnCardLang(messageList: TurnMessages | undefined): CardLang {
  const latest = attempt(() => messageList?.getLatestUserContent?.() ?? null, null);
  const direct = detectCardLang(latest);
  if (direct) return direct;
  if (!latest || !HAN.test(latest)) return "en";
  const history = attempt(() => messageList?.get?.all?.db?.() ?? [], [] as unknown[]);
  for (const message of history.slice(-LANG_LOOKBACK).reverse()) {
    const lang = detectCardLang(messageWords(message));
    if (lang) return lang;
  }
  for (const message of attempt(() => messageList?.getAllSystemMessages?.() ?? [], [] as unknown[])) {
    const words = messageWords(message);
    if (KANA.test(words)) return "ja";
    if (ZH_ONLY.test(words)) return "zh";
  }
  return "zh";
}

/**
 * Core's channel renderer, with Lark turns drawn as a live card (see the
 * header). Keeps core's id and `processDataParts`, so it is a drop-in.
 */
export class LiveCardRenderer {
  readonly id: string;
  /** data-* chunks too: a steered DM arrives as `data-user-message`. */
  readonly processDataParts = true;
  readonly #core: CoreRenderer;

  constructor(core: CoreRenderer) {
    this.#core = core;
    this.id = core.id;
  }

  async processOutputStream(args: RendererArgs): Promise<unknown> {
    const session = this.#session(args);
    const core = (a: RendererArgs) => this.#core.processOutputStream(a as never);
    if (!session) return core(args);
    const { part } = args;
    session.observe(part);
    if (part.type === "error") await core({ ...args, part: { ...part, type: "abort", payload: {} } });
    else if (!TEXT_PARTS.has(part.type ?? "")) await core(args);
    if (part.type === "error") {
      const message = liveCardErrorCopy(part.payload?.error, session.lang);
      console.error(`[live-card] run_error ${message}`);
      await session.fail(part.payload?.error, message);
    } else if (part.type === "tripwire" && session.endsOnTripwire) {
      const message = liveCardErrorCopy(part.payload?.reason ?? part.payload, session.lang);
      console.error(`[live-card] run_tripwire ${message}`);
      await session.finish({ kind: "error", message });
    } else if (part.type === "abort") {
      await session.finish({ kind: "stopped" });
    } else if (isFinalStep(part)) {
      await session.finish({ kind: "done" });
    }
    return part;
  }

  #session({ state, requestContext, messageList }: RendererArgs): LiveCardSession | null {
    if (state[STATE_KEY] !== undefined) return state[STATE_KEY] as LiveCardSession | null;
    const render = requestContext?.get?.(RENDER_CONTEXT_KEY) as RenderContext | undefined;
    const sink =
      render?.platform === "agentos" ? agentosCardSink : render?.platform === "lark" && liveCardsEnabled() ? larkCardSink : null;
    const usable =
      sink !== null && typeof render?.chatThread?.post === "function" && typeof render.adapter?.editMessage === "function";
    const session = usable
      ? new LiveCardSession({
          render: render as RenderContext & Required<Pick<RenderContext, "chatThread" | "adapter">>,
          requestContext,
          sink,
          // A run that knows its reader's language (an HQ turn) uses it; the
          // rest read the conversation.
          lang: cardLangForLocale(requestContext?.get?.("locale")) ?? turnCardLang(messageList),
        })
      : null;
    state[STATE_KEY] = session;
    return session;
  }
}

type GetOutputProcessors = (this: unknown, ...args: unknown[]) => unknown;

/** Marks the prototype, not the function, which other patches wrap too. */
const INSTALLED = Symbol.for("agent-os.liveCards.installed");

/**
 * Wrap core's channel renderer in LiveCardRenderer on every AgentChannels.
 * Patched on the prototype like installReplyButtons; idempotent; if core
 * renames the method or the renderer, replies post as plain messages.
 */
export function installLiveCards(): void {
  const proto = AgentChannels.prototype as unknown as Record<string | symbol, unknown>;
  const original = proto.getOutputProcessors as GetOutputProcessors | undefined;
  if (typeof original !== "function") {
    console.error("[live-card] AgentChannels.getOutputProcessors not found; Lark replies stay plain messages");
    return;
  }
  if (proto[INSTALLED]) return;
  proto[INSTALLED] = true;
  proto.getOutputProcessors = function (this: unknown, ...args: unknown[]) {
    const processors = original.apply(this, args);
    if (!Array.isArray(processors)) return processors;
    return processors.map((p) =>
      p && typeof p === "object" && (p as { id?: unknown }).id === CORE_RENDERER_ID && !(p instanceof LiveCardRenderer)
        ? new LiveCardRenderer(p as CoreRenderer)
        : p,
    );
  } satisfies GetOutputProcessors;
}
