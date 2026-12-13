/**
 * One-line previews for the inbox.
 *
 * A notification preview is the raw message body someone (usually an agent)
 * wrote, so it arrives as Markdown — `[Project Overview](projects/<uuid>/pages/
 * project-overview.md)`, backticked bundle paths, list markers, newlines. A
 * single truncated line has no room for that syntax, and the raw target is
 * ~70 characters of uuid that push the words carrying meaning off the end.
 *
 * So a body is split into segments: prose, and the links inside it rendered as
 * their label. A link that points into a Project bundle carries the project id
 * in its own path, so it resolves to a real destination without the caller
 * having to say which project the notification came from.
 *
 * Pure string work — no React, no DOM, no routing — so the rules are testable
 * on their own and the caller decides what a link turns into.
 */

export type PreviewSegment =
  | { type: "text"; value: string }
  | { type: "link"; label: string; url: string }
  /** A path inside a Project bundle: `projects/<projectId>/<path>`. */
  | { type: "project"; label: string; projectId: string; path: string };

/** A path-ish token worth shortening to its last segment. */
const PATHISH = /^[\w.@-]+(?:\/[\w.@-]+)+$/;

/** `projects/<uuid>/pages/a.md` → `a.md`; anything else is left alone. */
function shortenPath(value: string): string {
  if (!PATHISH.test(value)) return value;
  return value.split("/").filter(Boolean).pop() || value;
}

/** Split `projects/<id>/<rest>` into its parts, or null if it isn't one. */
function asProjectPath(target: string): { projectId: string; path: string } | null {
  const parts = target.split("/").filter(Boolean);
  if (parts.length < 3 || parts[0] !== "projects") return null;
  return { projectId: parts[1]!, path: parts.slice(2).join("/") };
}

/** Structural Markdown that means nothing on one line. Deliberately leaves
 * link, code and path syntax alone — those become segments below. */
function normalize(body: string): string {
  let out = body;
  out = out.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  out = out.replace(/^\s*>\s?/gm, "");
  out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
  out = out.replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, "$1$2");
  // Everything lands on one line...
  out = out.replace(/\s+/g, " ").trim();
  // ...and only then are list markers stripped. Previews reach us with their
  // newlines already collapsed, so a bullet shows up mid-line as " - " rather
  // than at the start of one. A hyphen used as prose punctuation is collateral,
  // which costs a preview nothing; a row of stray dashes costs it real words.
  return out.replace(/(^|\s)[-*+]\s+/g, "$1").trim();
}

/** Markdown link / inline code / bare url-or-path, in one pass so order holds. */
const TOKEN =
  /!?\[([^\]]*)\]\(([^)\s]+)\)|`([^`]+)`|((?:https?:\/\/|projects\/)[^\s)]+)/g;

/**
 * A link, code span or bare url that a clipped preview cut through — the
 * shape every notification preview stored before `clipPreview` existed could
 * end in (`… [Lark guide](https://app/projects/6b7a...`). Left alone, the
 * unterminated link never matches TOKEN, so its label and bracket show raw and
 * the half-url becomes a broken link. The label is what survives; a cut url is
 * worth nothing, so it collapses to the ellipsis.
 */
function mendClippedTail(text: string): string {
  const ellipsis = (tail: string) => (/(?:\.\.\.|…)$/.test(tail) ? "…" : "");
  const link = /!?\[([^\]]*)\]\([^)\s]*$/.exec(text);
  if (link) return `${text.slice(0, link.index)}${link[1]}${ellipsis(link[0])}`;
  const label = /!?\[([^\]]*)$/.exec(text);
  if (label) return `${text.slice(0, label.index)}${label[1]}`;
  // An unclosed code span loses its backtick, then is judged like prose: a
  // cut path inside it is a cut url.
  let out = text;
  if ((out.match(/`/g)?.length ?? 0) % 2 === 1) {
    const at = out.lastIndexOf("`");
    out = out.slice(0, at) + out.slice(at + 1);
  }
  const url = /(?:https?:\/\/|projects\/)[^\s)\]]*(?:\.\.\.|…)$/.exec(out);
  if (url) return `${out.slice(0, url.index).trimEnd()}…`;
  return out;
}

