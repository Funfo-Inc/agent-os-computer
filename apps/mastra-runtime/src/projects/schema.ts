/**
 * The derived Projects search index in the runtime's LibSQL store
 * (docs/architecture/projects.md §7.2). The `.md` files in the bundle are the
 * source of truth; everything here is rebuildable — dropping these tables and
 * re-walking the bundle fully reconstructs them, so they are never backed up.
 *
 * Every table is keyed by `project_id` so one shared `mastra.db` isolates many
 * Projects. The FTS5 table follows §6.2: separate weighted columns for title /
 * tags / frontmatter-values / body, all fed `Intl.Segmenter` tokens and ranked
 * with a field-weighted `bm25()` so a title or a row's `owner:` cell outranks a
 * body mention.
 */

import type { Client } from "@libsql/client";

/**
 * DDL for the index, in dependency order. `IF NOT EXISTS` throughout so
 * `ensureProjectIndexSchema` is idempotent and safe to call on every boot.
 */
export const PROJECT_INDEX_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS knowledge_nodes (
     project_id TEXT NOT NULL,
     path       TEXT NOT NULL,
     type       TEXT,
     title      TEXT,
     tags       TEXT,          -- JSON array
     frontmatter TEXT,         -- JSON blob of all frontmatter → JSON1 queryable
     hash       TEXT,          -- content hash of the .md, for the LWW check (§7.2)
     updated_at TEXT,
     PRIMARY KEY (project_id, path)
   )`,

  `CREATE TABLE IF NOT EXISTS knowledge_edges (
     project_id TEXT NOT NULL,
     from_path  TEXT NOT NULL,
     to_path    TEXT NOT NULL,
     rel        TEXT NOT NULL,
     PRIMARY KEY (project_id, from_path, to_path, rel)
   )`,

  // Backlinks: reverse lookup on the target path.
  `CREATE INDEX IF NOT EXISTS kedge_to ON knowledge_edges (project_id, to_path)`,

  // Field-weighted keyword lane. project_id/path are UNINDEXED so they can be
  // stored + filtered without participating in matching; the four text columns
  // are fed segmented tokens (§6.2).
  `CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5 (
     project_id UNINDEXED,
     path UNINDEXED,
     title,
     tags,
     frontmatter,
     body,
     tokenize = 'unicode61'
   )`,

  // Append-only provenance; log.md is RENDERED from this, never parsed (§7.2).
  // Populated by the write path (project_upsert), not by a derived reindex.
  `CREATE TABLE IF NOT EXISTS knowledge_events (
     project_id TEXT NOT NULL,
     seq        INTEGER NOT NULL,
     actor      TEXT,
     actor_kind TEXT,           -- 'user' | 'agent'
     verb       TEXT,
     path       TEXT,
     at         TEXT,
     PRIMARY KEY (project_id, seq)
   )`,
];

/** Column weights for `bm25(knowledge_fts, …)`. Positional over ALL columns
 * (including the two UNINDEXED ones, which never match). Higher weight ⇒ a match
 * in that column produces a more-negative (better) bm25 score, so title / tags /
 * frontmatter outrank the body. Exposed as code constants, not tenant settings
 * (§6.4). Tune against the golden set, never by hand. */
export const BM25_WEIGHTS = {
  projectId: 0,
  path: 0,
  title: 8,
  tags: 4,
  frontmatter: 6,
  body: 1,
} as const;

/** Positional bm25 weight list for `knowledge_fts`, matching column order. */
export const BM25_WEIGHT_ARGS: readonly number[] = [
  BM25_WEIGHTS.projectId,
  BM25_WEIGHTS.path,
  BM25_WEIGHTS.title,
  BM25_WEIGHTS.tags,
  BM25_WEIGHTS.frontmatter,
  BM25_WEIGHTS.body,
];

/** Create the index tables if they do not already exist. Idempotent. */
export async function ensureProjectIndexSchema(db: Client): Promise<void> {
  for (const statement of PROJECT_INDEX_SCHEMA) {
    await db.execute(statement);
  }
  // The semantic lane was removed (2026-07-21): chunk vectors and the
  // embedding-model setting are gone. Both tables were runtime-local and
  // reconstructible-or-defaultable, so dropping them on volumes created by
  // older images is a safe cleanup, not a migration.
  await db.execute(`DROP TABLE IF EXISTS knowledge_chunks`);
  await db.execute(`DROP TABLE IF EXISTS knowledge_settings`);
}
