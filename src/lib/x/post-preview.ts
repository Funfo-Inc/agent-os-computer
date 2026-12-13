/**
 * What the approval card shows for an `x_post` call: each post with its length
 * as X counts it, whether it carries a link, and what X will bill. Pure, so the
 * card and its test share it. Mirrors `xWeightedLength` / `xTextHasLink` /
 * `estimateXPostCost` in apps/mastra-runtime/src/tools/ (a separate package);
 * the runtime is authoritative — this is only the preview a person approves.
 */

export const X_STANDARD_MAX_LENGTH = 280;
export const X_PREMIUM_MAX_LENGTH = 25_000;

const URL_RE = /https?:\/\/[^\s]+/gi;
const BARE_DOMAIN_RE =
  /(?:^|[\s(])(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|jp|ai|app|dev|me|info|biz|xyz|shop|store)(?:\/[^\s]*)?(?=$|[\s),.!?])/i;

const SINGLE_WEIGHT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
];

function inSingleRange(codePoint: number): boolean {
  return SINGLE_WEIGHT_RANGES.some(([lo, hi]) => codePoint >= lo && codePoint <= hi);
}

function weigh(value: string): number {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let length = 0;
  for (const { segment } of segmenter.segment(value)) {
    const codePoints = Array.from(segment);
    const multi = codePoints.length > 1 && codePoints.some((cp) => !inSingleRange(cp.codePointAt(0) ?? 0));
    length += multi || !inSingleRange(codePoints[0]?.codePointAt(0) ?? 0) ? 2 : 1;
  }
  return length;
}

/** Links count 23, Japanese / Chinese / Korean / emoji count 2. */
export function xWeightedLength(value: string): number {
  const text = value.normalize("NFC");
  let length = 0;
  let cursor = 0;
  for (const match of text.matchAll(URL_RE)) {
    length += weigh(text.slice(cursor, match.index)) + 23;
    cursor = (match.index ?? 0) + match[0].length;
  }
  return length + weigh(text.slice(cursor));
}

export function xTextHasLink(value: string): boolean {
  return new RegExp(URL_RE.source, "i").test(value) || BARE_DOMAIN_RE.test(value);
}

export type XPostPreview = {
  posts: Array<{ text: string; length: number; max: number; hasLink: boolean; tooLong: boolean }>;
  replyTo: string | null;
  images: string[];
  /** The workspace path of the video on the first post (the card plays it), or null. */
  video: string | null;
  estimatedCostUsd: number;
};

/** A non-empty string argument, trimmed; null otherwise. */
export function stringArg(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Read an `x_post` argument blob into what the approval card shows; null when it isn't one. */
export function xPostPreview(args: unknown): XPostPreview | null {
  if (!args || typeof args !== "object") return null;
  const raw = args as { posts?: unknown; reply_to?: unknown; images?: unknown; video?: unknown; long_post?: unknown };
  if (!Array.isArray(raw.posts) || raw.posts.some((post) => typeof post !== "string")) return null;
  const max = raw.long_post === true ? X_PREMIUM_MAX_LENGTH : X_STANDARD_MAX_LENGTH;
  const replyTo = typeof raw.reply_to === "string" && raw.reply_to.trim() ? raw.reply_to.trim() : null;
  const posts = (raw.posts as string[]).map((text) => {
    const length = xWeightedLength(text);
    return { text, length, max, hasLink: xTextHasLink(text), tooLong: length > max };
  });
  const cents = posts.reduce(
    (sum, post, index) => sum + (post.hasLink ? 20 : index === 0 && replyTo ? 1 : 1.5),
    0,
  );
  return {
    posts,
    replyTo,
    images: Array.isArray(raw.images) ? raw.images.filter((i): i is string => typeof i === "string") : [],
    video: stringArg(raw.video),
    estimatedCostUsd: Math.round(cents * 1000) / 100_000,
  };
}

/** "$0.015" / "$0.20" — the precision X's own price list uses. */
export function formatUsd(amount: number): string {
  const text = amount.toFixed(3);
  return `$${text.endsWith("0") ? amount.toFixed(2) : text}`;
}
