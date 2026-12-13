import { parseCommentCursor } from "@/lib/discussion/comment-pagination";
import { searchTextMatches } from "@/lib/projects/search-text";

export function normalizeFeedSearchQuery(query: string): string {
  return query.normalize("NFKC").trim().replace(/\s+/g, " ");
}

export function feedSearchCursor(row: { match_rank: number; created_at: string; id: string }): string {
  return `${row.match_rank}|${row.created_at}|${row.id}`;
}

export function parseFeedSearchCursor(value: string | null) {
  if (!value) return null;
  const [rank, ...rest] = value.split("|");
  if (!/^[1-3]$/.test(rank)) return null;
  const cursor = parseCommentCursor(rest.join("|"));
  return cursor ? { ...cursor, rank: Number(rank) } : null;
}

/** Preserve the original Japanese text and grapheme boundaries when highlighting. */
export function feedSearchSnippet(text: string, query: string) {
  const matches = searchTextMatches(text, normalizeFeedSearchQuery(query));
  const desiredStart = Math.max(0, (matches[0]?.start ?? 0) - 70);
  let start = 0;
  let end = text.length;
  for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (part.index <= desiredStart) start = part.index;
    if (part.index >= start + 260) {
      end = part.index;
      break;
    }
  }
  const parts: { text: string; match: boolean }[] = [];
  let at = start;
  for (const match of matches) {
    if (match.start >= end) break;
    if (match.start > at) parts.push({ text: text.slice(at, match.start), match: false });
    parts.push({ text: text.slice(match.start, Math.min(match.end, end)), match: true });
    at = Math.min(match.end, end);
  }
  if (at < end) parts.push({ text: text.slice(at, end), match: false });
  return { parts, leadingEllipsis: start > 0, trailingEllipsis: end < text.length };
}
