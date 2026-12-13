/**
 * Query the derived Projects index (docs/architecture/projects.md §6).
 *
 * One lane: field-weighted BM25 over the FTS5 table, the same NFKC +
 * Intl.Segmenter path used at index time (§6.2). Nails identifiers,
 * frontmatter cells, and 1–2 char CJK terms. The semantic/embedding lane was
 * removed (2026-07-21): the consumer is an agent that reformulates and
 * retries, which covers paraphrase and cross-locale recall without the key
 * management, re-embed passes, and network-on-write that vectors required.
 * For exact-string exploration agents also have grep over the mounted bundle
 * files.
 *
 * The keyword lane is complemented by **structured filters** over the derived
 * node metadata (`type` / `tags` / frontmatter `date` window): the corpus's
 * dominant real shape is the dated series (daily digests, monthly reports),
 * whose discriminating axis is time and structure, not term relevance — every
 * page in a series shares the same title/tag vocabulary, so BM25 alone ranks
 * them all near zero. Filters compose with a query, or stand alone as a
 * listing (newest first).
 *
 * The search is scoped to a set of `projectIds` — an agent searches across all
 * of its member Projects at once (§5), so results carry `projectId` alongside
 * `path` because the same path can exist in more than one Project.
 */

import type { Client, InValue } from "@libsql/client";

import { BM25_WEIGHT_ARGS } from "./schema.js";
import { buildMatchExpression } from "./text.js";

export type SearchHit = {
  projectId: string;
  path: string;
  /** bm25 score: lower (more negative) is better. `null` on filter-only
   * listings, where no keyword relevance exists. */
  score: number | null;
};

/**
 * Structured constraints over the derived `knowledge_nodes` metadata. The
 * corpus's discriminating axes are often structural (a dated series shares one
 * title/tag vocabulary, so BM25 has nothing to rank on) — these filter where
 * keywords can't. All fields optional; combined with AND.
 */
export type SearchFilters = {
  /** UI category, applied before ranking/limiting. */
  pathKind?: "pages" | "tables";
  /** Exact frontmatter `type` (e.g. "Page"). */
  type?: string;
  /** Node must carry EVERY listed tag. */
  tags?: string[];
  /** Inclusive YYYY-MM-DD bounds against the frontmatter `date` field.
   * Nodes without a `date` never match a date-bounded search. */
  dateFrom?: string;
  dateTo?: string;
};

export function hasSearchFilters(filters: SearchFilters | undefined): boolean {
  return Boolean(
    filters &&
      (filters.pathKind || filters.type || filters.tags?.length || filters.dateFrom || filters.dateTo),
  );
}

function placeholders(count: number): string {
  return new Array(count).fill("?").join(", ");
}

/** Frontmatter `date` as a comparable YYYY-MM-DD ("2026-07-28" and
 * "2026-07-28T09:00:00" both truncate to the day). NULL when absent, which
 * makes every date comparison fail — undated nodes drop out, by design. */
const NODE_DATE = "substr(json_extract(n.frontmatter, '$.date'), 1, 10)";

/** WHERE fragments (each starting with `AND`) + their args, over alias `n`. */
function filterClauses(filters: SearchFilters | undefined): { sql: string; args: InValue[] } {
  if (!hasSearchFilters(filters) || !filters) return { sql: "", args: [] };
  const parts: string[] = [];
  const args: InValue[] = [];
  if (filters.pathKind) parts.push(filters.pathKind === "tables" ? "AND n.path LIKE '~%'" : "AND n.path NOT LIKE '~%'");
  if (filters.type) {
    parts.push("AND n.type = ?");
    args.push(filters.type);
  }
  for (const tag of filters.tags ?? []) {
    parts.push("AND EXISTS (SELECT 1 FROM json_each(n.tags) WHERE json_each.value = ?)");
    args.push(tag);
  }
  if (filters.dateFrom) {
    parts.push(`AND ${NODE_DATE} >= ?`);
    args.push(filters.dateFrom.slice(0, 10));
  }
  if (filters.dateTo) {
    parts.push(`AND ${NODE_DATE} <= ?`);
    args.push(filters.dateTo.slice(0, 10));
  }
  return { sql: parts.join("\n            "), args };
}

/**
 * Field-weighted BM25 keyword search across the given Projects, optionally
 * constrained by structured filters — or, with filters and no query, a
 * structured listing (newest content-date first, `score: null`). Returns file
 * hits best-first (bm25 is negative; smaller = more relevant). An empty
 * `projectIds`, or a stopword-only query with no filters, yields []. This is
 * the entry point tools and routes use.
 */
export async function searchProject(
  db: Client,
  opts: { projectIds: string[]; query?: string; limit: number; filters?: SearchFilters },
): Promise<{ hits: SearchHit[] }> {
  if (opts.projectIds.length === 0) return { hits: [] };
  const match = opts.query ? buildMatchExpression(opts.query) : null;
  const filters = filterClauses(opts.filters);

  if (!match && !filters.sql) return { hits: [] };

  const result = match
    ? await db.execute({
        // With filters the nodes row joins in for its metadata; without, the
        // original single-table query (no join cost on the common path).
        sql: filters.sql
          ? `SELECT knowledge_fts.project_id AS project_id, knowledge_fts.path AS path,
                    bm25(knowledge_fts, ?, ?, ?, ?, ?, ?) AS score
             FROM knowledge_fts
             JOIN knowledge_nodes n
               ON n.project_id = knowledge_fts.project_id AND n.path = knowledge_fts.path
             WHERE knowledge_fts MATCH ?
               AND knowledge_fts.project_id IN (${placeholders(opts.projectIds.length)})
               ${filters.sql}
             ORDER BY score
             LIMIT ?`
          : `SELECT project_id, path, bm25(knowledge_fts, ?, ?, ?, ?, ?, ?) AS score
             FROM knowledge_fts
             WHERE knowledge_fts MATCH ? AND project_id IN (${placeholders(opts.projectIds.length)})
             ORDER BY score
             LIMIT ?`,
        args: [...BM25_WEIGHT_ARGS, match, ...opts.projectIds, ...filters.args, opts.limit],
      })
    : await db.execute({
        // Filter-only listing: a dated series is browsed by time, not ranked
        // by relevance. Undated nodes sort by their last-write day.
        sql: `SELECT n.project_id AS project_id, n.path AS path, NULL AS score
              FROM knowledge_nodes n
              WHERE n.project_id IN (${placeholders(opts.projectIds.length)})
              ${filters.sql}
              ORDER BY COALESCE(${NODE_DATE}, substr(n.updated_at, 1, 10)) DESC, n.path
              LIMIT ?`,
        args: [...opts.projectIds, ...filters.args, opts.limit],
      });

  return {
    hits: result.rows.map((row) => ({
      projectId: String(row.project_id),
      path: String(row.path),
      score: row.score == null ? null : Number(row.score),
    })),
  };
}
