/**
 * Which of the product's languages (en / ja / zh-CN) the person behind a
 * model call wrote in, read from the text of the call's prompt.
 *
 * A run knows its reader's language only when the control plane sends it
 * (an HQ turn and a web chat send do; lane-fallback-model.ts takes that
 * first). A Lark, LINE or Slack message arrives with none. What every surface
 * does carry is the person's own words, in the latest user message of the
 * prompt. So a notice the runtime writes into a reply itself reads those
 * words and answers in their language, the way the agent's reply will.
 *
 * Only the person's words are read, not what was put around them, which may
 * be English or name people in kanji:
 *   - Core wraps a channel or HQ message in a `<user messageId=… authorName=…
 *     authorId=… authorMention=…>…</user>` element with its contents XML-
 *     escaped. The element is unwrapped and unescaped, so the ids in its
 *     attributes don't count as English. Core's other signal elements
 *     (`<system-reminder>`, `<state>`, `<notification>`) and its synthetic
 *     user text are dropped, as is the runtime's own clock line.
 *   - The runtime's notes (`[file received and saved to …]`, `[image attached
 *     — …]`, with or without a Drive link) are dropped wherever they sit on a
 *     line, then complete code blocks and links (which end at the first
 *     non-ASCII character, since Japanese and Chinese run text on without a
 *     space). Paths, file names and identifiers don't count either.
 *   - Every surface puts its own blocks BEFORE those words with a blank line
 *     between (the Lark group-context block, the conversation an HQ turn
 *     catches up on), so the LAST paragraph left that has letters is read.
 *
 * Chinese and Japanese both use Han characters; only Japanese uses kana. So:
 * no CJK, or too little to outweigh the Latin text around it, is English;
 * any kana is Japanese. Han alone is Chinese when it uses a character Japanese
 * doesn't have (anything outside JIS X 0208, which covers every simplified
 * form like 确, 认, 报) or a Chinese-only particle; otherwise it is Japanese
 * kanji (了解, 至急確認), unless an earlier message of the person's settles
 * it. A CJK character counts as two Latin letters, since it carries more.
 */

export type PromptLocale = "en" | "ja" | "zh-CN";

/** `value` as one of the product's languages, or null ("ja-JP" → "ja", "zh" → "zh-CN"). */
export function normalizePromptLocale(value: unknown): PromptLocale | null {
  if (typeof value !== "string") return null;
  const tag = value.trim().toLowerCase();
  if (tag === "ja" || tag.startsWith("ja-")) return "ja";
  if (tag === "zh" || tag.startsWith("zh-")) return "zh-CN";
  if (tag === "en" || tag.startsWith("en-")) return "en";
  return null;
}

