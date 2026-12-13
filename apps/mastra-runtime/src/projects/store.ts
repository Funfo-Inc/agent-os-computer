/**
 * The runtime-side Projects index service: one place that opens the LibSQL
 * store, knows where a Project's OKF bundle lives on the volume, and backs both
 * the agent read path (§9) and the HTTP surface (§10.6). Scoping and containment
 * live here so they are enforced once.
 *
 * Two families of methods:
 *  - **project-scoped core** (`*In` / `tree` / `collection*`) take explicit
 *    project ids. The HTTP surface uses these — it is called by the trusted
 *    control plane, which already enforced the human's membership (§5).
 *  - **agent-scoped wrappers** (`search` / `readPage` / `upsertPage` / `editPage`
 *    / `addNote` / `deletePage`) resolve the caller's member Projects from the
 *    runtime mirror first and fail closed. The agent tools use these. Agents can
 *    also open the mounted bundle files directly (§9); `readPage` adds the hash
 *    and outline a plain file read can't give them.
 */

import { randomUUID } from "node:crypto";
import { link, mkdir, open, readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";

import { dirname, join, normalize, resolve, sep } from "node:path";

import { createClient, type Client } from "@libsql/client";
import YAML from "yaml";

import {
  INTRO_PAGE_PATH,
  MAX_PINNED_READS,
  orderPinned,
  renderProjectBrief,
  type BriefNode,
  type BriefTable,
} from "./brief.js";
import {
  MAX_GRAPH_EDGES,
  MAX_GRAPH_NODES,
  synthesizeRowEdges,
  type GraphEdge,
  type GraphNode,
  type ProjectGraphResult,
} from "./graph.js";
import {
  contentHash,
  indexBundle,
  indexParsedFile,
  removeFileFromIndex,
  type IndexStats,
} from "./indexer.js";
import {
  canWriteProject,
  memberProjectIds,
  membershipForAgent,
  ensureMembershipSchema,
  setAgentMembership,
  type MembershipEntry,
} from "./membership.js";
import { appSearchText, containsSearchText, searchSnippet } from "./search-preview.js";
import { appendHtmlNote, editHtmlPage, isHtmlPage, isPageFile, parseHtmlPage, replaceHtmlSheet, serializeHtmlPage, type HtmlSheet } from "./html-page.js";
import { PAGE_ACCENTS, pageAccent, pageUiHead } from "./page-ui.js";
import { pageExcerpt } from "./excerpt.js";
import {
  getProjectHistory,
  type HistoryAuthor,
  type PageBlame,
  type PageChange,
  type PageVersion,
  type ProjectHistory,
} from "./history.js";
import { landingPath } from "../fs-landing.js";
import { isReservedBundlePath, parseOkfFile, splitFrontmatter, walkBundleFiles } from "./okf.js";
import { appendNote, normalizeNote, replaceSection, replaceText } from "./page-sections.js";
import { ensureProjectIndexSchema } from "./schema.js";
import {
  hasSearchFilters,
  searchProject,
  type SearchFilters,
  type SearchHit,
} from "./search.js";

export type { SearchFilters } from "./search.js";
import {
  removeAllTableDocsStatements,
  removeRowDocStatements,
  removeTableDocStatements,
  rowDocStatements,
  tableDocStatements,
  DB_TABLE_DOC_PREFIX,
  type RowDocInput,
  type TableDocInput,
} from "./tables-index.js";

/** A write lost the last-write-wins race (§7.2). Maps to HTTP 409. */
export class ProjectWriteConflictError extends Error {
  constructor(
    message: string,
    readonly currentHash: string | null,
  ) {
    super(message);
    this.name = "ProjectWriteConflictError";
  }
}

export type WriteActor = { actor: string; actorKind: "user" | "agent" };

export type WriteResult = { path: string; hash: string; created: boolean };

/** One version of a Page, opened: its content then, and the version before it
 * (for the diff). `null` content means the page did not exist at that version
 * (a delete). */
export type PageVersionDetail = {
  version: PageVersion;
  page: { frontmatter: Record<string, unknown>; body: string } | null;
  previous: {
    rev: string;
    page: { frontmatter: Record<string, unknown>; body: string } | null;
  } | null;
};

/** What changed in a Project over a window, for `project_history`: the page
 * versions in it, each with what it changed (`diff`, unified hunks) while the
 * budget lasts. `diffTruncated` marks a diff cut short or skipped for budget —
 * ask for that one version alone to read it whole. */
export type PageActivity = {
  projectId: string;
  /** When the Project's page history begins; nothing before it is recorded. */
  historyStartsAt: string | null;
  changes: (PageChange & { diff: string | null; diffTruncated: boolean })[];
  /** More versions fell in the window than were returned. */
  more: boolean;
};

/** Diff budgets for `pageActivity`: per change and per call in a window
 * listing, and for one version asked for by rev. Prose diffs are what the
 * agent reads to say WHAT changed, but a busy day must not flood its context. */
const ACTIVITY_DIFF_CHARS = 4_000;
const ACTIVITY_DIFF_TOTAL_CHARS = 30_000;
const ONE_VERSION_DIFF_CHARS = 40_000;
const ACTIVITY_DEFAULT_LIMIT = 50;
const ACTIVITY_MAX_LIMIT = 200;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_NEIGHBORS = 100;
const MAX_QUERY_ROWS = 200;

/** How long a project's reconcile result is trusted before the next read pass
 * re-walks its bundle. Long enough that a burst of UI calls (tree + search +
 * read on one page view) costs one walk, short enough that a file an agent just
 * dropped in shows up while the user is still looking at the Project. */
const RECONCILE_TTL_MS = 5_000;


export type ProjectSearchHit = SearchHit & {
  snippet?: string;
  context?: string;
  title: string;
  type: string;
};

export type ProjectEdge = { path: string; rel: string; title: string; type: string };

export type ProjectReadResult = {
  projectId: string;
  path: string;
  type: string;
  title: string;
  /** Current content hash (the LWW base the editor sends back on save, §7.2). */
  hash: string | null;
  frontmatter: Record<string, unknown>;
  body: string;
  sheets?: HtmlSheet[];
  outgoing: ProjectEdge[];
  incoming: ProjectEdge[];
};

export type ProjectNeighbor = ProjectEdge & {
  direction: "outgoing" | "incoming";
  distance: number;
};

/** Who made a piece of content, and when — the authorship line the Pages /
 * Tables / Assets surfaces render. `createdBy` is the recorded actor (a
 * person's email or an agent slug) and is absent when nothing recorded one:
 * a file an agent wrote straight onto the volume has a creation time (the
 * filesystem's) but no name attached to it. */
export type ContentAuthorship = {
  created_at?: string;
  created_by?: string;
  created_by_kind?: "user" | "agent";
};

export type TreeEntry = ContentAuthorship & {
  name: string;
  path: string;
  kind: "dir" | "file";
  type?: string;
  title?: string;
  /** File mtime — when the bytes last changed, not when the index saw them. */
  updated_at?: string;
  /** The page's opening prose as plain text, for a card that shows a preview
   * under the title. Absent on a directory, and on a file with no prose to
   * show (empty, all frontmatter, only a heading). */
  excerpt?: string;
  /** The page's `page_layout.format` exactly as its frontmatter declares it
   * (`a4`, `a4-landscape`, …; a retired `slides` too), so a card can take the page's shape.
   * Absent when the page declares none — a flowing page. The control plane
   * owns the list of formats; an unknown value renders as a flowing page. */
  format?: string;
  children?: TreeEntry[];
};

/**
 * Project asset bytes for the sandbox. This route serves both indexed HTML
 * Pages and legacy dashboard files, plus the resources each can reference.
 */
export type ProjectAssetResult =
  | { ok: true; path: string; bytes: Buffer }
  | { ok: false; reason: "invalid-path" | "unsupported-type" | "not-found" | "too-large" };

/**
 * Extensions the asset route will serve. The list is what a self-contained
 * report needs — the document itself plus the styles, scripts, fonts and images
 * it may reference — and deliberately excludes `.md` (Pages have their own
 * route, with frontmatter parsing and the LWW hash) and everything executable
 * on our side.
 */
const ASSET_EXTENSIONS = new Set([
  "html",
  "htm",
  "css",
  "js",
  "mjs",
  "json",
  "csv",
  "svg",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "ico",
  "woff",
  "woff2",
  "ttf",
  "otf",
]);

/**
 * Ceiling for one asset read or write. A self-contained visualization inlines
 * its data, so it is routinely a few MB; past this the answer is "link to the
 * file", not "stream it through the control plane".
 */
export const MAX_PROJECT_ASSET_BYTES = 10 * 1024 * 1024;

/** One asset in a bundle listing (§4.3): bundle-relative path plus the facts
 * the Assets tab renders per row. `created_at` is the file's birth time —
 * assets are not indexed, so the filesystem is the only record of when one
 * appeared; `created_by` exists only for the API write lane (an upload), since
 * an agent writing straight into the mounted bundle leaves no actor behind. */
export type ProjectAssetEntry = ContentAuthorship & {
  path: string;
  size: number;
  updated_at: string;
};

export type ProjectAssetWriteResult =
  | { ok: true; path: string; size: number; created: boolean }
  | { ok: false; reason: "invalid-path" | "unsupported-type" | "too-large" | "already-exists" };

export type ProjectAssetDeleteResult =
  | { ok: true; path: string }
  | { ok: false; reason: "invalid-path" | "unsupported-type" | "not-found" };

/** True when every `/`-segment of a bundle-relative path is a plain visible
 * name. Dotfile segments are rejected on write because the walkers (this
 * module's and okf.ts's) skip them — a dot-path asset would be writable yet
 * invisible to the list forever. */
function hasCleanSegments(relPath: string): boolean {
  return relPath.split("/").every((segment) => segment.length > 0 && !segment.startsWith("."));
}

/** Extension gate shared by the asset read/write/delete paths. Directories and
 * extensionless names fail it (no `.`), `.md` fails it (Pages have their own
 * routes), and so does anything else outside `ASSET_EXTENSIONS`. */
function isServableAssetPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return path.includes(".") && ASSET_EXTENSIONS.has(ext);
}

/** Bundle directory for a Project on the runtime volume (§4.1). */
export function projectBundleDir(root: string, projectId: string): string {
  return normalize(resolve(root, "projects", projectId));
}

/**
 * Join a bundle-relative path to its bundle dir, rejecting traversal, by text
 * AND by where the path really leads.
 *
 * A Project's bundle is writable from the sandboxed commands of every agent
 * that is a member, so any path in it may be a symbolic link an agent made
 * (`ln -s /home/mastra/data/mastra.db pages/x.md` costs one command). This
 * store runs in the server, outside that sandbox: reading such a path would
 * hand the link's target to every member of the Project, and to the public
 * once the Page is published, and writing it would overwrite the target. So a
 * path counts as inside the bundle only when it also LANDS inside it, links
 * followed, dangling ones included (a write through one would create its
 * target). The bundle walkers already skip links (`Dirent.isFile()` is false
 * for one); this covers every read, write and delete that names a path.
 */
