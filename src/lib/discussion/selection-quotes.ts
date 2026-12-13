/** A user-selected excerpt attached to a discussion draft, never sent on add.
 * New quotes cite pages; `slide` survives in quotes sent before Markdown slide
 * Pages were retired, so those still render and parse as slides. */
export type SelectionPosition =
  | { kind: "slide" | "page"; start: number; end?: number }
  | { kind: "section"; heading: string };

export type SelectionQuote = { id: string; text: string; title: string; path: string; position?: SelectionPosition };
export type SelectionAgent = { slug: string; name: string };

export type SelectionQuoteSeed = {
  /** Recipient is a draft choice, not part of the quoted page content. */
  seedSelection?: (SelectionQuote & { recipient?: SelectionAgent }) | null;
  onSelectionConsumed?: (id: string) => void;
};

function literalMarkdown(text: string): string {
  // Quotes are source material, not recipient/file tokens or broadcast requests.
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/@/g, "&#64;")
    .replace(/([\\`*_{}\[\]()#+!|])/g, "\\$1");
}

export function formatSelectionQuote(quote: SelectionQuote): string {
  const source = `**${literalMarkdown(quote.title)}** · ${literalMarkdown(quote.path)}`;
  const position = quote.position;
  const location = !position ? [] : [position.kind === "section"
    ? `Location: Section: ${literalMarkdown(position.heading.replace(/[\r\n]+/g, " "))}`
    : `Location: ${position.kind === "slide" ? "Slide" : "Page"} ${position.start}${position.end && position.end > position.start ? `–${position.end}` : ""}`];
  return [source, ...location, "", ...literalMarkdown(quote.text).split(/\r?\n/)].map(line => `> ${line}`).join("\n");
}

export type SelectionQuoteSegment =
  | { kind: "text"; text: string }
  | { kind: "quote"; quote: Omit<SelectionQuote, "id"> };

/** Undo only our literal encoding, once. The result is text, never Markdown or HTML. */
function readLiteralMarkdown(text: string): string {
  return text.replace(/\\([\\`*_{}\[\]()#+!|])/g, "$1")
    .replace(/&(amp|lt|gt|#64);/g, (_, entity: string) => ({ amp: "&", lt: "<", gt: ">", "#64": "@" })[entity]!);
}

function readPosition(text: string | undefined): SelectionPosition | undefined {
  if (!text) return;
  if (text.startsWith("Section: ")) return { kind: "section", heading: readLiteralMarkdown(text.slice(9)) };
  const match = /^(Slide|Page) ([1-9]\d*)(?:–([1-9]\d*))?$/.exec(text);
  if (!match) return;
  const start = Number(match[2]);
  const end = match[3] ? Number(match[3]) : undefined;
  if (!Number.isSafeInteger(start) || (end !== undefined && (!Number.isSafeInteger(end) || end < start))) return;
  return { kind: match[1] === "Slide" ? "slide" : "page", start, ...(end && end > start ? { end } : {}) };
}

/** Read the existing stored citation format, including a dock's leading recipient.
 * Ordinary user text/Markdown stays literal, and quoted mention/file tokens never
 * pass through their interactive renderers. No storage migration is needed. */
export function splitSelectionQuotes(body: string): SelectionQuoteSegment[] {
  const pattern = /^((?:<@(?:u|a|e):[^>\r\n]+>[ \t]+)*)> \*\*((?:\\.|[^\\*\r\n])+)\*\* · ([^\r\n]+)\r?\n(?:> Location: ([^\r\n]+)\r?\n)?> ?\r?\n((?:> [^\r\n]*(?:\r?\n|$))+)/gm;
  const segments: SelectionQuoteSegment[] = [];
  let cursor = 0;
  for (const match of body.matchAll(pattern)) {
    const position = readPosition(match[4]);
    // An unrecognized location remains literal instead of silently losing text.
    if (match[4] && !position) continue;
    const start = match.index! + match[1].length;
    if (start > cursor) segments.push({ kind: "text", text: body.slice(cursor, start) });
    segments.push({ kind: "quote", quote: {
      title: readLiteralMarkdown(match[2]),
      path: readLiteralMarkdown(match[3]),
      text: readLiteralMarkdown(match[5].replace(/\r?\n$/, "").split(/\r?\n/).map(line => line.slice(2)).join("\n")),
      ...(position ? { position } : {}),
    } });
    cursor = match.index! + match[0].length;
  }
  if (cursor < body.length) segments.push({ kind: "text", text: body.slice(cursor) });
  return segments;
}
