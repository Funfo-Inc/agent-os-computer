import type { TurnActivity } from "./turn-activity.js";
// Native Lark card JSON (schema 2.0) for channel replies.
//
// The adapter's own renderer turns chat-SDK cards into Lark JSON, but it has
// no notion of the pieces a reply card needs: full-width link buttons on their
// own rows (its single `column_set` row squeezes five buttons into "Open ···"),
// small grey step lines, a notification summary, and `update_multi` so the
// card can be patched in place while the agent works (live-card.ts). So reply
// cards are built here as Lark JSON and carried on the message as `larkCard`,
// which patchLarkCardMarkdown (channels.ts) hands to Lark untouched.
//
// Everything here is pure: it only shapes JSON.

import type { ReplyButton } from "./reply-buttons.js";

/**
 * Lark rejects card content over 30 KB. The budget leaves room for the
 * request envelope; a reply that doesn't fit is posted as text instead.
 */
export const LARK_CARD_MAX_BYTES = 28_000;

/** How much of a reply the notification preview shows. */
const SUMMARY_CHARS = 80;

/**
 * What a reply card shows, independent of any platform's card format: Lark
 * builds its card JSON from it here, and Agent OS groups store it as the
 * message's card (agentos-card.ts). LiveCardSession (live-card.ts) produces it.
 */
export type ReplyCardView = {
  /** The reply's markdown, as the model wrote it. */
  text: string;
  /**
   * Who the card names on its first line: in a group, the person whose
   * message started the turn (live-card.ts) — a Lark open_id on Lark, an
   * Agent OS user id in an Agent OS group. Not part of `text`, so the
   * notification preview and the text fallback stay clean.
   */
  mention?: string | null;
  /** A run error, shown under the text. */
  error?: string | null;
  /** Small grey lines: the tool steps while the agent works. */
  steps?: string[];
  /** Agent OS stores details; messaging platform renderers ignore them. */
  activity?: TurnActivity[];
  buttons?: ReplyButton[];
  /** One small grey line at the bottom: "Working on it…", "✓ 4 steps · 38s". */
  status?: string | null;
};

export type LarkCardView = ReplyCardView;

/** The postable for both the adapter and the chat SDK; see patchLarkCardMarkdown. */
export type LarkCardMessage = {
  card: Record<string, unknown>;
  fallbackText: string;
  larkCard: Record<string, unknown>;
};

/** A message that carries native Lark card JSON (and nothing interactive). */
export function larkCardMessage(larkCard: Record<string, unknown>, fallbackText: string): LarkCardMessage {
  return {
    // What a chat-SDK renderer would draw if the native card were ever
    // ignored: the same words, no controls.
    card: { type: "card", children: [{ type: "text", content: fallbackText }] },
    fallbackText,
    larkCard,
  };
}

/** Lark's grey "notation" text. Model-free strings only: `<` would open a tag. */
function greyLines(lines: string[]): Record<string, unknown> {
  return {
    tag: "markdown",
    text_size: "notation",
    content: lines.map((line) => `<font color='grey'>${escapeTags(line)}</font>`).join("\n"),
  };
}

/** Keep text we place inside our own tags from closing them or opening new ones. */
function escapeTags(text: string): string {
  return text.replace(/</g, "＜").replace(/>/g, "＞");
}

/**
 * A card's markdown colors words with `<font color='red'>…</font>`, and agents
 * are told they may use it on Lark (agent-request-context.ts). Anywhere that
 * isn't a card — a plain post, the notification preview — the tag would show
 * as literal text, so it is dropped there and the words kept.
 */
export function stripFontTags(text: string): string {
  return text.replace(/<\/?font\b[^>]*>/gi, "");
}

/** The tag a still-streaming reply has only begun: `<`, `</fo`, `<font color='re`. */
const PARTIAL_FONT_TAG = /<\/?(?:f(?:o(?:n(?:t(?:\s[^<>]*)?)?)?)?)?$/i;

/**
 * A reply caught mid-stream can end inside a tag, or inside an open `<font>`:
 * Lark would show the half tag as text for a frame, or color everything after
 * it. Drop the unfinished tag and close what is still open.
 */
function closeFontTags(text: string): string {
  const r = text.replace(PARTIAL_FONT_TAG, "").trimEnd();
  const open = r.match(/<font\b[^>]*>/gi)?.length ?? 0;
  const closed = r.match(/<\/font\s*>/gi)?.length ?? 0;
  return open > closed ? r + "</font>".repeat(open - closed) : r;
}

/**
 * One full-width button per row, the first one filled. `open_url` only:
 * a click opens the link and never calls back into the agent.
 */
export function larkButtonElements(buttons: ReplyButton[]): Record<string, unknown>[] {
  return buttons.map((b, i) => ({
    tag: "button",
    text: { tag: "plain_text", content: b.label },
    type: i === 0 ? "primary_filled" : "default",
    width: "fill",
    behaviors: [{ type: "open_url", default_url: b.url, pc_url: b.url, ios_url: b.url, android_url: b.url }],
  }));
}

function summaryOf(view: LarkCardView): string {
  const source = plainPreview(view.text) || view.error || view.status || "…";
  const chars = [...source];
  return chars.length > SUMMARY_CHARS ? `${chars.slice(0, SUMMARY_CHARS - 1).join("")}…` : source;
}

