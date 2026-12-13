/**
 * The opening prose of a Page, as plain text — what a card in the Pages grid
 * shows under the title so a reader can tell two similarly-named documents
 * apart without opening either.
 *
 * The tree knows titles; the words live in the `.md` files, so this turns the
 * head of one file into a sentence or two of readable text. That means undoing
 * Markdown rather than rendering it: a preview showing `## Summary` or
 * `[the spec](specs/api.md)` reads as source code, not as a document.
 *
 * Pure over a string (no I/O), so the rules are unit-testable and the caller
 * decides how many bytes of the file to hand over.
 */

/** Frontmatter fence, matched only when the file actually opens with one. */
const FRONTMATTER_OPEN = /^﻿?---\r?\n/;
const FRONTMATTER_CLOSE = /\r?\n---[ \t]*(?:\r?\n|$)/;

/** A fenced code block's delimiter — ``` or ~~~, optionally indented. */
const FENCE = /^\s{0,3}(?:```|~~~)/;

/** `---`, `***`, `___` on their own: a rule, which carries no words. */
const THEMATIC_BREAK = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;

/** A table's separator row (`|---|:--:|`) — punctuation, never prose. */
const TABLE_RULE = /^\s*\|?[\s:|-]*\|[\s:|-]*$/;

/** Leading list bullet or ordered marker, and the blockquote's `>`. */
const LEADING_MARKUP = /^\s{0,3}(?:[-*+]\s+|\d{1,9}[.)]\s+|>\s?)+/;

/** A leading ATX heading's `#`s (the text after them is kept). */
const HEADING_MARKER = /^\s{0,3}#{1,6}\s+/;

/** A Setext heading's underline (`===` / `---` under the text). The text line
 * itself is kept; only the underline is dropped. */
const SETEXT_UNDERLINE = /^\s{0,3}(?:={2,}|-{2,})\s*$/;

/**
 * Undo the inline Markdown on one line, leaving the words behind.
 *
 * Order matters: images go before links (an image is a link with a `!`), and
 * links before emphasis, so `**[a](b)**` doesn't strand a bracket.
 */
function stripInline(line: string): string {
  return (
    line
      // `![alt](src)` — a picture has no text worth previewing.
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      // `[label](target)` → `label`, including the `html:` / `table:` embeds.
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      // Reference-style links and their definitions.
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
      // `<https://…>` autolinks and any stray inline HTML tag.
      .replace(/<[^<>\s]+>/g, " ")
      // Inline code: the backticks are syntax, the code inside is content.
      .replace(/`+([^`]*)`+/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      // Single-character emphasis only when the marker sits at a word edge, so
      // `snake_case_name` and `2 * 3` survive as themselves.
      .replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, "$1")
      .replace(/(?<![\w_])_([^_\n]+)_(?![\w_])/g, "$1")
      // A backslash-escaped Markdown character is just that character.
      .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
  );
}

/** Body text with the frontmatter block removed, or `null` when the head we
 * were handed cuts off inside an unterminated frontmatter block — better no
 * preview than a preview of raw YAML. */
function bodyAfterFrontmatter(head: string): string | null {
  if (!FRONTMATTER_OPEN.test(head)) return head;
  const openMatch = FRONTMATTER_OPEN.exec(head);
  const afterOpen = head.slice(openMatch?.[0].length ?? 0);
  const close = FRONTMATTER_CLOSE.exec(afterOpen);
  if (!close) return null;
  return afterOpen.slice((close.index ?? 0) + close[0].length);
}

/** Trim a plain-text run to `maxChars`, breaking on a word when the text has
 * words to break on. Japanese and Chinese pages have no spaces to find, so
 * they cut on the character and read no worse for it. */
function clamp(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  // Only honor a word break that is actually near the end — a single early
  // space (one English word in a Japanese sentence) must not halve the preview.
  const body = lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${body.trimEnd()}…`;
}

export type PageExcerptOptions = {
  /** The page's display title. A body that opens by repeating its own title
   * (the usual shape) skips that line rather than echoing the card's heading. */
  title?: string | null;
  /** How many characters of prose to keep. */
  maxChars?: number;
};

/**
 * A page's opening prose as one line of plain text, or `""` when the file has
 * no prose to show (empty, all frontmatter, only a heading, only an embed).
 *
 * `raw` may be the whole file or just its head — the caller reads a bounded
 * slice off disk, and everything here degrades to "less text" rather than to
 * wrong text when the slice ends mid-document.
 */
export function pageExcerpt(raw: string, options: PageExcerptOptions = {}): string {
  const maxChars = options.maxChars ?? 200;
  // A partial read can end mid-character; the decoder marks that with U+FFFD.
  const head = raw.replace(/�/g, "");
  const body = bodyAfterFrontmatter(head);
  if (body == null) return "";

  const title = (options.title ?? "").trim().toLowerCase();
  const parts: string[] = [];
  let inFence = false;
  let skippedTitle = false;
  let joined = "";

  for (const rawLine of body.split(/\r?\n/)) {
    if (FENCE.test(rawLine)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const line = rawLine.trim();
    if (!line) continue;
    if (THEMATIC_BREAK.test(line) || TABLE_RULE.test(line)) continue;
    // A Setext underline only ever follows text we already took.
    if (parts.length > 0 && SETEXT_UNDERLINE.test(line)) continue;

    const heading = HEADING_MARKER.test(line);
    let text = line.replace(HEADING_MARKER, "").replace(LEADING_MARKUP, "");
    // Table cells are content; the pipes between them are not.
    if (text.startsWith("|")) text = text.replace(/\|/g, " ");
    text = stripInline(text).replace(/\s+/g, " ").trim();
    if (!text) continue;

    // The body's own H1 usually restates the title the card already shows.
    if (!skippedTitle && parts.length === 0 && heading && title && text.toLowerCase() === title) {
      skippedTitle = true;
      continue;
    }

    parts.push(text);
    joined = parts.join(" ");
    // Stop as soon as there is more text than the preview can hold; the rest of
    // a long document is never read here.
    if (joined.length >= maxChars) break;
  }

  return clamp(joined.trim(), maxChars);
}
