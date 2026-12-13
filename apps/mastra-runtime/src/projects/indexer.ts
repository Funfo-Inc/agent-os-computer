/**
 * Build the derived Projects index from an OKF bundle
 * (docs/architecture/projects.md §6.1). The `.md` files are the source of
 * truth; this walks them and (re)populates `knowledge_nodes` / `knowledge_edges`
 * / `knowledge_fts`. It is a full, idempotent rebuild for one project — the
 * cheap, always-correct path the design leans on ("on any doubt, drop it and
 * re-walk the bundle").
 */

import { createHash } from "node:crypto";

import type { Client, InStatement } from "@libsql/client";

import { isReservedBundlePath, parseBundle, type ParsedOkfFile } from "./okf.js";
import { ensureProjectIndexSchema } from "./schema.js";
import { tokenize } from "./text.js";

/** Content hash of a file's exact bytes — the LWW comparison key (§7.2). Index
 * time and write time compute it identically because both hash the raw text. */
export function contentHash(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export type IndexBundleOptions = {
  projectId: string;
  bundleDir: string;
  /** ISO timestamp stamped as each node's `updated_at`. Defaults to now. */
  now?: string;
};

export type IndexStats = {
  files: number;
  edges: number;
};

/** Statements that clear a project's derived rows ahead of a rebuild. Docs
 * under `~` belong to the database-Tables indexer (tables-index.ts), which
 * owns its own rebuild — a bundle re-walk must leave them alone. */
function deleteStatements(projectId: string): InStatement[] {
  const args = [projectId];
  const bundleOnly = [projectId, "~%"];
  return [
    { sql: "DELETE FROM knowledge_fts WHERE project_id = ? AND path NOT LIKE ?", args: bundleOnly },
    { sql: "DELETE FROM knowledge_nodes WHERE project_id = ? AND path NOT LIKE ?", args: bundleOnly },
    { sql: "DELETE FROM knowledge_edges WHERE project_id = ?", args },
  ];
}

/** Build the insert statements for one parsed file (node + fts + edges). */
function insertStatements(
  projectId: string,
  file: ParsedOkfFile,
  updatedAt: string,
): InStatement[] {
  const statements: InStatement[] = [];
  const tagsText = file.tags.join(" ");

  statements.push({
    sql: `INSERT INTO knowledge_nodes (project_id, path, type, title, tags, frontmatter, hash, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      projectId,
      file.path,
      file.type,
      file.title,
      JSON.stringify(file.tags),
      JSON.stringify(file.frontmatter),
      contentHash(file.raw),
      updatedAt,
    ],
  });

  // Feed each FTS column its segmented tokens. The body column also carries the
  // path (segmented) so filename hits (e.g. `onboarding.md`) are reachable.
  statements.push({
    sql: `INSERT INTO knowledge_fts (project_id, path, title, tags, frontmatter, body)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [
      projectId,
      file.path,
      tokenize(file.title),
      tokenize(tagsText),
      tokenize(file.frontmatterText),
      tokenize(`${file.path}\n${file.body}`),
    ],
  });

  for (const edge of file.edges) {
    statements.push({
      sql: `INSERT OR REPLACE INTO knowledge_edges (project_id, from_path, to_path, rel)
            VALUES (?, ?, ?, ?)`,
      args: [projectId, edge.fromPath, edge.toPath, edge.rel],
    });
  }

  return statements;
}

/**
 * Full rebuild of one project's index from its bundle directory. Runs the
 * delete + insert as a single write batch so search never sees a half-rebuilt
 * index. Returns counts for logging / the eval harness.
 */
export async function indexBundle(db: Client, opts: IndexBundleOptions): Promise<IndexStats> {
  await ensureProjectIndexSchema(db);
  // Reserved files are skipped so the re-walk lands on the SAME index the
  // incremental write path builds. They used to be indexed here and nowhere
  // else, so the first `POST /reindex` silently added a `log.md` document —
  // a render of every actor and path in the Project — that then matched
  // almost any query. The delete pass above still clears rows an older
  // reindex inserted, so this repairs itself on the next run.
  const files = (await parseBundle(opts.bundleDir)).filter(
    (file) => !isReservedBundlePath(file.path),
  );
  const updatedAt = opts.now ?? new Date().toISOString();

  const statements: InStatement[] = deleteStatements(opts.projectId);
  let edgeCount = 0;
  for (const file of files) {
    edgeCount += file.edges.length;
    statements.push(...insertStatements(opts.projectId, file, updatedAt));
  }

  await db.batch(statements, "write");

  return { files: files.length, edges: edgeCount };
}

/** Statements that clear one file's derived rows. A file owns its node, its FTS
 * row, and its outgoing edges; incoming edges belong to other files and are
 * left alone. */
function deleteFileStatements(projectId: string, path: string): InStatement[] {
  const args = [projectId, path];
  return [
    { sql: "DELETE FROM knowledge_fts WHERE project_id = ? AND path = ?", args },
    { sql: "DELETE FROM knowledge_nodes WHERE project_id = ? AND path = ?", args },
    { sql: "DELETE FROM knowledge_edges WHERE project_id = ? AND from_path = ?", args },
  ];
}

/**
 * Re-index a single file in place (the write-path update — §7.2). Replaces just
 * that file's derived rows so a page/row edit does not re-walk the whole bundle.
 * The caller serializes this per project so file write → index update never
 * interleaves across writers.
 */
export async function indexParsedFile(
  db: Client,
  opts: {
    projectId: string;
    file: ParsedOkfFile;
    now?: string;
  },
): Promise<void> {
  await ensureProjectIndexSchema(db);
  const updatedAt = opts.now ?? new Date().toISOString();

  await db.batch(
    [
      ...deleteFileStatements(opts.projectId, opts.file.path),
      ...insertStatements(opts.projectId, opts.file, updatedAt),
    ],
    "write",
  );
}

/** Remove a single file's derived rows (page/row deletion). */
export async function removeFileFromIndex(
  db: Client,
  projectId: string,
  path: string,
): Promise<void> {
  await db.batch(deleteFileStatements(projectId, path), "write");
}
