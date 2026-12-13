// Client-side shapes for the Projects UI. These mirror the control-plane route
// responses in src/app/api/projects/** — keep them in sync with those handlers
// (the server is the source of truth).

export type ProjectRole = "viewer" | "contributor" | "owner";

export type ProjectRow = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  always_on: boolean;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ProjectSummary = ProjectRow & {
  /** People and agents together. */
  member_count: number;
  agent_count: number;
  /** The first agents added to the project, at most eight. `agent_count` is
   * how many there are in all. */
  agent_slugs: string[];
  /** The caller's own role on the project. */
  role: ProjectRole;
  ticket_count: number;
  /** Created by the caller — the sidebar groups the list into My / Shared. */
  is_mine?: boolean;
};

export type ProjectDetail = {
  project: ProjectRow;
  role: ProjectRole | null;
  can_write: boolean;
  can_manage: boolean;
};

/**
 * Who made a piece of Project content, and when (§4.4). Every field is
 * optional on purpose: a runtime image predating authorship sends none of
 * them, and even a current one has nothing to name for content an agent wrote
 * straight into its bundle — the surfaces render what they were given and stay
 * quiet about the rest.
 */
export type ContentAuthorship = {
  created_at?: string;
  /** The recorded actor: a person's email, or an agent slug. */
  created_by?: string;
  created_by_kind?: "user" | "agent";
};

export type TreeEntry = ContentAuthorship & {
  name: string;
  path: string;
  kind: "dir" | "file";
  type?: string;
  title?: string;
  /** File mtime — when the bytes last changed. */
  updated_at?: string;
  /**
   * The page's opening prose as plain text, for the preview under a card's
   * title. Absent on a directory, on a page with no prose to show, and on
   * every page of a runtime older than the release that added it — so a
   * surface must render without it, not around it.
   */
  excerpt?: string;
  /**
   * The page's declared `page_layout.format`, raw — read it through
   * `parsePageFormat`. Absent on a flowing page and on every page of a runtime
   * older than the release that added it; both render as a flowing page.
   */
  format?: string;
  children?: TreeEntry[];
};

/** A SQLite-backed database Table (structured data — not an OKF collection). */
export type DbTableRef = ContentAuthorship & {
  id: string;
  title: string;
  row_count?: number;
  /** Schema or rows, whichever changed last (list responses only). */
  updated_at?: string;
};

export type DbTable = ContentAuthorship & {
  id: string;
  title: string;
  fields: CollectionColumn[];
  /** Present on the list response (`GET /tables`), absent on a single fetch. */
  row_count?: number;
  /** Schema or rows, whichever changed last (list responses only). */
  updated_at?: string;
};

export type DbRow = ContentAuthorship & {
  id: string;
  cells: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  /** Who last changed the row (§4.4). Attribution only — the row remembers who
   * touched it last, not what they changed. */
  updated_by?: string;
  updated_by_kind?: "user" | "agent";
};

/** Result of a read-only SQL query over the Tables DB (`POST tables-query`). */
export type DbQueryResult = {
  columns: string[];
  rows: unknown[][];
};

export type ProjectTree = {
  project_id: string;
  entries: TreeEntry[];
  /** Database Tables — outside the file bundle, listed by the runtime. Absent
   * on runtimes older than the tables surface. */
  tables?: DbTableRef[];
};

/** One asset in the bundle (`GET /api/projects/[id]/assets`, §4.3). */
export type ProjectAssetItem = ContentAuthorship & {
  path: string;
  size: number;
  updated_at: string;
};

export type ProjectAssetList = {
  project_id: string;
  assets: ProjectAssetItem[];
  /**
   * True when the listing was cut short. Only a tenant on a runtime older than
   * 0.65.0 can say so — the cap is gone from the listing itself — but the flag
   * stays until every runtime has rolled forward, and the tab keeps telling
   * the reader when it is showing an incomplete set.
   */
  truncated?: boolean;
};

export type ProjectEdge = { path: string; rel: string; title: string; type: string };

export type ProjectPage = {
  sheets?: { id: string; title: string; orientation: "portrait" | "landscape" }[];
  project_id: string;
  path: string;
  type: string;
  title: string;
  /** Current content hash — sent back as the LWW base when saving (§7.2). */
  hash: string | null;
  frontmatter: Record<string, unknown>;
  body: string;
  outgoing: ProjectEdge[];
  incoming: ProjectEdge[];
};

export type WriteResult = { path: string; hash: string; created: boolean };

/** One version of a Page (docs/project-page-history.md): a sitting of saves by
 * one person or agent. `system` is the baseline history started from. */
export type PageVersion = {
  rev: string;
  actor: string;
  actor_kind: "user" | "agent" | "system";
  verb: "create" | "update" | "delete" | "restore" | "adopt" | "baseline";
  started_at: string;
  at: string;
  additions: number;
  deletions: number;
  restored_from?: string;
};

export type PageHistoryResponse = {
  path: string;
  versions: PageVersion[];
  /** The agent computer predates page history. */
  unsupported?: boolean;
};

export type PageVersionContent = { frontmatter: Record<string, unknown>; body: string };

export type PageVersionDetail = {
  path: string;
  version: PageVersion;
  /** null when the page did not exist at this version (a delete). */
  page: PageVersionContent | null;
  previous: { rev: string; page: PageVersionContent | null } | null;
};

export type PageBlameResponse = {
  path: string;
  lines: { text: string; rev: string }[];
  versions: Record<string, PageVersion>;
  unsupported?: boolean;
};

export type CollectionColumn = {
  name: string;
  type: string;
  description?: string;
  options?: string[];
};

export type ProjectMember = {
  id: string;
  project_id: string;
  tenant_id: string;
  member_kind: "user" | "agent";
  user_id: string | null;
  agent_slug: string | null;
  role: ProjectRole;
  member_key: string;
  created_at: string;
  /** Display name — the person's name/email, or the agent's name. */
  label: string | null;
  /** Secondary identity line: email for people, the slug for agents. */
  sublabel?: string | null;
  avatar_url?: string | null;
  /** True when the agent this membership points at no longer exists. */
  missing?: boolean;
  /**
   * Agent rows only: whose agent this is. A seeded roster gives every member
   * an identically named Agent Manager and Project Manager, so the slug hash
   * is the only thing telling two apart — and nobody reads hashes. Null when
   * the agent has no owner on record.
   */
  owner?: { userId: string; name: string | null; avatarUrl: string | null } | null;
  /** Agent rows only: runnable by the workspace (not one person's private agent). */
  shared?: boolean;
};

export type ProjectSearchResult = {
  project_id: string;
  path: string;
  title: string;
  type: string;
  /** Relevance (more negative = better); null on filter-only listings. */
  score: number | null;
  snippet?: string;
  context?: string;
};

export type ProjectSearchResponse = { results: ProjectSearchResult[] };

/** The project knowledge graph (`GET /api/projects/[id]/graph`). Node paths:
 * bundle pages, `~<tableId>` Table docs, `~<tableId>/<rowId>` Row docs. */
export type ProjectGraphNode = {
  path: string;
  type: string | null;
  title: string;
  /** Reaches agents on every turn inside this Project. Absent from older agent computers. */
  pinned?: boolean;
};

export type ProjectGraphEdge = { from: string; to: string; rel: string };

export type ProjectGraph = {
  project_id: string;
  nodes: ProjectGraphNode[];
  edges: ProjectGraphEdge[];
  truncated: { nodes: boolean; edges: boolean };
  totals: { nodes: number; edges: number };
};
