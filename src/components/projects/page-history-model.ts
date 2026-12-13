/**
 * The pure half of the page History panel (docs/project-page-history.md):
 * turning the runtime's versions and line attribution into what the panel
 * shows — a version's changes, the page split into attributed blocks, and the
 * contributor tally. Kept free of React so it is tested directly.
 */

import { collapseContext, diffLines, type DiffLine, type DiffSegment } from "./text-diff";
import type { PageBlameResponse, PageVersion, PageVersionContent, PageVersionDetail } from "./types";

/** The runtime's name for edits nobody can be named for — a file changed
 * with a shell command rather than through the editor or an agent's tools. */
export const FILESYSTEM_ACTOR = "filesystem";

export type HistoryAuthorKey = { actor: string; kind: PageVersion["actor_kind"] };

export function authorKey(author: HistoryAuthorKey): string {
  return `${author.kind}:${author.actor.toLowerCase()}`;
}

/** Text → lines, where empty text has none (not one empty line). */
function toLines(text: string): string[] {
  const trimmed = text.replace(/^\n+|\s+$/g, "");
  return trimmed ? trimmed.split("\n") : [];
}

export type PropertyChange = { key: string; before: string | null; after: string | null };

export type VersionChanges = {
  /** Body diff in git's shape (− before, + after), context-collapsed; null when
   * the body did not change. */
  body: DiffSegment[] | null;
  properties: PropertyChange[];
};

function propertyText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v === "string" || typeof v === "number")) {
    return value.join(", ");
  }
  return JSON.stringify(value);
}

/** What one version changed relative to the version before it. A create
 * compares against nothing (all added), a delete against nothing after (all
 * removed). */
export function versionChanges(detail: Pick<PageVersionDetail, "page" | "previous">): VersionChanges {
  const before: PageVersionContent | null = detail.previous?.page ?? null;
  const after: PageVersionContent | null = detail.page;

  const a = toLines(before?.body ?? "");
  const b = toLines(after?.body ?? "");
  let lines: DiffLine[];
  if (a.length === 0) lines = b.map((text) => ({ type: "add", text }));
  else if (b.length === 0) lines = a.map((text) => ({ type: "del", text }));
  else lines = diffLines(a.join("\n"), b.join("\n"));
  const body = lines.some((line) => line.type !== "same") ? collapseContext(lines) : null;

  const beforeFm = before?.frontmatter ?? {};
  const afterFm = after?.frontmatter ?? {};
  const keys = [...new Set([...Object.keys(beforeFm), ...Object.keys(afterFm)])];
  // Title first: it is the change people look for.
  keys.sort((x, y) => (x === "title" ? -1 : y === "title" ? 1 : 0));
  const properties: PropertyChange[] = [];
  for (const key of keys) {
    const was = propertyText(beforeFm[key]);
    const now = propertyText(afterFm[key]);
    if (was !== now) properties.push({ key, before: was, after: now });
  }
  return { body, properties };
}

export type BlockAuthor = HistoryAuthorKey & {
  /** Lines in the block this author changed last. */
  lines: number;
  /** When they last changed one of them. */
  at: string;
};

export type ContributionBlock = {
  /** The block's Markdown, rendered as-is. */
  text: string;
  /** Who last changed its lines, most lines first. */
  authors: BlockAuthor[];
};

/**
 * Split the attributed body into Markdown blocks — the units a reader sees as
 * paragraphs, headings, lists and tables — each with the people and agents
 * who last changed its lines. A blank line ends a block, except inside a
 * fenced code block, which stays whole.
 */
export function contributionBlocks(blame: Pick<PageBlameResponse, "lines" | "versions">): ContributionBlock[] {
  const blocks: ContributionBlock[] = [];
  let current: { text: string; rev: string }[] = [];
  let inFence = false;
  const flush = () => {
    if (current.length > 0) blocks.push(toBlock(current, blame.versions));
    current = [];
  };
  for (const line of blame.lines) {
    if (/^\s*(```|~~~)/.test(line.text)) inFence = !inFence;
    if (!inFence && !line.text.trim()) {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

function toBlock(
  lines: { text: string; rev: string }[],
  versions: Record<string, PageVersion>,
): ContributionBlock {
  const byAuthor = new Map<string, BlockAuthor>();
  for (const line of lines) {
    const version = versions[line.rev];
    if (!version) continue;
    const key = authorKey({ actor: version.actor, kind: version.actor_kind });
    const entry = byAuthor.get(key);
    if (entry) {
      entry.lines += 1;
      if (version.at > entry.at) entry.at = version.at;
    } else {
      byAuthor.set(key, { actor: version.actor, kind: version.actor_kind, lines: 1, at: version.at });
    }
  }
  return {
    text: lines.map((line) => line.text).join("\n"),
    authors: [...byAuthor.values()].sort((x, y) => y.lines - x.lines || y.at.localeCompare(x.at)),
  };
}

export type Contributor = HistoryAuthorKey & {
  /** Non-blank lines of the current page this author changed last. */
  lines: number;
  /** Their share of the page's non-blank lines, 0–1. */
  share: number;
  at: string;
};

/** Who wrote how much of the page as it stands, most first. */
export function pageContributors(blame: Pick<PageBlameResponse, "lines" | "versions">): Contributor[] {
  const byAuthor = new Map<string, Contributor>();
  let total = 0;
  for (const line of blame.lines) {
    if (!line.text.trim()) continue;
    const version = blame.versions[line.rev];
    if (!version) continue;
    total += 1;
    const key = authorKey({ actor: version.actor, kind: version.actor_kind });
    const entry = byAuthor.get(key);
    if (entry) {
      entry.lines += 1;
      if (version.at > entry.at) entry.at = version.at;
    } else {
      byAuthor.set(key, { actor: version.actor, kind: version.actor_kind, lines: 1, share: 0, at: version.at });
    }
  }
  const contributors = [...byAuthor.values()];
  for (const contributor of contributors) contributor.share = total ? contributor.lines / total : 0;
  return contributors.sort((x, y) => y.lines - x.lines || y.at.localeCompare(x.at));
}

/** Versions bucketed by calendar day (local time), newest first, keeping the
 * runtime's order inside each day. */
export function groupVersionsByDay(versions: PageVersion[]): { day: string; versions: PageVersion[] }[] {
  const groups: { day: string; versions: PageVersion[] }[] = [];
  for (const version of versions) {
    const date = new Date(version.at);
    const day = Number.isNaN(date.getTime())
      ? ""
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.versions.push(version);
    else groups.push({ day, versions: [version] });
  }
  return groups;
}