function safeBundlePath(bundleDir: string, relPath: string): string | null {
  const resolved = normalize(resolve(bundleDir, relPath));
  if (resolved !== bundleDir && !resolved.startsWith(bundleDir + sep)) return null;
  let landing: string;
  let realBundle: string;
  try {
    landing = landingPath(resolved);
    realBundle = landingPath(bundleDir);
  } catch {
    return null; // a link loop, or a path that cannot be resolved
  }
  if (landing !== realBundle && !landing.startsWith(realBundle + sep)) return null;
  return resolved;
}

function clampLimit(limit: number | undefined): number {
  if (!limit || limit <= 0) return DEFAULT_LIMIT;
  return Math.min(limit, MAX_LIMIT);
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** One row on the way into the tree: what the index knows plus whatever
 * authorship we could establish for it. Absent fields stay absent. */
type TreeNodeInput = ContentAuthorship & {
  path: string;
  type: string;
  title: string;
  updated_at?: string;
  excerpt?: string;
  format?: string;
};

/** A page's declared `page_layout.format`, read from its indexed frontmatter
 * JSON. Anything that is not a short string is no format at all. */
function pageFormatOf(frontmatter: unknown): string | undefined {
  const layout = parseJsonObject(frontmatter).page_layout;
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) return undefined;
  const format = (layout as Record<string, unknown>).format;
  return typeof format === "string" && format.length > 0 && format.length <= 64
    ? format
    : undefined;
}

/** Nest a flat, path-sorted node list into a dir/file tree. */
function buildPathTree(nodes: TreeNodeInput[]): TreeEntry[] {
  const roots: TreeEntry[] = [];
  const dirs = new Map<string, TreeEntry>();
  const ensureDir = (dirPath: string): TreeEntry[] => {
    if (dirPath === "") return roots;
    const existing = dirs.get(dirPath);
    if (existing) return (existing.children ??= []);
    const segments = dirPath.split("/");
    const name = segments[segments.length - 1] ?? dirPath;
    const parent = ensureDir(segments.slice(0, -1).join("/"));
    const entry: TreeEntry = { name, path: dirPath, kind: "dir", children: [] };
    dirs.set(dirPath, entry);
    parent.push(entry);
    return entry.children as TreeEntry[];
  };
  for (const node of nodes) {
    const segments = node.path.split("/");
    const name = segments[segments.length - 1] ?? node.path;
    const parent = ensureDir(segments.slice(0, -1).join("/"));
    parent.push({ name, kind: "file", ...node });
  }
  return roots;
}

/** The activity feed's stand-in for "a write we did not see" — `reconcile`
 * logs adopted and vanished files under it. It is a sentinel, not a person or
 * an agent, so authorship never renders it. */
const FILESYSTEM_ACTOR = "filesystem";

/** A path's creation as the event log knows it. `at` is an authored creation
 * time; `seenAt` is when an adopted file was first noticed. At most one is set;
 * `resolveCreatedAt` orders them against the file's birth time. */
type CreationEvent = {
  at: string | null;
  seenAt: string | null;
  actor: string | null;
  kind: "user" | "agent" | null;
};

/**
 * Who created each path in a Project, from the write path's own event log.
 *
 * The *last* creation of a path wins — a path that was deleted and written
 * again belongs to whoever wrote it back. A creation followed by a delete
 * yields nothing at all: whatever sits at that path now arrived some other way
 * (an agent writing straight into the bundle), and attributing it to the
 * person who deleted the old file would be a lie.
 *
 * An adoption (`FILESYSTEM_ACTOR`) maps to a known-but-unattributed entry: no
 * name, and its date lands in `seenAt` rather than `at`, because the event says
 * when we *noticed* the file, which can be later than when it was written.
 * Callers prefer the file's own birth time and fall back to `seenAt` — which is
 * what actually carries them, since the runtime volume is a FUSE mount that
 * reports no birth time at all (`birthtimeMs === 0`). Without that fallback
 * every adopted file renders undated in production.
 *
 * A write-path event that simply recorded no actor is a different case: there
 * is nobody to name, but its date is a real creation time, so it stays in `at`.
 */
async function creationEvents(
  db: Client,
  projectId: string,
): Promise<Map<string, CreationEvent>> {
  const res = await db.execute({
    sql: `SELECT e.path, e.actor, e.actor_kind, e.at
            FROM knowledge_events e
            JOIN (SELECT path,
                         MAX(CASE WHEN verb = 'create' THEN seq END) AS create_seq,
                         MAX(CASE WHEN verb = 'delete' THEN seq END) AS delete_seq
                    FROM knowledge_events WHERE project_id = ? GROUP BY path) m
              ON m.path = e.path AND m.create_seq = e.seq
           WHERE e.project_id = ? AND (m.delete_seq IS NULL OR m.delete_seq < m.create_seq)`,
    args: [projectId, projectId],
  });
  const byPath = new Map<string, CreationEvent>();
  for (const row of res.rows) {
    const kind = row.actor_kind == null ? null : String(row.actor_kind);
    const actor = row.actor == null ? null : String(row.actor);
    const adopted = actor === FILESYSTEM_ACTOR;
    const at = row.at == null ? null : String(row.at);
    byPath.set(String(row.path), {
      at: adopted ? null : at,
      seenAt: adopted ? at : null,
      actor: adopted || actor === null ? null : actor,
      kind: adopted || !(kind === "user" || kind === "agent") ? null : kind,
    });
  }
  return byPath;
}

/**
 * When a file was created, best-effort, most trustworthy source first: the
 * authored write-path event, then the file's own birth time, then the date we
 * first noticed an adopted file. Null only when we know nothing at all.
 */
export function resolveCreatedAt(
  event: Pick<CreationEvent, "at" | "seenAt"> | undefined,
  birth: string | null,
): string | null {
  return event?.at ?? birth ?? event?.seenAt ?? null;
}

/**
 * How much of a page file the tree reads to build its preview. Generous enough
 * that a long frontmatter block still leaves prose behind it, small enough that
 * the read costs about what the `stat` it rides along with costs.
 */
const EXCERPT_READ_BYTES = 4096;
// The offline Page UI stylesheet and script precede the first sheet (~42 KB).
// Keep HTML reads bounded too, including for older versions of the kit.
const HTML_EXCERPT_READ_BYTES = 64 * 1024;

/** How many characters of that head survive into the preview. */
const EXCERPT_CHARS = 200;

/** A partial read can split a multi-byte character; a non-fatal decode marks
 * the remains with U+FFFD, which `pageExcerpt` drops. */
const HEAD_DECODER = new TextDecoder("utf-8");

/**
 * Birth time, modification time, and the head of a bundle file — everything the
 * tree needs from the volume, in one open.
 *
 * `birthtime` is 0 (epoch) on filesystems that don't record it — treat that as
 * unknown rather than claiming the file was created in 1970. A file that has
 * vanished (the index outran a delete) yields nulls, never a throw: one missing
 * page must not fail the whole tree.
 */