/** First line-ish of the reply, without markdown noise, for the notification preview. */
function plainPreview(markdown: string): string {
  return stripFontTags(markdown.replace(PARTIAL_FONT_TAG, ""))
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~`#>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const OPEN_ID = /^ou_[0-9A-Za-z]+$/;

/** A card markdown @-mention of a Lark open_id, or "" for anything that isn't one (it would open a tag). */
export function larkMentionTag(openId: string | null | undefined): string {
  return openId && OPEN_ID.test(openId) ? `<at id=${openId}></at>` : "";
}

/** The whole card. Layout: mention + text, error, steps, buttons, status. */
export function buildLarkCard(view: LarkCardView): Record<string, unknown> {
  const elements: Record<string, unknown>[] = [];
  const text = [larkMentionTag(view.mention), larkCardMarkdown(view.text)].filter(Boolean).join("\n");
  if (text) elements.push({ tag: "markdown", content: text });
  if (view.error) elements.push({ tag: "markdown", content: escapeTags(view.error) });
  if (view.steps?.length) elements.push(greyLines(view.steps));
  if (view.buttons?.length) elements.push(...larkButtonElements(view.buttons));
  if (view.status) elements.push(greyLines([view.status]));
  if (elements.length === 0) elements.push(greyLines(["…"]));
  return {
    schema: "2.0",
    config: { update_multi: true, width_mode: "fill", summary: { content: summaryOf(view) } },
    body: { elements },
  };
}

/** The card plus its text-only fallback, ready to post or edit. */
export function larkViewMessage(view: LarkCardView): LarkCardMessage {
  const fallback = [
    stripFontTags(view.text).trim(),
    view.error ?? "",
    ...(view.buttons ?? []).map((b) => `${b.label}: ${b.url}`),
  ]
    .filter(Boolean)
    .join("\n\n");
  return larkCardMessage(buildLarkCard(view), fallback || summaryOf(view));
}

/** A card holding only link buttons (and an optional line above them). */
export function larkButtonsCard(buttons: ReplyButton[], note?: string | null): Record<string, unknown> {
  return buildLarkCard({ text: note ?? "", buttons });
}

export function larkCardBytes(card: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(card), "utf8");
}

export function fitsLarkCard(card: Record<string, unknown>): boolean {
  return larkCardBytes(card) <= LARK_CARD_MAX_BYTES;
}

/**
 * Cut `text` so the card built from `view` with it fits, ending in "…".
 * Used while a long reply is still streaming; the finished reply goes out as
 * text instead of being cut.
 */
export function clampViewText(view: LarkCardView): LarkCardView {
  if (fitsLarkCard(buildLarkCard(view))) return view;
  const chars = [...view.text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = { ...view, text: `${chars.slice(0, mid).join("")}\n\n…` };
    if (fitsLarkCard(buildLarkCard(candidate))) lo = mid;
    else hi = mid - 1;
  }
  return { ...view, text: lo > 0 ? `${chars.slice(0, lo).join("")}\n\n…` : "…" };
}

/**
 * Model markdown → what a Lark card's markdown element renders well. Ported
 * from the Lark channel SDK's `optimizeMarkdownStyle` (cardVersion 2, which
 * it keeps for card rendering but doesn't export): headings demoted so H1
 * isn't huge, breathing room around tables and code blocks, runs of blank
 * lines collapsed. Plus two card-specific fixes: a card image needs an
 * uploaded image key, so `![alt](url)` becomes a plain link instead of a
 * broken image; and a `<font>` color tag cut off mid-stream is dropped or
 * closed (closeFontTags).
 */
export function larkCardMarkdown(text: string): string {
  const trimmed = text.replace(/[​-‍﻿]/g, "").trim();
  if (!trimmed) return "";
  try {
    return closeFontTags(optimizeForCard(trimmed));
  } catch {
    return trimmed;
  }
}

function optimizeForCard(text: string): string {
  const MARK = "___CB_";
  const codeBlocks: string[] = [];
  let r = text.replace(/(^|\n)(`{3,})([^\n]*)\n[\s\S]*?\n\2(?=\n|$)/g, (m: string, prefix = "") => {
    const block = m.slice(String(prefix).length);
    return `${prefix}${MARK}${codeBlocks.push(block) - 1}___`;
  });
  r = r.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_m: string, alt: string, url: string) => `[${alt.trim() || url}](${url})`);
  if (/^#{1,3} /m.test(r)) {
    r = r.replace(/^#{2,6} (.+)$/gm, "##### $1");
    r = r.replace(/^# (.+)$/gm, "#### $1");
  }
  r = r.replace(/^(#{4,5} .+)\n{1,2}(#{4,5} )/gm, "$1\n<br>\n$2");
  r = r.replace(/^([^|\n].*)\n(\|.+\|)/gm, "$1\n\n$2");
  r = r.replace(/\n\n((?:\|.+\|[^\S\n]*\n?)+)/g, "\n\n<br>\n\n$1");
  r = r.replace(/((?:^\|.+\|[^\S\n]*\n?)+)/gm, (m: string, _table: string, offset: number) => {
    const after = r.slice(offset + m.length).replace(/^\n+/, "");
    if (!after || /^(---|#{4,5} |\*\*)/.test(after)) return m;
    return `${m}\n<br>\n`;
  });
  r = r.replace(/^((?!#{4,5} )(?!\*\*).+)\n\n(<br>)\n\n(\|)/gm, "$1\n$2\n$3");
  r = r.replace(/^(\*\*.+)\n\n(<br>)\n\n(\|)/gm, "$1\n$2\n\n$3");
  r = r.replace(/(\|[^\n]*\n)\n(<br>\n)((?!#{4,5} )(?!\*\*))/gm, "$1$2$3");
  codeBlocks.forEach((block, i) => {
    // A function, not a string: code often contains `$1` / `$&`.
    r = r.replace(`${MARK}${i}___`, () => `\n<br>\n${block}\n<br>\n`);
  });
  return r.replace(/\n{3,}/g, "\n\n").trim();
}
