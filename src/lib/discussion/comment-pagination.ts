/**
 * Cursor pagination for discussion channels — a ticket's channel and a Project
 * topic, which share their message stream and grew the same "load the whole
 * history on every poll" problem.
 *
 * Pages are counted in *top-level* messages, newest first, and each page
 * carries every reply of the parents it contains: the client attaches replies
 * to their parent (`useMessageThreads`), so a reply whose parent wasn't loaded
 * would silently vanish — a page must keep threads whole.
 *
 * The cursor is `<created_at>|<id>` of the oldest top-level message the client
 * has: keyset, not offset, so a message posted (or deleted) between requests
 * can't shift the window and duplicate or skip rows. The id breaks created_at
 * ties.
 *
 * Pure module (unit-tested). The routes own the actual queries.
 */

export type CommentCursor = {
  createdAt: string;
  id: string;
};

export type CommentCursorRow = {
  created_at: string;
  id: string;
};

/** Top-level messages per page unless the caller asks for fewer. */
export const MAX_COMMENT_PAGE_SIZE = 200;

/**
 * Parse `?limit=`. Absent means the caller predates pagination and gets the
 * full history (the legacy contract); present, it is clamped to something the
 * route is willing to serve.
 */
export function parseCommentPageLimit(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.min(parsed, MAX_COMMENT_PAGE_SIZE);
}

export function commentCursor(row: CommentCursorRow): string {
  return `${row.created_at}|${row.id}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A message id — the only shape safe to interpolate into a PostgREST `.or()` filter. */
export function isMessageId(value: string): boolean {
  return UUID_RE.test(value);
}

export function parseCommentCursor(value: string | null): CommentCursor | null {
  if (!value) return null;
  const split = value.lastIndexOf("|");
  if (split <= 0) return null;
  const createdAt = value.slice(0, split);
  const id = value.slice(split + 1);
  if (!UUID_RE.test(id)) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(createdAt) || Number.isNaN(Date.parse(createdAt))) return null;
  return { createdAt, id };
}

/**
 * PostgREST `.or()` filter selecting rows strictly older than the cursor —
 * `(created_at, id) < (cursor.createdAt, cursor.id)` spelled out, since
 * PostgREST has no tuple comparison. Safe to interpolate: `parseCommentCursor`
 * only passes an ISO timestamp and a UUID, neither of which can carry the
 * commas or parentheses that would splice extra clauses into the filter tree.
 */
export function olderThanCursorFilter(cursor: CommentCursor): string {
  return `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`;
}

/**
 * Restore the stream's documented order — oldest first, id as the tie-break,
 * matching the `(created_at, id)` keyset the pages were cut on — after a page's
 * top-level messages and their replies are fetched separately.
 */
export function sortCommentsAscending<T extends CommentCursorRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const at = Date.parse(a.created_at);
    const bt = Date.parse(b.created_at);
    if (at !== bt) return at - bt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