async function fileTimesAndHead(
  absPath: string,
  readBytes: number,
): Promise<{ created: string | null; updated: string | null; head: string }> {
  const missing = { created: null, updated: null, head: "" };
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(absPath, "r");
    const info = await handle.stat();
    const buffer = Buffer.allocUnsafe(Math.min(readBytes, Math.max(0, info.size)));
    const { bytesRead } =
      buffer.length > 0
        ? await handle.read(buffer, 0, buffer.length, 0)
        : { bytesRead: 0 };
    const birthMs = info.birthtimeMs;
    return {
      created: birthMs > 0 ? new Date(birthMs).toISOString() : null,
      updated: info.mtime.toISOString(),
      head: bytesRead > 0 ? HEAD_DECODER.decode(buffer.subarray(0, bytesRead)) : "",
    };
  } catch {
    return missing;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Serialize an OKF file: YAML frontmatter fence + Markdown body. The inverse
 * of `splitFrontmatter`, so a write round-trips through `parseOkfFile`. */
function serializeOkf(frontmatter: Record<string, unknown>, body: string): string {
  const yaml = YAML.stringify(frontmatter).trimEnd();
  return `---\n${yaml}\n---\n\n${body.trim()}\n`;
}

const storeCache = new Map<string, ProjectIndexStore>();

/** Cached store for a runtime root (`MASTRA_ROOT`). */
export function getProjectIndexStore(root: string): ProjectIndexStore {
  const key = normalize(resolve(root));
  let store = storeCache.get(key);
  if (!store) {
    store = new ProjectIndexStore(key);
    storeCache.set(key, store);
  }
  return store;
}

export class ProjectIndexStore {
  private db: Client;
  private ready: Promise<void> | null = null;
  /** Per-project write serialization (§7.2): file write → index update → event
   * append must never interleave across concurrent writers. */
  private writeChains = new Map<string, Promise<unknown>>();
  /** Last reconcile pass per project (epoch ms), for the RECONCILE_TTL_MS gate. */
  private reconciledAt = new Map<string, number>();
  /** Page version history (history.ts) — written on the same chain as the file. */
  private history: ProjectHistory;

  constructor(private readonly root: string) {
    this.db = createClient({ url: `file:${root}/data/mastra.db` });
    this.history = getProjectHistory(root);
  }

  /** Record a page's on-disk state as a version. Best-effort: the write it
   * follows already stands, so a failure here costs the version, nothing more.
   * Callers are on the project's write chain. */
  private async recordVersion(
    projectId: string,
    path: string,
    author: HistoryAuthor,
    verb: "create" | "update" | "delete" | "restore",
    restoredFrom?: string,
  ): Promise<void> {
    if (!isPageFile(path) || isReservedBundlePath(path)) return;
    try {
      await this.history.commitPath(projectId, path, author, verb, { restoredFrom });
    } catch (err) {
      console.warn(`[projects] history: could not record ${verb} of ${path} in ${projectId}`, err);
    }
  }

  /** Run `fn` after any in-flight write to the same project completes. */
  private serialize<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeChains.get(projectId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    // Keep the chain alive but never let a rejection poison the next writer.
    this.writeChains.set(
      projectId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  /** Lazily create the index + membership tables (idempotent). */
  private ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        await ensureProjectIndexSchema(this.db);
        await ensureMembershipSchema(this.db);
      })();
    }
    return this.ready;
  }

  /** Replace an agent's membership snapshot in the runtime mirror (§5). Called
   * by the control-plane push so agent tools can scope to the right Projects. */
  async syncAgentMembership(agentSlug: string, entries: MembershipEntry[]): Promise<void> {
    await this.ensureReady();
    await setAgentMembership(this.db, agentSlug, entries);
  }

  /** Project ids an agent may access, from the runtime mirror (fail closed).
   * Used to grant filesystem access (allowedPaths) when building the agent. */
  async agentMemberProjectIds(agentSlug: string): Promise<string[]> {
    await this.ensureReady();
    return memberProjectIds(this.db, agentSlug);
  }

  /** An agent's memberships with roles, from the runtime mirror (fail closed).
   * Used to auto-attach the member Project tools when building the agent. */
  async agentMemberships(agentSlug: string): Promise<MembershipEntry[]> {
    await this.ensureReady();
    return membershipForAgent(this.db, agentSlug);
  }

  /** Full rebuild of one Project's index from its bundle on the volume. */
  async reindex(projectId: string): Promise<IndexStats> {
    await this.ensureReady();
    return indexBundle(this.db, {
      projectId,
      bundleDir: projectBundleDir(this.root, projectId),
    });
  }

  // ── database-Table docs (§7.2b) ────────────────────────────────────────────
  // The tables store (tables.ts) mirrors every Table/row change through these so
  // `project_search` sees structured data. They run on THIS store's connection
  // and per-project write chain — mastra.db keeps a single writer.

  /** Upsert the search doc for one database Table (title + field names). */
  async indexDbTable(projectId: string, table: TableDocInput): Promise<void> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      await this.db.batch(tableDocStatements(projectId, table), "write");
    });
  }

  /** Upsert the search docs for rows of one database Table. */
  async indexDbRows(projectId: string, table: TableDocInput, rows: RowDocInput[]): Promise<void> {
    if (rows.length === 0) return;
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      await this.db.batch(
        rows.flatMap((row) => rowDocStatements(projectId, table, row)),
        "write",
      );
    });
  }

  async removeDbRow(projectId: string, tableId: string, rowId: string): Promise<void> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      await this.db.batch(removeRowDocStatements(projectId, tableId, rowId), "write");
    });
  }

  /** Remove a Table's doc and every row doc under it. */
  async removeDbTable(projectId: string, tableId: string): Promise<void> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      await this.db.batch(removeTableDocStatements(projectId, tableId), "write");
    });
  }

  /** Full rebuild of every db-table doc for a project — the repair path the
   * reindex route runs alongside the bundle re-walk. One atomic batch, so
   * search never sees a half-rebuilt doc set. */
  async reindexDbTables(
    projectId: string,
    dumps: { table: TableDocInput; rows: RowDocInput[] }[],
  ): Promise<{ tables: number; rows: number }> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      const statements = [
        ...removeAllTableDocsStatements(projectId),
        ...dumps.flatMap((dump) => [
          ...tableDocStatements(projectId, dump.table),
          ...dump.rows.flatMap((row) => rowDocStatements(projectId, dump.table, row)),
        ]),
      ];
      await this.db.batch(statements, "write");
      return {
        tables: dumps.length,
        rows: dumps.reduce((sum, dump) => sum + dump.rows.length, 0),
      };
    });
  }

  // ── project-scoped writes (§7.2 write-path contract) ───────────────────────

  /**
   * Create or update one Page in a known Project. Serialized per
   * project; enforces the LWW check when `expectedHash` is supplied (pass `null`
   * to require the file not yet exist). Writes the file, re-indexes just that
   * file, appends a `knowledge_events` row, and re-renders `log.md`.
   */
  async upsertPageIn(
    projectId: string,
    opts: {
      path: string;
      frontmatter: Record<string, unknown>;
      body: string;
      expectedHash?: string | null;
    } & WriteActor,
  ): Promise<WriteResult> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      const type = String(opts.frontmatter.type ?? "").trim();
      if (!type) throw new Error("frontmatter.type is required (OKF)");
      let content: string;
      if (isHtmlPage(opts.path)) {
        // A save that sends the body back as it is changes only the Page's
        // properties (the web app's "Pin for agents" saves this way), so the
        // file keeps the rest of itself, as an edit does. A new body is a
        // replacement, and takes the standard wrapper.
        const raw = await this.readPageFile(projectId, opts.path);
        const previous = raw === null ? null : parseHtmlPage(raw);
        if (raw !== null && previous?.source === opts.body) {
          content = editHtmlPage(raw, opts.body, opts.frontmatter);
        } else {
          // This lookup and write share the Project's write queue. Even two
          // first Pages created together agree. Reindexing recovers the color
          // from the files themselves, with no separate theme record.
          let accent = pageAccent(previous?.frontmatter.page_accent);
          if (!accent) {
            const result = await this.db.execute({
              sql: `SELECT json_extract(frontmatter, '$.page_accent') AS accent
                    FROM knowledge_nodes WHERE project_id = ?
                    AND (path LIKE 'pages/%.html' OR path LIKE 'pages/%.htm')
                    AND json_extract(frontmatter, '$.page_accent') IN (${PAGE_ACCENTS.map(() => "?").join(",")})
                    ORDER BY path LIMIT 1`,
              args: [projectId, ...PAGE_ACCENTS],
            });
            accent = pageAccent(result.rows[0]?.accent);
          }
          content = serializeHtmlPage(opts.frontmatter, opts.body, accent);
        }
      } else {
        content = serializeOkf(opts.frontmatter, opts.body);
      }
      return this.writePageNow(projectId, {
        path: opts.path,
        content,
        expectedHash: opts.expectedHash,
        actor: opts.actor,
        actorKind: opts.actorKind,
      });
    });
  }

  /**
   * Change part of a Page. Nothing else about the file moves: its frontmatter
   * block keeps its bytes unless `frontmatter` changes it, and a change that
   * leaves the file as it was writes nothing and makes no version.
   *
   * Runs on the write chain, so the hash check and the write can't be split by
   * another save; the base hash is required because the whole point is not
   * overwriting what the caller hasn't seen.
   */
  async editPageIn(
    projectId: string,
    opts: {
      path: string;
      expectedHash: string;
      oldText?: string;
      newText?: string;
      section?: string;
      frontmatter?: Record<string, unknown>;
    } & WriteActor,
  ): Promise<WriteResult> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      const raw = await this.readPageFile(projectId, opts.path);
      if (raw === null) throw new ProjectWriteConflictError("file no longer exists", null);
      const hash = contentHash(raw);
      if (hash !== opts.expectedHash) {
        throw new ProjectWriteConflictError("file was modified since it was read", hash);
      }

      const html = isHtmlPage(opts.path) ? parseHtmlPage(raw) : undefined;
      const { frontmatter, body } = html ? { frontmatter: html.frontmatter, body: html.source } : splitFrontmatter(raw);
      let nextBody = body;
      if (opts.section !== undefined) {
        nextBody = html ? replaceHtmlSheet(body, opts.section, opts.newText ?? "")
          : replaceSection(body, opts.section, opts.newText ?? "");
      } else if (opts.oldText !== undefined) {
        nextBody = replaceText(body, opts.oldText, opts.newText ?? "");
      }

      let content: string;
      if (opts.frontmatter) {
        const merged: Record<string, unknown> = { ...frontmatter };
        for (const [key, value] of Object.entries(opts.frontmatter)) {
          if (value === null) delete merged[key];
          else merged[key] = value;
        }
        if (!String(merged.type ?? "").trim()) throw new Error("frontmatter.type is required (OKF)");
        content = html ? editHtmlPage(raw, nextBody, merged) : serializeOkf(merged, nextBody);
      } else {
        // An HTML Page keeps the rest of its file too, its <head> included.
        content = html ? editHtmlPage(raw, nextBody) : `${raw.slice(0, raw.length - body.length)}${nextBody}`;
      }
      if (content === raw) return { path: opts.path, hash, created: false };

      return this.writePageNow(projectId, {
        path: opts.path,
        content,
        expectedHash: opts.expectedHash,
        actor: opts.actor,
        actorKind: opts.actorKind,
      });
    });
  }

  /**
   * Add one dated, attributed line to a Page's notes. No base hash: an append
   * can't overwrite anyone, and the write chain orders concurrent notes. That
   * is the reason notes exist: an agent can record a fact on a Page it hasn't
   * read, without racing whoever is editing it.
   */
  async addNoteIn(
    projectId: string,
    opts: { path: string; text: string; heading?: string; author: string } & WriteActor,
  ): Promise<WriteResult> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      const raw = await this.readPageFile(projectId, opts.path);
      if (raw === null) throw new Error(`no Page at ${opts.path} in this Project`);
      const note = normalizeNote(opts.text);
      const html = isHtmlPage(opts.path) ? parseHtmlPage(raw) : undefined;
      const body = html?.source ?? splitFrontmatter(raw).body;
      const line = `${new Date().toISOString().slice(0, 10)} (${opts.author}): ${note}`;
      const nextBody = html ? appendHtmlNote(body, opts.heading ?? "Notes", line) : appendNote(body, line, opts.heading);
      return this.writePageNow(projectId, {
        path: opts.path,
        content: html ? editHtmlPage(raw, nextBody) : `${raw.slice(0, raw.length - body.length)}${nextBody}`,
        actor: opts.actor,
        actorKind: opts.actorKind,
      });
    });
  }

  /** A Page's raw text, or null when there is no such file. */
  private async readPageFile(projectId: string, path: string): Promise<string | null> {
    const absPath = safeBundlePath(projectBundleDir(this.root, projectId), path);
    if (!absPath) throw new Error("path escapes the Project bundle");
    try {
      return await readFile(absPath, "utf8");
    } catch {
      return null;
    }
  }

  /**
   * Put a Page back the way it was at version `rev` of its history — as a new
   * version on top, so nothing after it is lost. The historic bytes are written
   * as they were (not re-serialized), and the write goes through the same path
   * as any save: LWW check, index, activity event, and a `restore` version.
   */
  async restorePageIn(
    projectId: string,
    opts: { path: string; rev: string; expectedHash?: string | null } & WriteActor,
  ): Promise<WriteResult> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      const content = await this.history.read(projectId, opts.rev, opts.path);
      if (content === null) throw new Error("that version of the page has no content to restore");
      const version = await this.history.version(projectId, opts.rev, opts.path);
      return this.writePageNow(projectId, {
        path: opts.path,
        content,
        expectedHash: opts.expectedHash,
        actor: opts.actor,
        actorKind: opts.actorKind,
        restoredFrom: version?.rev ?? opts.rev,
      });
    });
  }

  /** The write itself, for callers already on the project's write chain. */
  private async writePageNow(
    projectId: string,
    opts: {
      path: string;
      content: string;
      expectedHash?: string | null;
      restoredFrom?: string;
    } & WriteActor,
  ): Promise<WriteResult> {
    if (!isPageFile(opts.path)) {
      throw new Error("Path must be a Page under pages/*.html or a legacy .md file");
    }
    if (isReservedBundlePath(opts.path)) {
      throw new Error(`${opts.path} is a reserved file and cannot be edited directly`);
    }
    const bundleDir = projectBundleDir(this.root, projectId);
    const absPath = safeBundlePath(bundleDir, opts.path);
    if (!absPath) throw new Error("path escapes the Project bundle");

    if (isHtmlPage(opts.path) && Buffer.byteLength(opts.content) > MAX_PROJECT_ASSET_BYTES) {
      throw new Error("HTML Page exceeds the 10 MB limit");
    }
    const current = await this.currentHash(projectId, opts.path);
    if (opts.expectedHash !== undefined && (current ?? null) !== (opts.expectedHash ?? null)) {
      throw new ProjectWriteConflictError(
        current === null
          ? "file no longer exists"
          : "file was modified since it was read",
        current,
      );
    }

    // Before the write, so a project's first version history starts from
    // what the page was, not from what this save makes it.
    await this.history.ensure(projectId);
    await mkdir(dirname(absPath), { recursive: true });
    await writeFile(absPath, opts.content, "utf8");

    const file = parseOkfFile(opts.path, opts.content);
    await indexParsedFile(this.db, { projectId, file });
    await this.appendEvent(projectId, {
      actor: opts.actor,
      actorKind: opts.actorKind,
      verb: current === null ? "create" : "update",
      path: opts.path,
    });
    await this.renderLog(projectId).catch(() => undefined);
    await this.recordVersion(
      projectId,
      opts.path,
      { actor: opts.actor, actorKind: opts.actorKind },
      opts.restoredFrom ? "restore" : current === null ? "create" : "update",
      opts.restoredFrom,
    );

    return { path: opts.path, hash: contentHash(opts.content), created: current === null };
  }

  /**
   * Delete one Page from a known Project: remove the file, drop its
   * derived index rows (incoming edges from other files are left — they render
   * as dangling links until those files are edited or a reindex runs), append
   * a `knowledge_events` row, and re-render `log.md`. Reserved files are not
   * deletable. Serialized per project like every write.
   */
  async deletePageIn(projectId: string, opts: { path: string } & WriteActor): Promise<void> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      if (!isPageFile(opts.path)) {
        throw new Error("Path must be a Page under pages/*.html or a legacy .md file");
      }
      if (isReservedBundlePath(opts.path)) {
        throw new Error(`${opts.path} is a reserved file and cannot be deleted`);
      }
      const bundleDir = projectBundleDir(this.root, projectId);
      const absPath = safeBundlePath(bundleDir, opts.path);
      if (!absPath) throw new Error("path escapes the Project bundle");

      await this.history.ensure(projectId);
      await rm(absPath, { force: true });
      await removeFileFromIndex(this.db, projectId, opts.path);
      await this.appendEvent(projectId, {
        actor: opts.actor,
        actorKind: opts.actorKind,
        verb: "delete",
        path: opts.path,
      });
      await this.renderLog(projectId).catch(() => undefined);
      await this.recordVersion(
        projectId,
        opts.path,
        { actor: opts.actor, actorKind: opts.actorKind },
        "delete",
      );
    });
  }

  // ── reconcile: adopt writes that bypassed the write path ───────────────────

  /**
   * Bring the index back in line with the bundle before a read.
   *
   * The write-path contract (§7.2) says every write funnels through
   * `upsertPageIn`, but nothing can enforce it: member agents have the bundle
   * mounted under `agents/<slug>/projects/<id>` with read+write `allowedPaths`
   * and an ungated `execute_command`, so any `cp`, heredoc or script aimed at a
   * Page writes the file and leaves the derived rows untouched. That file is
   * still readable by path, but it is invisible everywhere the index backs the
   * product — absent from the Pages tree (a SELECT over `knowledge_nodes`) and
   * from search.
   *
   * A reconcile rather than a filesystem watcher, on purpose. Nothing outside
   * this process writes the volume, so there is no event that must be caught in
   * real time; and a watcher is a background task that dies quietly on restart
   * or scale-to-zero, leaving an index everyone trusts and nothing maintains. A
   * pass on the read path cannot rot that way. It is cheap — a readdir plus one
   * stat per file, reading contents only for files whose mtime moved — and it
   * repairs drift a watcher would never see, like a runtime killed mid-write or
   * a volume brought up under a new process.
   *
   * Best-effort by contract: a failure leaves the index exactly as it was and
   * the read still proceeds. Runs on the per-project write chain, so it can
   * never interleave with a real write.
   */
  private async reconcile(projectId: string): Promise<void> {
    const now = Date.now();
    if (now - (this.reconciledAt.get(projectId) ?? 0) < RECONCILE_TTL_MS) return;
    // Claim the window before doing the work, so a burst of concurrent readers
    // costs one walk rather than one each.
    this.reconciledAt.set(projectId, now);
    await this.serialize(projectId, () => this.reconcileNow(projectId)).catch(() => undefined);
  }

  private async reconcileNow(projectId: string): Promise<void> {
    await this.ensureReady();
    const bundleDir = projectBundleDir(this.root, projectId);
    let bundleFiles: string[];
    try {
      bundleFiles = (await walkBundleFiles(bundleDir)).filter(
        (path) => !isReservedBundlePath(path),
      );
    } catch {
      return; // no bundle on the volume yet — nothing to reconcile against
    }
    const onDisk = bundleFiles.filter(isPageFile);

    const res = await this.db.execute({
      sql: `SELECT path, hash, updated_at FROM knowledge_nodes
            WHERE project_id = ? AND path NOT LIKE ?`,
      args: [projectId, `${DB_TABLE_DOC_PREFIX}%`],
    });
    const indexed = new Map<string, { hash: string | null; indexedAtMs: number }>();
    for (const row of res.rows) {
      indexed.set(String(row.path), {
        hash: row.hash == null ? null : String(row.hash),
        indexedAtMs: Date.parse(String(row.updated_at ?? "")) || 0,
      });
    }

    const adopted: string[] = [];
    const removed: string[] = [];
    const known = await creationEvents(this.db, projectId);

    for (const path of onDisk) {
      const absPath = safeBundlePath(bundleDir, path);
      if (!absPath) continue;
      const row = indexed.get(path);
      if (row) {
        // Tracked already: only pay for a read when the file moved after we
        // indexed it. The write path stamps `updated_at` *after* its writeFile,
        // so our own writes leave mtime behind updated_at and never reach the
        // read below. No slack on the comparison — a false positive here just
        // costs one read that the hash check then discards, whereas slack would
        // permanently hide an edit made within the window of a tracked write.
        let mtimeMs: number;
        try {
          mtimeMs = (await stat(absPath)).mtimeMs;
        } catch {
          continue;
        }
        if (mtimeMs <= row.indexedAtMs) continue;
      }
      let raw: string;
      try {
        raw = await readFile(absPath, "utf8");
      } catch {
        continue;
      }
      if (row && contentHash(raw) === row.hash) continue; // touched, not changed
      await indexParsedFile(this.db, { projectId, file: parseOkfFile(path, raw) });
      if (!row) adopted.push(path);
    }

    const present = new Set(onDisk);
    for (const path of indexed.keys()) {
      if (present.has(path)) continue;
      await removeFileFromIndex(this.db, projectId, path);
      removed.push(path);
    }

    // A Page appearing or vanishing outside the write path is a real change to
    // the Project, so it belongs in the activity history — attributed to the
    // filesystem, because whoever wrote it left no other trace. Edits to an
    // already-tracked file are not logged: that file is still the one the last
    // recorded event created.
    //
    // "Left no other trace" is a real condition, not an assumption. A file an
    // agent wrote through its own tools already carries a named create event
    // while being absent from the index, so it lands in `adopted` too — and
    // since the last create wins, logging the filesystem over it would rename
    // that agent's work to nobody. Index it, but leave its authorship alone.
    const pageAdopted = adopted.filter((path) => !known.has(path));
    for (const path of pageAdopted) {
      await this.appendEvent(projectId, {
        actor: FILESYSTEM_ACTOR,
        actorKind: "agent",
        verb: "create",
        path,
      });
    }
    for (const path of removed) {
      await this.appendEvent(projectId, {
        actor: FILESYSTEM_ACTOR,
        actorKind: "agent",
        verb: "delete",
        path,
      });
    }

    // Assets get the same treatment, and need it more. They have no index to
    // diff against, so their "do we know this file?" answer is the event log
    // itself; and unlike Pages there is no fallback, because the runtime volume
    // reports no birth time. Without this pass every asset an agent writes into
    // its bundle is undated forever. Presence only — an asset is bytes, so
    // there is nothing to parse and no content change worth an event.
    const assetsOnDisk = new Set(bundleFiles.filter((path) => isServableAssetPath(path) && !isHtmlPage(path)));
    const assetAdopted = [...assetsOnDisk].filter((path) => !known.has(path));
    const assetRemoved = [...known.keys()].filter(
      (path) => isServableAssetPath(path) && !isHtmlPage(path) && !assetsOnDisk.has(path),
    );
    for (const path of assetAdopted) {
      await this.appendEvent(projectId, {
        actor: FILESYSTEM_ACTOR,
        actorKind: "agent",
        verb: "create",
        path,
      });
    }
    for (const path of assetRemoved) {
      await this.appendEvent(projectId, {
        actor: FILESYSTEM_ACTOR,
        actorKind: "agent",
        verb: "delete",
        path,
      });
    }

    if (
      pageAdopted.length > 0 ||
      removed.length > 0 ||
      assetAdopted.length > 0 ||
      assetRemoved.length > 0
    ) {
      await this.renderLog(projectId).catch(() => undefined);
    }

    // Page edits that bypassed the write path become one version by the
    // filesystem — the history would otherwise pin them on whoever saves next.
    // Edits to tracked files count here too: git compares contents, so this
    // catches what the index pass above deliberately leaves unlogged.
    await this.history
      .sweep(projectId, { actor: FILESYSTEM_ACTOR, actorKind: "agent" })
      .catch((err: unknown) => {
        console.warn(`[projects] history: sweep failed for ${projectId}`, err);
      });
  }

  /**
   * Record that an agent's own file tools created, edited or deleted a file
   * inside a Project bundle (`AttributedFilesystem`). Those writes land on the
   * volume directly, so without this they would reach the UI as anonymous
   * adoptions — this is the only moment the writer's identity is still known.
   *
   * The activity log takes creations and deletions only: an edit never changes
   * who made something. Page history takes all three, because "who changed
   * this" is exactly its question. Indexing is left to `reconcile`, which the
   * next read triggers anyway; all this adds is the name.
   */
  async noteAgentFileWrite(
    projectId: string,
    opts: { path: string; verb: "create" | "update" | "delete"; agentSlug: string },
  ): Promise<void> {
    await this.ensureReady();
    await this.serialize(projectId, async () => {
      if (opts.verb !== "update") {
        await this.appendEvent(projectId, {
          actor: opts.agentSlug,
          actorKind: "agent",
          verb: opts.verb,
          path: opts.path,
        });
        await this.renderLog(projectId).catch(() => undefined);
      }
      await this.recordVersion(
        projectId,
        opts.path,
        { actor: opts.agentSlug, actorKind: "agent" },
        opts.verb,
      );
    });
  }

  // ── page history (history.ts) ──────────────────────────────────────────────
  // Reads reconcile first, so an edit that bypassed the write path shows up as
  // its own version instead of hiding inside whatever is newest. They also
  // start a project's history if it has none yet: opening History on a page
  // marks where its record begins.

  private async prepareHistory(projectId: string): Promise<boolean> {
    try {
      await stat(projectBundleDir(this.root, projectId));
    } catch {
      return false; // no bundle — nothing to have a history of
    }
    await this.reconcile(projectId);
    return this.serialize(projectId, () => this.history.ensure(projectId));
  }

  /** A page's versions, newest first. */
  async pageHistoryIn(
    projectId: string,
    path: string,
    opts: { limit?: number; skip?: number } = {},
  ): Promise<PageVersion[]> {
    await this.ensureReady();
    if (!safeBundlePath(projectBundleDir(this.root, projectId), path)) return [];
    if (!(await this.prepareHistory(projectId))) return [];
    return this.history.log(projectId, path, {
      limit: Math.min(Math.max(opts.limit ?? 50, 1), 200),
      skip: Math.max(opts.skip ?? 0, 0),
    });
  }

  /** One version of a page with the version before it, for the diff. */
  async pageVersionIn(projectId: string, path: string, rev: string): Promise<PageVersionDetail | null> {
    await this.ensureReady();
    if (!safeBundlePath(projectBundleDir(this.root, projectId), path)) return null;
    if (!(await this.history.exists(projectId))) return null;
    const version = await this.history.version(projectId, rev, path);
    if (!version) return null;
    const asPage = (raw: string | null) => {
      if (raw === null) return null;
      if (!isHtmlPage(path)) return splitFrontmatter(raw);
      const { frontmatter, source } = parseHtmlPage(raw);
      return { frontmatter, body: source };
    };
    const page = asPage(await this.history.read(projectId, version.rev, path));
    const previousRev = await this.history.previous(projectId, version.rev, path);
    const previous = previousRev
      ? { rev: previousRev, page: asPage(await this.history.read(projectId, previousRev, path)) }
      : null;
    return { version, page, previous };
  }

  /** Who last changed each body line of a page. */
  async pageBlameIn(projectId: string, path: string): Promise<PageBlame | null> {
    await this.ensureReady();
    if (!safeBundlePath(projectBundleDir(this.root, projectId), path)) return null;
    if (!(await this.prepareHistory(projectId))) return null;
    return this.history.blame(projectId, path);
  }

  /**
   * The page versions in a window across a Project (or one page), newest
   * first, each with its diff while the budget lasts. With `rev` (and `path`)
   * it is that one version alone, with a fuller diff. A delete carries no
   * diff in a listing — it would be the whole page — but does by rev.
   */
  async pageActivityIn(
    projectId: string,
    opts: { since: Date; until: Date; path?: string; rev?: string; limit?: number },
  ): Promise<PageActivity> {
    await this.ensureReady();
    const empty: PageActivity = { projectId, historyStartsAt: null, changes: [], more: false };
    if (opts.path !== undefined && !safeBundlePath(projectBundleDir(this.root, projectId), opts.path)) {
      throw new Error(`not a Page path in this Project: ${opts.path}`);
    }
    if (!(await this.prepareHistory(projectId))) return empty;
    const historyStartsAt = await this.history.startedAt(projectId);

    if (opts.rev !== undefined) {
      if (!opts.path) throw new Error("pass the Page's path along with rev");
      const version = await this.history.version(projectId, opts.rev, opts.path);
      if (!version) throw new Error(`no version ${opts.rev} of ${opts.path}`);
      const full = await this.history.diff(projectId, version.rev, opts.path, { context: 3 });
      const diff = full === null ? null : full.slice(0, ONE_VERSION_DIFF_CHARS);
      return {
        projectId,
        historyStartsAt,
        changes: [{
          ...version,
          path: opts.path,
          diff,
          diffTruncated: full !== null && full.length > ONE_VERSION_DIFF_CHARS,
        }],
        more: false,
      };
    }

    const limit = Math.min(Math.max(opts.limit ?? ACTIVITY_DEFAULT_LIMIT, 1), ACTIVITY_MAX_LIMIT);
    const { changes, more } = await this.history.activity(projectId, {
      since: opts.since,
      until: opts.until,
      limit,
      path: opts.path,
    });
    let budget = ACTIVITY_DIFF_TOTAL_CHARS;
    const out: PageActivity["changes"] = [];
    for (const change of changes) {
      if (change.verb === "delete") {
        out.push({ ...change, diff: null, diffTruncated: false });
        continue;
      }
      if (budget <= 0) {
        out.push({ ...change, diff: null, diffTruncated: true });
        continue;
      }
      const full = await this.history.diff(projectId, change.rev, change.path, { context: 1 });
      const cap = Math.min(ACTIVITY_DIFF_CHARS, budget);
      const diff = full === null ? null : full.slice(0, cap);
      budget -= diff?.length ?? 0;
      out.push({ ...change, diff, diffTruncated: full !== null && full.length > cap });
    }
    return { projectId, historyStartsAt, changes: out, more };
  }

  // ── project-scoped core (trusted callers: HTTP surface) ────────────────────

  /** Search a known set of Projects, best-first, enriched with title/type.
   * `query` and `filters` are each optional, but at least one must be given
   * (filters alone = a structured listing, newest content-date first). */
  async searchIn(
    projectIds: string[],
    opts: { query?: string; limit?: number; filters?: SearchFilters },
  ): Promise<{ hits: ProjectSearchHit[] }> {
    await this.ensureReady();
    if (projectIds.length === 0) return { hits: [] };
    if (!opts.query?.trim() && !hasSearchFilters(opts.filters)) return { hits: [] };
    await Promise.all(projectIds.map((id) => this.reconcile(id)));
    const { hits } = await searchProject(this.db, {
      projectIds,
      query: opts.query,
      limit: clampLimit(opts.limit),
      filters: opts.filters,
    });
    return { hits: await this.enrich(hits) };
  }

  private readonly appSearchCache = new Map<
    string,
    { version: string; title: string; text: string }
  >();

  /** Human search adds readable excerpts and static app text to the lexical index. */
  async searchUiIn(
    projectId: string,
    query: string,
    limit = 40,
    kind?: string,
  ): Promise<{ hits: ProjectSearchHit[] }> {
    if (!query.trim()) return { hits: [] };
    const capped = clampLimit(limit);
    const { hits } =
      kind === "Apps"
        ? { hits: [] }
        : await this.searchIn([projectId], {
            query,
            limit: capped,
            filters:
              kind === "Tables"
                ? { pathKind: "tables" }
                : kind === "Pages"
                  ? { pathKind: "pages" }
                  : undefined,
          });
    const enriched: ProjectSearchHit[] = [];
    for (const hit of hits) {
      let text = "";
      let context: string | undefined;
      if (hit.path.startsWith(DB_TABLE_DOC_PREFIX)) {
        const tablePath = hit.path.split("/")[0]!;
        const meta = await this.db.execute({
          sql: "SELECT title, path, frontmatter FROM knowledge_nodes WHERE project_id = ? AND path IN (?, ?)",
          args: [projectId, hit.path, tablePath],
        });
        const row = meta.rows.find((row) => row.path === hit.path);
        context = String(meta.rows.find((row) => row.path === tablePath)?.title ?? "");
        const values = parseJsonObject(row?.frontmatter);
        text = Object.entries(values)
          .map(
            ([key, value]) =>
              `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
          )
          .join(" · ");
      } else {
        const path = safeBundlePath(projectBundleDir(this.root, projectId), hit.path);
        if (path) {
          try {
            const parsed = parseOkfFile(hit.path, await readFile(path, "utf8"));
            const properties = Object.entries(parsed.frontmatter)
              .filter(([key]) => !["type", "title", "page_format", "slide_theme"].includes(key))
              .map(([key, value]) => `${key}: ${String(value)}`)
              .join(" · ");
            const prose = pageExcerpt(parsed.body, { maxChars: parsed.body.length + 1 });
            text = `${containsSearchText(prose, query) ? prose : parsed.body} ${properties}`;
          } catch {
            /* Deleted during search: keep a navigable index result. */
          }
        }
      }
      enriched.push({ ...hit, snippet: searchSnippet(text, query), context });
    }
    const { assets } =
      !kind || kind === "All" || kind === "Apps" || kind === "Pages"
        ? await this.listAssetsIn(projectId)
        : { assets: [] };
    for (const asset of assets) {
      if (!/\.html?$/i.test(asset.path) || isHtmlPage(asset.path)) continue;
      const key = `${projectId}/${asset.path}`;
      const version = `${asset.updated_at}:${asset.size}`;
      let doc = this.appSearchCache.get(key);
      if (doc?.version !== version) {
        const result = await this.readAssetIn(projectId, asset.path);
        if (!result.ok) continue;
        doc = { version, ...appSearchText(result.bytes.toString("utf8")) };
        this.appSearchCache.set(key, doc);
        // Derived cache only; cap retained text across projects.
        while (
          this.appSearchCache.size > 64 ||
          [...this.appSearchCache.values()].reduce((sum, entry) => sum + entry.text.length, 0) >
            2_000_000
        ) {
          this.appSearchCache.delete(this.appSearchCache.keys().next().value!);
        }
      }
      const title =
        doc.title ||
        asset.path
          .split("/")
          .at(-1)!
          .replace(/\.html?$/i, "");
      if (containsSearchText(`${title} ${asset.path} ${doc.text}`, query)) {
        enriched.push({
          projectId,
          path: asset.path,
          title,
          type: "App",
          score: null,
          snippet: searchSnippet(doc.text, query),
        });
      }
    }
    // Exact title matches first; retain lexical order within each rank.
    enriched.sort(
      (a, b) =>
        Number(containsSearchText(b.title, query)) - Number(containsSearchText(a.title, query)),
    );
    return { hits: enriched.slice(0, capped) };
  }

  /** Read a concept body + its link neighborhood in a known Project. */
  async readIn(projectId: string, path: string, asText = false): Promise<ProjectReadResult | null> {
    await this.ensureReady();
    const bundleDir = projectBundleDir(this.root, projectId);
    const absPath = safeBundlePath(bundleDir, path);
    if (!absPath) return null;
    await this.reconcile(projectId);

    const node = await this.db.execute({
      sql: `SELECT type, title, frontmatter, hash FROM knowledge_nodes WHERE project_id = ? AND path = ?`,
      args: [projectId, path],
    });
    const nodeRow = node.rows[0];
    // The hash we hand back is the LWW base for the caller's next write, so it
    // must describe the bytes we actually returned. Reading it from the index
    // row while serving the body from disk let the two disagree after a write
    // that bypassed the write path, and the editor's next save 409'd against
    // content it had never seen.
    let hash = nodeRow && nodeRow.hash != null ? String(nodeRow.hash) : null;

    let frontmatter: Record<string, unknown> = {};
    let body = "";
    let sheets: HtmlSheet[] | undefined;
    let type = nodeRow ? String(nodeRow.type ?? "Document") : "Document";
    let title = nodeRow ? String(nodeRow.title ?? path) : path;
    try {
      const raw = await readFile(absPath, "utf8");
      hash = contentHash(raw);
      const parsed = parseOkfFile(path, raw);
      frontmatter = parsed.frontmatter;
      body = asText ? parsed.body : parsed.html?.source ?? parsed.body;
      sheets = parsed.html?.sheets;
      type = parsed.type;
      title = parsed.title;
    } catch {
      if (!nodeRow) return null; // neither file nor index row → not found
      frontmatter = parseJsonObject(nodeRow.frontmatter);
    }

    const outgoing = await this.edges(projectId, path, "outgoing");
    const incoming = await this.edges(projectId, path, "incoming");
    return { projectId, path, type, title, hash, frontmatter, body, outgoing, incoming, ...(sheets ? { sheets } : {}) };
  }

  /**
   * Read one static asset out of a known Project's bundle (§4.3) — the bytes
   * behind a Page's `[Label](html:<path>)` embed.
   *
   * No index lookup and no reconcile: assets are not OKF concepts, so there is
   * nothing to be stale about. Containment is the same `safeBundlePath` check
   * the Page routes use, and the extension gate keeps the route from becoming a
   * general "read any file off the volume" endpoint. Membership was enforced by
   * the control plane before this was reached (§5).
   */
  async readAssetIn(projectId: string, path: string): Promise<ProjectAssetResult> {
    const absPath = safeBundlePath(projectBundleDir(this.root, projectId), path);
    if (!absPath) return { ok: false, reason: "invalid-path" };
    if (!isServableAssetPath(path)) {
      return { ok: false, reason: "unsupported-type" };
    }
    let size: number;
    try {
      const info = await stat(absPath);
      if (!info.isFile()) return { ok: false, reason: "not-found" };
      size = info.size;
    } catch {
      return { ok: false, reason: "not-found" };
    }
    if (size > MAX_PROJECT_ASSET_BYTES) return { ok: false, reason: "too-large" };
    try {
      return { ok: true, path, bytes: await readFile(absPath) };
    } catch {
      return { ok: false, reason: "not-found" };
    }
  }

  /**
   * Every asset in a known Project's bundle (§4.3) — the rows behind the
   * Assets tab. A recursive walk that keeps exactly the files `readAssetIn`
   * would serve (extension ∈ `ASSET_EXTENSIONS`, so every `.md` and the
   * reserved files drop out by extension alone) and skips dotted entries, the
   * same way the OKF walker does. No index and no reconcile: the filesystem IS
   * the source of truth for assets, so the walk is always current. Newest
   * first, and **complete**: there is no listing cap. There was one (500) back
   * when the Dashboards tab (then "Apps", later "Widgets") rendered every row it was given; the tab pages now, so a
   * cap could only hide files that a reader could otherwise reach. The
   * response therefore carries whatever the bundle holds, and `truncated` is
   * always false — it stays in the shape because a tenant on an older image
   * still answers with a cut list, and the tab must keep saying so.
   *
   * The cost is honest: this is one JSON array built in memory and sent whole,
   * so a bundle with tens of thousands of files makes a big response. The walk
   * already collected every entry either way, so the ceiling never bounded the
   * runtime's memory — only the payload. If a real bundle ever grows that far,
   * the fix is server-side paging (offset + sort key, as the Table rows do),
   * not a silent cut.
   *
   * Authorship (§4.4) is best-effort by design. `reconcile` first, so an asset
   * an agent wrote straight into the bundle is adopted and therefore dated —
   * without it such a file has no event and no usable birth time, so it would
   * list undated. A *name* is a different matter and only exists for assets
   * written through this store (an upload): the per-agent bundle mount is a
   * symlink to one shared directory, so a file that arrives through it carries
   * no trace of which agent wrote it, and guessing would be worse than silence.
   */
  async listAssetsIn(
    projectId: string,
  ): Promise<{ assets: ProjectAssetEntry[]; truncated: boolean }> {
    await this.ensureReady();
    await this.reconcile(projectId);
    const bundleDir = projectBundleDir(this.root, projectId);
    const entries: ProjectAssetEntry[] = [];
    const created = await creationEvents(this.db, projectId);
    const walk = async (absDir: string, relDir: string): Promise<void> => {
      let dirents;
      try {
        dirents = await readdir(absDir, { withFileTypes: true });
      } catch {
        return; // no bundle on the volume yet — an empty Project has no assets
      }
      for (const dirent of dirents) {
        if (dirent.name.startsWith(".")) continue;
        const relPath = relDir ? `${relDir}/${dirent.name}` : dirent.name;
        if (dirent.isDirectory()) {
          await walk(join(absDir, dirent.name), relPath);
        } else if (dirent.isFile() && isServableAssetPath(dirent.name) && !isHtmlPage(relPath)) {
          try {
            const info = await stat(join(absDir, dirent.name));
            const path = relPath.split(sep).join("/");
            const event = created.get(path);
            const birth = info.birthtimeMs > 0 ? new Date(info.birthtimeMs).toISOString() : null;
            const createdAt = resolveCreatedAt(event, birth);
            const entry: ProjectAssetEntry = {
              path,
              size: info.size,
              updated_at: info.mtime.toISOString(),
            };
            if (createdAt) entry.created_at = createdAt;
            if (event?.actor) entry.created_by = event.actor;
            if (event?.kind) entry.created_by_kind = event.kind;
            entries.push(entry);
          } catch {
            // deleted between readdir and stat — not an asset anymore
          }
        }
      }
    };
    await walk(bundleDir, "");
    entries.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
    return { assets: entries, truncated: false };
  }

  /**
   * Create or overwrite one asset in a known Project's bundle (§4.3) — the
   * write path behind the Assets tab's upload and the welcome-project seed.
   * Same three gates as the read (`safeBundlePath` containment, the extension
   * allowlist, the byte ceiling) plus a dotfile check, because a dot-path
   * write would be invisible to `listAssetsIn` forever. Plain last-write-wins
   * overwrite — assets are not knowledge, so there is no hash dance and no
   * index update. The server process writes as the runtime user, so no
   * ownership fixup either.
   *
   * A caller that knows who is writing (the upload lane threads the signed-in
   * user through) gets a `knowledge_events` row, which is what puts a name on
   * the asset in the listing. Everything else about the write is unchanged, so
   * an anonymous write still works — it just stays anonymous.
   */
  async writeAssetIn(
    projectId: string,
    path: string,
    bytes: Buffer,
    actor?: Partial<WriteActor> & { createOnly?: boolean },
  ): Promise<ProjectAssetWriteResult> {
    const absPath = safeBundlePath(projectBundleDir(this.root, projectId), path);
    if (!absPath || !hasCleanSegments(path) || isHtmlPage(path)) return { ok: false, reason: "invalid-path" };
    if (!isServableAssetPath(path)) return { ok: false, reason: "unsupported-type" };
    if (bytes.byteLength > MAX_PROJECT_ASSET_BYTES) return { ok: false, reason: "too-large" };
    let created = true;
    try {
      created = !(await stat(absPath)).isFile();
    } catch {
      // no existing file — this write creates it
    }
    await mkdir(dirname(absPath), { recursive: true });
    if (actor?.createOnly) {
      // Publish complete bytes with an exclusive hard link. A process dying
      // mid-write leaves only a temporary file, never a truncated destination;
      // an existing/user-edited destination is untouched on every retry.
      const temporaryPath = `${absPath}.tmp-${randomUUID()}`;
      try {
        await writeFile(temporaryPath, bytes, { flag: "wx" });
        await link(temporaryPath, absPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") return { ok: false, reason: "already-exists" };
        throw error;
      } finally {
        await unlink(temporaryPath).catch(() => undefined);
      }
      created = true;
    } else {
      await writeFile(absPath, bytes);
    }
    if (actor?.actor) {
      await this.ensureReady();
      await this.appendEvent(projectId, {
        actor: actor.actor,
        actorKind: actor.actorKind ?? "user",
        verb: created ? "create" : "update",
        path,
      }).catch(() => undefined); // the bytes are what matter; the log is a nicety
    }
    return { ok: true, path, size: bytes.byteLength, created };
  }

  /**
   * Delete one asset from a known Project's bundle (§4.3) — the only cure for
   * an orphaned report nothing links to. Extension-gated like the read/write:
   * without it this would be a "delete any bundle file" lane that bypasses
   * `deletePageIn`'s index cleanup and activity event. A missing file is a
   * plain `not-found`, not an error thrown into the proxy.
   *
   * Records the deletion when the caller knows who did it — that is also what
   * keeps `creationEvents` honest: without the delete row, an asset later
   * re-created by an agent's own file write would inherit the name of whoever
   * uploaded the file that used to live there.
   */
  async deleteAssetIn(
    projectId: string,
    path: string,
    actor?: Partial<WriteActor>,
  ): Promise<ProjectAssetDeleteResult> {
    const absPath = safeBundlePath(projectBundleDir(this.root, projectId), path);
    if (!absPath || !hasCleanSegments(path) || isHtmlPage(path)) return { ok: false, reason: "invalid-path" };
    if (!isServableAssetPath(path)) return { ok: false, reason: "unsupported-type" };
    try {
      await unlink(absPath);
    } catch {
      return { ok: false, reason: "not-found" };
    }
    if (actor?.actor) {
      await this.ensureReady();
      await this.appendEvent(projectId, {
        actor: actor.actor,
        actorKind: actor.actorKind ?? "user",
        verb: "delete",
        path,
      }).catch(() => undefined);
    }
    return { ok: true, path };
  }

  /**
   * Remove everything this store holds for one Project: the OKF bundle on the
   * volume (Pages and assets alike) and every derived row — nodes, edges, FTS
   * docs (table docs included), events, and the membership-mirror rows that
   * scoped agents to it. The control plane calls this while deleting the
   * Supabase row, so by the time it runs the Project exists nowhere else.
   * Idempotent: a second call finds nothing and succeeds. Serialized like every
   * write so it can never interleave with an in-flight page write.
   */
  async deleteProjectIn(projectId: string): Promise<void> {
    return this.serialize(projectId, async () => {
      await this.ensureReady();
      await this.db.batch(
        [
          { sql: `DELETE FROM knowledge_fts WHERE project_id = ?`, args: [projectId] },
          { sql: `DELETE FROM knowledge_nodes WHERE project_id = ?`, args: [projectId] },
          { sql: `DELETE FROM knowledge_edges WHERE project_id = ?`, args: [projectId] },
          { sql: `DELETE FROM knowledge_events WHERE project_id = ?`, args: [projectId] },
          { sql: `DELETE FROM project_membership_mirror WHERE project_id = ?`, args: [projectId] },
        ],
        "write",
      );
      await rm(projectBundleDir(this.root, projectId), { recursive: true, force: true });
      await this.history.destroy(projectId);
      this.reconciledAt.delete(projectId);
    });
  }

  /** Graph traversal over `edges` up to `depth` in a known Project. */
  async neighborsIn(projectId: string, path: string, depth = 1): Promise<ProjectNeighbor[]> {
    await this.ensureReady();
    const maxDepth = Math.min(Math.max(depth, 1), 3);
    const visited = new Set<string>([path]);
    const collected: ProjectNeighbor[] = [];
    let frontier = [path];

    for (let distance = 1; distance <= maxDepth && frontier.length > 0; distance++) {
      const next: string[] = [];
      for (const current of frontier) {
        for (const dir of ["outgoing", "incoming"] as const) {
          for (const edge of await this.edges(projectId, current, dir)) {
            if (visited.has(edge.path)) continue;
            visited.add(edge.path);
            collected.push({ ...edge, direction: dir, distance });
            next.push(edge.path);
            if (collected.length >= MAX_NEIGHBORS) return collected;
          }
        }
      }
      frontier = next;
    }
    return collected;
  }

  /** The whole-project knowledge graph for the 3D graph view: every node
   * (Pages, Tables, and — optionally — Rows) plus stored edges, with
   * row→table containment edges synthesized from the row-doc path shape.
   * Capped and truncation-flagged; edges are filtered to endpoints that made
   * it into the node set (links can point at not-yet-created files, and the
   * renderer throws on unknown ids). Limits are overridable for tests only. */
  async graphIn(
    projectId: string,
    opts: { includeRows?: boolean; nodeLimit?: number; edgeLimit?: number } = {},
  ): Promise<ProjectGraphResult> {
    await this.ensureReady();
    const nodeLimit = opts.nodeLimit ?? MAX_GRAPH_NODES;
    const edgeLimit = opts.edgeLimit ?? MAX_GRAPH_EDGES;
    // Row docs are the only paths that start with `~` AND contain `/`.
    const rowFilter = opts.includeRows ? "" : ` AND path NOT LIKE '~%/%'`;

    const nodeTotal = await this.db.execute({
      sql: `SELECT COUNT(*) AS n FROM knowledge_nodes WHERE project_id = ?${rowFilter}`,
      args: [projectId],
    });
    const nodesResult = await this.db.execute({
      sql: `SELECT path, type, title, json_extract(frontmatter, '$.pinned') AS pinned FROM knowledge_nodes
             WHERE project_id = ?${rowFilter} ORDER BY path LIMIT ?`,
      args: [projectId, nodeLimit],
    });
    const nodes: GraphNode[] = nodesResult.rows.map((row) => {
      const path = String(row.path);
      // A Table doc's frontmatter is its fields and a row's is its cells, so a
      // column named `pinned` must not read as a pin.
      const pinned =
        !path.startsWith(DB_TABLE_DOC_PREFIX) &&
        // SQLite's json_extract turns JSON true into 1, and a string stays a string.
        (path === INTRO_PAGE_PATH || Number(row.pinned) === 1);
      return {
        path,
        type: row.type == null ? null : String(row.type),
        title: String(row.title ?? row.path),
        ...(pinned ? { pinned: true as const } : {}),
      };
    });
    const nodeSet = new Set(nodes.map((node) => node.path));

    const edgeTotalResult = await this.db.execute({
      sql: `SELECT COUNT(*) AS n FROM knowledge_edges WHERE project_id = ?`,
      args: [projectId],
    });
    const edgesResult = await this.db.execute({
      sql: `SELECT from_path, to_path, rel FROM knowledge_edges
             WHERE project_id = ? LIMIT ?`,
      args: [projectId, edgeLimit],
    });
    const storedFetched = edgesResult.rows.length;
    const edges: GraphEdge[] = edgesResult.rows
      .map((row) => ({ from: String(row.from_path), to: String(row.to_path), rel: String(row.rel) }))
      .filter((edge) => nodeSet.has(edge.from) && nodeSet.has(edge.to));
    const keptStored = edges.length;
    const rowEdges = opts.includeRows ? synthesizeRowEdges(nodeSet) : [];
    const cappedRowEdges = rowEdges.slice(0, Math.max(0, edgeLimit - edges.length));
    edges.push(...cappedRowEdges);

    const totals = {
      nodes: Number(nodeTotal.rows[0]?.n ?? nodes.length),
      // When the stored-edge fetch wasn't capped we saw everything, so the
      // total is the kept count exactly — dangling edges we filtered on
      // purpose don't show up as phantom truncation. Only a capped fetch
      // falls back to COUNT(*) (an over-approximation including dangling).
      edges:
        (storedFetched < edgeLimit ? keptStored : Number(edgeTotalResult.rows[0]?.n ?? 0)) +
        rowEdges.length,
    };
    const truncated = {
      nodes: totals.nodes > nodes.length,
      edges: totals.edges > edges.length,
    };
    if (truncated.nodes || truncated.edges) {
      console.warn(
        `[projects] graph truncated for ${projectId}: ${nodes.length}/${totals.nodes} nodes, ${edges.length}/${totals.edges} edges`,
      );
    }
    return { nodes, edges, truncated, totals };
  }

  /** Read-only SQL over `nodes` / `edges` scoped to a known Project set (§6.5). */
  async queryIn(
    projectIds: string[],
    sql: string,
    limit?: number,
  ): Promise<{ columns: string[]; rows: unknown[][] }> {
    if (projectIds.length === 0) throw new Error("no accessible Projects");
    const trimmed = sql.trim().replace(/;\s*$/, "");
    if (!/^(select|with)\b/i.test(trimmed)) {
      throw new Error("project SQL accepts a single read-only SELECT statement");
    }
    if (/;/.test(trimmed)) {
      throw new Error("project SQL accepts a single statement (no ';')");
    }

    const scoped = createClient({ url: `file:${this.root}/data/mastra.db` });
    try {
      const inList = projectIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(", ");
      await scoped.execute(
        `CREATE TEMP VIEW nodes AS SELECT * FROM knowledge_nodes WHERE project_id IN (${inList})`,
      );
      await scoped.execute(
        `CREATE TEMP VIEW edges AS SELECT * FROM knowledge_edges WHERE project_id IN (${inList})`,
      );
      await scoped.execute("PRAGMA query_only = ON");
      const result = await scoped.execute({
        sql: `SELECT * FROM (${trimmed}) LIMIT ?`,
        args: [Math.min(limit ?? MAX_QUERY_ROWS, MAX_QUERY_ROWS)],
      });
      const columns = result.columns ?? [];
      return {
        columns,
        rows: result.rows.map((row) => columns.map((c) => row[c] as unknown)),
      };
    } finally {
      scoped.close();
    }
  }

  /** The Project's Page/Table tree, nested by directory (§10.6 tree endpoint).
   * Db-table docs (`~` paths) are search-only — the tree endpoint returns
   * database Tables separately, so they are excluded here. */
  /**
   * The Pages tree, with authorship (§4.4): who created each Page and when.
   *
   * Creation is read from `knowledge_events`, the write path's own record, so
   * it survives a reindex — `knowledge_nodes.updated_at` is index time, which a
   * rebuild would reset to "everything was made today". The filesystem is the
   * fallback for both halves of the time: a Page an agent wrote straight into
   * the mounted bundle (adopted by `reconcile`, never seen by the write path)
   * has a birth time but no actor, and `updated_at` is always the file's mtime
   * rather than when we happened to index it.
   */
  async tree(projectId: string): Promise<{ projectId: string; entries: TreeEntry[] }> {
    await this.ensureReady();
    await this.reconcile(projectId);
    const [res, created] = await Promise.all([
      this.db.execute({
        sql: `SELECT path, type, title, frontmatter FROM knowledge_nodes
              WHERE project_id = ? AND path NOT LIKE ? ORDER BY path`,
        args: [projectId, `${DB_TABLE_DOC_PREFIX}%`],
      }),
      creationEvents(this.db, projectId),
    ]);
    const bundleDir = projectBundleDir(this.root, projectId);
    const nodes = await Promise.all(
      res.rows.map(async (r) => {
        const path = String(r.path);
        const event = created.get(path);
        const absPath = safeBundlePath(bundleDir, path);
        const html = isHtmlPage(path);
        const file = absPath
          ? await fileTimesAndHead(absPath, html ? HTML_EXCERPT_READ_BYTES : EXCERPT_READ_BYTES)
          : { created: null, updated: null, head: "" };
        const createdAt = resolveCreatedAt(event, file.created);
        const title = r.title != null ? String(r.title) : path;
        const node: TreeNodeInput = {
          path,
          type: String(r.type ?? "Document"),
          title,
        };
        if (createdAt) node.created_at = createdAt;
        if (event?.actor) node.created_by = event.actor;
        if (event?.kind) node.created_by_kind = event.kind;
        if (file.updated) node.updated_at = file.updated;
        // Skip parsing the same embedded kit for every card on every refresh.
        // A different or custom head still goes through the normal HTML parser.
        const opening = html && file.head
          ? appSearchText(file.head.replace(pageUiHead(), ""), "card").text
          : file.head;
        const excerpt = opening && pageExcerpt(opening, { title, maxChars: EXCERPT_CHARS });
        if (excerpt) node.excerpt = excerpt;
        const format = pageFormatOf(r.frontmatter);
        if (format) node.format = format;
        return node;
      }),
    );
    return { projectId, entries: buildPathTree(nodes) };
  }

  // ── agent-scoped wrappers (tools; resolve membership, fail closed) ──────────

  async search(opts: {
    agentSlug: string;
    query?: string;
    limit?: number;
    filters?: SearchFilters;
  }): Promise<{ hits: ProjectSearchHit[] }> {
    await this.ensureReady();
    const projectIds = await memberProjectIds(this.db, opts.agentSlug);
    if (projectIds.length === 0) return { hits: [] };
    return this.searchIn(projectIds, opts);
  }

  /** Any member's read of what changed in one of its Projects
   * (`project_history`); see `pageActivityIn`. */
  async pageActivity(opts: {
    agentSlug: string;
    projectId?: string;
    since: Date;
    until: Date;
    path?: string;
    rev?: string;
    limit?: number;
  }): Promise<PageActivity> {
    await this.ensureReady();
    const projectId = await this.resolveReadableProject(opts.agentSlug, opts.projectId);
    return this.pageActivityIn(projectId, opts);
  }

  /**
   * Any member's read of one Page (`project_read`), with the hash its next
   * write needs. A Table is refused here rather than returned as its index doc:
   * a Table has no text to read, and its rows are `table_query`'s.
   */
  async readPage(opts: {
    source?: boolean;
    agentSlug: string;
    path: string;
    projectId?: string;
  }): Promise<ProjectReadResult> {
    await this.ensureReady();
    const projectId = await this.resolveReadableProject(opts.agentSlug, opts.projectId);
    if (opts.path.startsWith(DB_TABLE_DOC_PREFIX)) {
      throw new Error("That is a Table, not a Page. Read its rows with `table_query`.");
    }
    if (!isPageFile(opts.path)) {
      throw new Error("That is not a Page. Pages are `pages/*.html` or legacy `.md` files. Open other files with your file tools.");
    }
    const page = await this.readIn(projectId, opts.path, !opts.source);
    if (!page || page.hash === null) throw new Error(`no Page at ${opts.path} in this Project`);
    return page;
  }

  /**
   * What goes into the context of a turn inside a Project (brief.ts). Null for
   * an agent that isn't a member, whatever the turn says: membership is what
   * lets it read these Pages at all, and a brief must never widen that.
   */
  async projectBrief(opts: { agentSlug: string; projectId: string }): Promise<string | null> {
    await this.ensureReady();
    const ids = await memberProjectIds(this.db, opts.agentSlug);
    if (!ids.includes(opts.projectId)) return null;
    await this.reconcile(opts.projectId);

    const nodesResult = await this.db.execute({
      sql: `SELECT path, title, frontmatter, updated_at FROM knowledge_nodes
             WHERE project_id = ? AND path NOT LIKE '~%/%' ORDER BY path`,
      args: [opts.projectId],
    });
    const rowsResult = await this.db.execute({
      sql: `SELECT substr(path, 2, instr(path, '/') - 2) AS table_id, COUNT(*) AS n
              FROM knowledge_nodes
             WHERE project_id = ? AND path LIKE '~%/%' GROUP BY table_id`,
      args: [opts.projectId],
    });
    const rowCounts = new Map(rowsResult.rows.map((row) => [String(row.table_id), Number(row.n)]));

    const pages: BriefNode[] = [];
    const tables: BriefTable[] = [];
    for (const row of nodesResult.rows) {
      const path = String(row.path);
      const title = row.title == null ? path : String(row.title);
      if (path.startsWith(DB_TABLE_DOC_PREFIX)) {
        const id = path.slice(DB_TABLE_DOC_PREFIX.length);
        tables.push({ id, title, rows: rowCounts.get(id) ?? 0 });
        continue;
      }
      pages.push({
        path,
        title,
        frontmatter: parseJsonObject(row.frontmatter),
        updatedAt: row.updated_at == null ? null : String(row.updated_at),
      });
    }

    const pinned: { path: string; title: string; body: string }[] = [];
    for (const page of orderPinned(pages).slice(0, MAX_PINNED_READS)) {
      const raw = await this.readPageFile(opts.projectId, page.path).catch(() => null);
      if (raw !== null) pinned.push({ path: page.path, title: page.title, body: parseOkfFile(page.path, raw).body });
    }
    return renderProjectBrief({ projectId: opts.projectId, pinned, pages, tables });
  }

  /** Contributor+ write of a Page by an agent (§9 `project_upsert`). */
  async upsertPage(opts: {
    agentSlug: string;
    path: string;
    frontmatter: Record<string, unknown>;
    body: string;
    projectId?: string;
    expectedHash?: string | null;
  }): Promise<WriteResult & { projectId: string }> {
    await this.ensureReady();
    // The resolved id rides back out: `project_id` is optional on the way in
    // (a one-Project agent omits it), so without this the caller cannot say
    // WHERE it just filed — nor build a link to the Page it wrote.
    const projectId = await this.resolveWritableProject(opts.agentSlug, opts.projectId);
    // An agent replacing a Page it hasn't read loses whatever was there, and
    // nobody is told. People's saves carry a hash from the editor; this holds
    // agents to the same bargain. No hash means "I expect to create it".
    if (opts.expectedHash === undefined) {
      const existing = await this.currentHash(projectId, opts.path);
      if (existing !== null) {
        throw new ProjectWriteConflictError(
          `${opts.path} already exists, so replacing it needs \`expected_hash\`. Read it with \`project_read\` and pass the hash it returns. To change only part of it use \`project_edit\`; to add one fact use \`project_note\`.`,
          existing,
        );
      }
    }
    const result = await this.upsertPageIn(projectId, {
      path: opts.path,
      frontmatter: opts.frontmatter,
      body: opts.body,
      // Null, not undefined: the check above is off the write chain, so a Page
      // created in the gap must still conflict here rather than be overwritten.
      expectedHash: opts.expectedHash ?? null,
      actor: opts.agentSlug,
      actorKind: "agent",
    });
    return { ...result, projectId };
  }

  /** Contributor+ change to part of a Page by an agent (`project_edit`). */
  async editPage(opts: {
    agentSlug: string;
    path: string;
    expectedHash: string;
    projectId?: string;
    oldText?: string;
    newText?: string;
    section?: string;
    frontmatter?: Record<string, unknown>;
  }): Promise<WriteResult & { projectId: string }> {
    await this.ensureReady();
    const projectId = await this.resolveWritableProject(opts.agentSlug, opts.projectId);
    const result = await this.editPageIn(projectId, {
      path: opts.path,
      expectedHash: opts.expectedHash,
      oldText: opts.oldText,
      newText: opts.newText,
      section: opts.section,
      frontmatter: opts.frontmatter,
      actor: opts.agentSlug,
      actorKind: "agent",
    });
    return { ...result, projectId };
  }

  /**
   * Contributor+ note on a Page by an agent (`project_note`). The line is signed
   * with the agent's name, because people read it; the version keeps the slug,
   * because that is what stays the same when the agent is renamed.
   */
  async addNote(opts: {
    agentSlug: string;
    agentName?: string | null;
    path: string;
    text: string;
    heading?: string;
    projectId?: string;
  }): Promise<WriteResult & { projectId: string }> {
    await this.ensureReady();
    const projectId = await this.resolveWritableProject(opts.agentSlug, opts.projectId);
    const result = await this.addNoteIn(projectId, {
      path: opts.path,
      text: opts.text,
      heading: opts.heading,
      author: opts.agentName?.replace(/\s+/g, " ").trim() || opts.agentSlug,
      actor: opts.agentSlug,
      actorKind: "agent",
    });
    return { ...result, projectId };
  }

  /** Contributor+ delete of a Page by an agent (§9 `project_delete`). */
  async deletePage(opts: { agentSlug: string; path: string; projectId?: string }): Promise<void> {
    await this.ensureReady();
    const projectId = await this.resolveWritableProject(opts.agentSlug, opts.projectId);
    return this.deletePageIn(projectId, {
      path: opts.path,
      actor: opts.agentSlug,
      actorKind: "agent",
    });
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private async resolveReadableProject(agentSlug: string, projectId?: string): Promise<string> {
    const ids = await memberProjectIds(this.db, agentSlug);
    if (projectId) {
      if (!ids.includes(projectId)) throw new Error("not a member of that Project");
      return projectId;
    }
    if (ids.length === 1 && ids[0]) return ids[0];
    throw new Error(
      ids.length === 0
        ? "you are not a member of any Project"
        : "you belong to multiple Projects — pass project_id",
    );
  }

  private async resolveWritableProject(
    agentSlug: string,
    projectId?: string,
  ): Promise<string> {
    const pid = await this.resolveProjectId(agentSlug, projectId);
    if (!pid) throw new Error("no matching Project for this agent");
    if (!(await canWriteProject(this.db, agentSlug, pid))) {
      throw new Error("agent is not a contributor on this Project");
    }
    return pid;
  }

  /**
   * The LWW base for `path` (§7.2) — the hash of the FILE, not of the index row.
   *
   * This used to read `knowledge_nodes`, which made the conflict check trust the
   * index over the bundle. The index can lag the bundle whenever something wrote
   * a file outside the write path (agents have the bundle mounted and an ungated
   * shell), and a file with no row then read as *absent*: an upsert carrying
   * `expected_hash: null` — "I expect to create this" — passed the check and
   * overwrote real content, reporting the result as a `create`. Hashing the file
   * makes the check see what is actually on disk, so that write now conflicts.
   * `null` means the file genuinely does not exist, which is also what makes
   * `created` in the WriteResult truthful.
   */
  private async currentHash(projectId: string, path: string): Promise<string | null> {
    const absPath = safeBundlePath(projectBundleDir(this.root, projectId), path);
    if (!absPath) return null;
    try {
      return contentHash(await readFile(absPath, "utf8"));
    } catch {
      return null;
    }
  }

  private async appendEvent(
    projectId: string,
    event: { actor: string; actorKind: "user" | "agent"; verb: string; path: string },
  ): Promise<void> {
    const seqRes = await this.db.execute({
      sql: `SELECT coalesce(max(seq), 0) + 1 AS seq FROM knowledge_events WHERE project_id = ?`,
      args: [projectId],
    });
    const seq = Number(seqRes.rows[0]?.seq ?? 1);
    await this.db.execute({
      sql: `INSERT INTO knowledge_events (project_id, seq, actor, actor_kind, verb, path, at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [projectId, seq, event.actor, event.actorKind, event.verb, event.path, new Date().toISOString()],
    });
  }

  /** Render `log.md` from `knowledge_events` (§7.2: the file is generated, never
   * parsed; the structured table is the source of truth for the activity feed). */
  private async renderLog(projectId: string): Promise<void> {
    const res = await this.db.execute({
      sql: `SELECT actor, verb, path, at FROM knowledge_events
            WHERE project_id = ? ORDER BY seq DESC`,
      args: [projectId],
    });
    const byDate = new Map<string, string[]>();
    for (const row of res.rows) {
      const at = String(row.at ?? "");
      const date = at.slice(0, 10) || "unknown";
      const line = `- ${String(row.actor ?? "?")}: ${String(row.verb ?? "")} \`${String(row.path ?? "")}\``;
      const bucket = byDate.get(date) ?? [];
      bucket.push(line);
      byDate.set(date, bucket);
    }
    const sections = [...byDate.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([date, lines]) => `## ${date}\n\n${lines.join("\n")}`);
    const markdown = `# Change history\n\n${sections.join("\n\n")}\n`;

    const absPath = safeBundlePath(projectBundleDir(this.root, projectId), "log.md");
    if (absPath) await writeFile(absPath, markdown, "utf8");
  }

  private async resolveProjectId(
    agentSlug: string,
    projectId?: string,
  ): Promise<string | null> {
    const ids = await memberProjectIds(this.db, agentSlug);
    if (projectId) return ids.includes(projectId) ? projectId : null;
    return ids.length === 1 ? (ids[0] ?? null) : null;
  }

  private async edges(
    projectId: string,
    path: string,
    direction: "outgoing" | "incoming",
  ): Promise<ProjectEdge[]> {
    const column = direction === "outgoing" ? "from_path" : "to_path";
    const other = direction === "outgoing" ? "to_path" : "from_path";
    const result = await this.db.execute({
      sql: `SELECT e.${other} AS path, e.rel AS rel, n.title AS title, n.type AS type
            FROM knowledge_edges e
            LEFT JOIN knowledge_nodes n
              ON n.project_id = e.project_id AND n.path = e.${other}
            WHERE e.project_id = ? AND e.${column} = ?`,
      args: [projectId, path],
    });
    return result.rows.map((row) => ({
      path: String(row.path),
      rel: String(row.rel),
      title: row.title != null ? String(row.title) : String(row.path),
      type: row.type != null ? String(row.type) : "Document",
    }));
  }

  private async enrich(hits: SearchHit[]): Promise<ProjectSearchHit[]> {
    if (hits.length === 0) return [];
    const conditions = hits.map(() => "(project_id = ? AND path = ?)").join(" OR ");
    const args = hits.flatMap((h) => [h.projectId, h.path]);
    const result = await this.db.execute({
      sql: `SELECT project_id, path, title, type FROM knowledge_nodes WHERE ${conditions}`,
      args,
    });
    const meta = new Map<string, { title: string; type: string }>();
    for (const row of result.rows) {
      meta.set(`${String(row.project_id)} ${String(row.path)}`, {
        title: row.title != null ? String(row.title) : String(row.path),
        type: row.type != null ? String(row.type) : "Document",
      });
    }
    return hits.map((hit) => {
      const info = meta.get(`${hit.projectId} ${hit.path}`);
      return { ...hit, title: info?.title ?? hit.path, type: info?.type ?? "Document" };
    });
  }
}