/** How much of the end of the paragraph is read. */
const TAIL_CHARS = 500;
/** One CJK character weighs this many Latin letters. */
const CJK_WEIGHT = 2;
/** The weighted CJK share at which text reads as CJK, not English. */
const CJK_SHARE = 0.3;
/** How many user messages back an all-kanji message looks for a clearer one. */
const LOOKBACK_MESSAGES = 20;

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HAN = /\p{Script=Han}/gu;
const LATIN = /\p{Script=Latin}/gu;
const LETTER = /[\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
/** Core's synthetic user text, and the runtime's clock line (agent-request-context.ts). */
const SYNTHETIC = /^(<system-reminder|<current-objective|Agent computer clock:)/;
/** Core's signal elements that carry no words of the person's. */
const SIGNAL_ELEMENT = /<(system-reminder|state|notification|current-objective)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g;
/** Core's wrapper around a channel or HQ message: the contents are the person's words. */
const USER_ELEMENT = /<user\b[^>]*?(?:\/>|>([\s\S]*?)<\/user>)/g;
/** A note the runtime wrote, `[ … ]` on one line. */
const NOTE = /\[[^[\]\n]*\]/g;
const CODE_BLOCK = /```[\s\S]*?```/g;
/** A URL: ASCII only, so CJK written straight after it stays. */
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/[\x21-\x7E]+/gi;
/** Paths, file names and identifiers: ASCII runs with a slash, backslash, underscore or a file extension. */
const IDENTIFIER = /[\x21-\x7E]*[/\\_][\x21-\x7E]*|\b[\w-]+\.[A-Za-z0-9]{1,5}\b/g;
/** Chinese particles and words Japanese never writes, though JIS X 0208 has them. */
const CHINESE_ONLY = /[吗呢吧啊嘛呀啦哦嗯咱您收]|的$/u;

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

let jisHan: Set<string> | null | undefined;

/** Every Han character in JIS X 0208 (Japanese's standard set), or null without Shift_JIS support. */
function jisX0208Han(): Set<string> | null {
  if (jisHan !== undefined) return jisHan;
  try {
    const decoder = new TextDecoder("shift_jis", { fatal: true });
    const set = new Set<string>();
    const pair = new Uint8Array(2);
    for (let lead = 0x81; lead <= 0xea; lead += 1) {
      if (lead > 0x9f && lead < 0xe0) continue;
      for (let trail = 0x40; trail <= 0xfc; trail += 1) {
        if (trail === 0x7f) continue;
        pair[0] = lead;
        pair[1] = trail;
        try {
          const char = decoder.decode(pair);
          if (/\p{Script=Han}/u.test(char)) set.add(char);
        } catch {
          // Unassigned in Shift_JIS.
        }
      }
    }
    jisHan = set;
  } catch {
    jisHan = null;
  }
  return jisHan;
}

/** True when Han-only `text` is Chinese rather than Japanese kanji. */
function isChineseHan(text: string): boolean {
  if (CHINESE_ONLY.test(text.trim())) return true;
  const jis = jisX0208Han();
  if (!jis) return false;
  return (text.match(HAN) ?? []).some((char) => !jis.has(char));
}

/** A language, or "han" for kanji alone that could be either Japanese or Chinese. */
type Reading = PromptLocale | "han";

function readText(text: string): Reading {
  const tail = text.replace(IDENTIFIER, " ").slice(-TAIL_CHARS);
  const kana = count(tail, KANA);
  const cjk = (kana + count(tail, HAN)) * CJK_WEIGHT;
  if (cjk === 0 || cjk < (cjk + count(tail, LATIN)) * CJK_SHARE) return "en";
  if (kana > 0) return "ja";
  return isChineseHan(tail) ? "zh-CN" : "han";
}

/** The language of `text` as a whole, judged by its tail. Kanji alone reads as Japanese. */
export function textLocale(text: string): PromptLocale {
  const reading = readText(text);
  return reading === "han" ? "ja" : reading;
}

function unescapeXml(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
}

/** The person's words in one text: core's elements unwrapped or dropped. */
function ownWords(text: string): string {
  if (SYNTHETIC.test(text.trimStart())) return "";
  const words = text
    .replace(SIGNAL_ELEMENT, "")
    .replace(USER_ELEMENT, (_element, contents: string | undefined) => unescapeXml(contents ?? ""));
  return SYNTHETIC.test(words.trimStart()) ? "" : words;
}

/** `text` without the runtime's notes, inner brackets first (a file named `report[1].pdf`). */
function withoutNotes(text: string): string {
  let current = text;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = current.replace(NOTE, "");
    if (next === current) break;
    current = next;
  }
  return current;
}

/** The last paragraph of `text` the person wrote, or "" when none is left. */
function lastOwnParagraph(text: string): string {
  const paragraphs = withoutNotes(text.replace(CODE_BLOCK, "")).replace(LINK, "").split(/\n\s*\n/);
  return paragraphs.reverse().find((paragraph) => LETTER.test(paragraph)) ?? "";
}

/** The person's own text in one user message's content (string or AI-SDK parts). */
function userText(content: unknown): string {
  if (typeof content === "string") return ownWords(content);
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) => {
      const { type, text } = (part ?? {}) as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string" ? ownWords(text) : "";
    })
    .filter((text) => text.trim())
    .join("\n\n");
}

/**
 * The language of the latest user message in an AI-SDK prompt (the
 * `prompt` a model's `doStream` / `doGenerate` receives). A message of kanji
 * alone is settled by the person's earlier messages when one of them is
 * clearly Japanese or Chinese, and is Japanese otherwise. English when there
 * is no user text to go by.
 */
export function promptLocale(prompt: unknown): PromptLocale {
  if (!Array.isArray(prompt)) return "en";
  let kanjiOnly = false;
  let read = 0;
  for (let index = prompt.length - 1; index >= 0 && read < LOOKBACK_MESSAGES; index -= 1) {
    const message = prompt[index] as { role?: unknown; content?: unknown } | null;
    if (message?.role !== "user") continue;
    const own = lastOwnParagraph(userText(message.content));
    if (!own) continue;
    read += 1;
    const reading = readText(own);
    if (reading === "han") kanjiOnly = true;
    else if (!kanjiOnly || reading !== "en") return reading;
  }
  return kanjiOnly ? "ja" : "en";
}
