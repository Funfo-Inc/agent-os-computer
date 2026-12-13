/**
 * The text work behind `project_read`, `project_edit` and `project_note`: a
 * Page's outline, reading it in parts, and changing part of it without the
 * caller resending the rest. Pure, and over the Markdown body only — the store
 * keeps the frontmatter block's bytes as they were.
 *
 * A refusal here is the agent's to act on, so each message says what to do next.
 */

export type PageHeading = { level: number; heading: string; line: number };

export type BodySlice = {
  text: string;
  /** 1-based, inclusive. Both are 0 for an empty body. */
  fromLine: number;
  toLine: number;
  totalLines: number;
  /** Lines remain past `toLine`, inside what was asked for. */
  more: boolean;
};

export class PageEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PageEditError";
  }
}

const FENCE_RE = /^\s*(```|~~~)/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/** Longest note `project_note` takes. A note is one fact; more is an edit. */
export const MAX_NOTE_CHARS = 1000;

/** Headings in document order. A `#` inside a code fence is not a heading. */
export function pageOutline(body: string): PageHeading[] {
  const outline: PageHeading[] = [];
  let inFence = false;
  body.split("\n").forEach((raw, index) => {
    const line = raw.replace(/\r$/, "");
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = HEADING_RE.exec(line);
    if (match?.[1] && match[2]) {
      outline.push({ level: match[1].length, heading: match[2], line: index + 1 });
    }
  });
  return outline;
}

/** Whole lines from `fromLine` until the budget runs out. One line longer than
 * the whole budget is cut rather than returned empty, so a read always moves on. */
export function sliceBody(
  body: string,
  opts: { fromLine?: number; endLine?: number; maxChars: number },
): BodySlice {
  const lines = body.split("\n");
  // A trailing newline is not a last, empty line of the Page.
  if (lines.at(-1) === "") lines.pop();
  const totalLines = lines.length;
  const limit = Math.min(opts.endLine ?? totalLines, totalLines);
  const fromLine = Math.max(1, Math.floor(opts.fromLine ?? 1));
  if (totalLines === 0 || fromLine > limit) {
    return { text: "", fromLine: 0, toLine: 0, totalLines, more: false };
  }
  const picked: string[] = [];
  let used = 0;
  let toLine = fromLine - 1;
  for (let number = fromLine; number <= limit; number += 1) {
    const line = lines[number - 1] ?? "";
    const cost = line.length + 1;
    if (picked.length > 0 && used + cost > opts.maxChars) break;
    picked.push(line.length > opts.maxChars ? line.slice(0, opts.maxChars) : line);
    used += cost;
    toLine = number;
  }
  return { text: picked.join("\n"), fromLine, toLine, totalLines, more: toLine < limit };
}

function normalizeHeading(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/\s*#*\s*$/, "")
    .trim()
    .toLowerCase();
}

/** A section runs from its heading to the next heading of the same or a higher
 * level, so its subsections belong to it. `endLine` is exclusive and 1-based. */
function sectionEnd(outline: PageHeading[], heading: PageHeading, totalLines: number): number {
  const next = outline.find((h) => h.line > heading.line && h.level <= heading.level);
  return next ? next.line : totalLines + 1;
}

function matchingHeadings(outline: PageHeading[], section: string): PageHeading[] {
  const wanted = normalizeHeading(section);
  return outline.filter((h) => normalizeHeading(h.heading) === wanted);
}

/** The lines of one section (heading first), for reading it. */
export function findSection(body: string, section: string): { line: number; endLine: number } {
  const outline = pageOutline(body);
  const matches = matchingHeadings(outline, section);
  if (matches.length === 0) {
    const known = outline.map((h) => h.heading).slice(0, 30).join(" | ");
    throw new PageEditError(
      known
        ? `No heading "${section}" on this Page. Its headings are: ${known}`
        : `No heading "${section}": this Page has no headings. Read it by line instead.`,
    );
  }
  if (matches.length > 1) {
    const lines = matches.map((h) => h.line).join(", ");
    throw new PageEditError(
      `"${section}" matches ${matches.length} headings (lines ${lines}). Read by \`from_line\`, and change it with \`old_text\` instead.`,
    );
  }
  const heading = matches[0]!;
  return { line: heading.line, endLine: sectionEnd(outline, heading, body.split("\n").length) };
}

/** Replace what is under a heading, keeping the heading line itself. */
export function replaceSection(body: string, section: string, text: string): string {
  const { line, endLine } = findSection(body, section);
  const lines = body.split("\n");
  const before = lines.slice(0, line);
  const after = lines.slice(endLine - 1);
  const content = text.trim();
  return [
    ...before,
    "",
    ...(content ? [content, ""] : []),
    ...after,
  ].join("\n");
}

/** Replace one exact passage. More than one match is refused rather than
 * guessed at: the wrong one changes the wrong part of someone else's Page. */
export function replaceText(body: string, oldText: string, newText: string): string {
  if (!oldText) throw new PageEditError("`old_text` is empty.");
  const first = body.indexOf(oldText);
  if (first === -1) {
    throw new PageEditError(
      "`old_text` is not on this Page. Copy it exactly as `project_read` returned it, including line breaks.",
    );
  }
  if (body.indexOf(oldText, first + 1) !== -1) {
    throw new PageEditError(
      "`old_text` appears more than once on this Page. Include enough of the surrounding text to match only one place.",
    );
  }
  return `${body.slice(0, first)}${newText}${body.slice(first + oldText.length)}`;
}

/** One line for the note, or a refusal. Line breaks collapse: a note is a list
 * item, and a second paragraph would fall out of it. */
export function normalizeNote(text: string): string {
  const note = text.replace(/\s+/g, " ").trim();
  if (!note) throw new PageEditError("The note is empty.");
  if (note.length > MAX_NOTE_CHARS) {
    throw new PageEditError(
      `A note is one short fact (at most ${MAX_NOTE_CHARS} characters). For anything longer, change the Page with \`project_edit\`.`,
    );
  }
  return note;
}

/**
 * Add one list item to the Page's notes section, creating the section at the
 * end when there is none. With two sections of that name the last one takes it:
 * the one nearest the end of the Page is the one a reader expects to grow.
 */
export function appendNote(body: string, line: string, heading = "Notes"): string {
  const outline = pageOutline(body);
  const target = matchingHeadings(outline, heading).at(-1);
  const trimmedBody = body.replace(/\s+$/, "");
  const item = `- ${line}`;
  if (!target) {
    const title = heading.trim() || "Notes";
    return `${trimmedBody ? `${trimmedBody}\n\n` : ""}## ${title}\n\n${item}\n`;
  }
  const lines = body.split("\n");
  // Last non-blank line of the section, so the item joins the list above it
  // rather than opening a new one after the gap before the next heading.
  let last = sectionEnd(outline, target, lines.length) - 2;
  while (last > target.line - 1 && !(lines[last] ?? "").trim()) last -= 1;
  const isEmptySection = last === target.line - 1;
  lines.splice(last + 1, 0, ...(isEmptySection ? ["", item] : [item]));
  return lines.join("\n");
}