/**
 * Markdown body → the segments a one-line preview should show.
 *
 * - `[label](target)` keeps the label; the target becomes the link
 * - `![alt](src)` keeps the alt text, unlinked (an image is not a destination)
 * - `` `code` `` is unwrapped, and a bundle path inside it links to its page
 * - a bare `https://…` or `projects/…` links, labelled by its filename
 * - anything else is prose
 */
export function previewSegments(body: string): PreviewSegment[] {
  const out: PreviewSegment[] = [];
  const push = (segment: PreviewSegment) => {
    const last = out[out.length - 1];
    if (segment.type === "text" && last?.type === "text") {
      last.value += segment.value;
      return;
    }
    if (segment.type === "text" && !segment.value) return;
    out.push(segment);
  };

  const linkFor = (label: string, target: string): PreviewSegment => {
    const project = asProjectPath(target);
    if (project) {
      return { type: "project", label, projectId: project.projectId, path: project.path };
    }
    if (/^https?:\/\//.test(target)) return { type: "link", label, url: target };
    // A path we can't resolve is still worth reading — just not clicking.
    return { type: "text", value: label };
  };

  const text = mendClippedTail(normalize(body));
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index ?? 0;
    if (start > cursor) push({ type: "text", value: text.slice(cursor, start) });
    cursor = start + match[0].length;

    const [raw, linkLabel, linkTarget, code, bare] = match;
    if (linkTarget !== undefined) {
      // An image carries no destination worth following.
      if (raw.startsWith("!")) push({ type: "text", value: linkLabel ?? "" });
      else push(linkFor(linkLabel || shortenPath(linkTarget), linkTarget));
      continue;
    }
    if (code !== undefined) {
      const trimmed = code.trim();
      const project = asProjectPath(trimmed);
      push(
        project
          ? { type: "project", label: shortenPath(trimmed), projectId: project.projectId, path: project.path }
          : { type: "text", value: shortenPath(trimmed) },
      );
      continue;
    }
    if (bare !== undefined) {
      // Keep trailing punctuation as prose, not part of the target.
      const tail = /[.,;:!?)\]]+$/.exec(bare)?.[0] ?? "";
      const target = tail ? bare.slice(0, -tail.length) : bare;
      push(linkFor(shortenPath(target), target));
      if (tail) push({ type: "text", value: tail });
    }
  }
  if (cursor < text.length) push({ type: "text", value: text.slice(cursor) });
  return out;
}

/** The same flattening as plain text, for surfaces that can't render links. */
export function previewText(body: string): string {
  return previewSegments(body)
    .map((segment) => (segment.type === "text" ? segment.value : segment.label))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The same flattening line by line, for surfaces that show a message as
 * written — an email. A list keeps its items (as `•`, or their own numbers), a
 * paragraph break stays one blank line, and fences and rules go.
 */
export function previewLines(body: string): string {
  return body
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:```|([-*_])\1{2,}\s*$)/.test(line))
    .map((line) => {
      const marker = /^\s*(?:[-*+]|(\d+[.)]))\s+/.exec(line);
      const text = previewText(marker ? line.slice(marker[0].length) : line);
      return text && marker ? `${marker[1] ?? "•"} ${text}` : text;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** How long a stored notification preview may run before it is clipped. */
export const PREVIEW_MAX_CHARS = 240;

/** How far past the limit a clip reaches to keep a link or code span whole. */
const CLIP_SLACK_CHARS = 200;

/**
 * Clip a message body for a notification payload without cutting through a
 * link, code span or url — a cut there leaves syntax no preview can render
 * (see `mendClippedTail`). A token straddling the limit is kept whole when it
 * closes within `CLIP_SLACK_CHARS`, otherwise the clip stops just before it.
 */
export function clipPreview(text: string, max: number = PREVIEW_MAX_CHARS): string {
  if (text.length <= max) return text;
  let cut = max;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index ?? 0;
    if (start >= cut) break;
    const end = start + match[0].length;
    if (end <= cut) continue;
    cut = end - max <= CLIP_SLACK_CHARS ? end : start;
    break;
  }
  if (cut >= text.length) return text;
  return `${text.slice(0, cut).trimEnd()}...`;
}
