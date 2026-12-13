/**
 * The project knowledge graph read model: every node (Pages, database Tables,
 * table Rows) and edge (markdown links, frontmatter relations, page→Table
 * embeds) in one payload for the graph view. Nodes and stored edges come
 * straight from `knowledge_nodes` / `knowledge_edges` (schema.ts) — this
 * module holds the pure parts: caps and the row→table edges that are never
 * stored because they are fully derivable from the row-doc path shape.
 */

import { DB_TABLE_DOC_PREFIX } from "./tables-index.js";

export type GraphNode = {
  path: string;
  type: string | null;
  title: string;
  /** Reaches agents on every turn inside this Project (brief.ts). Absent = no. */
  pinned?: true;
};

export type GraphEdge = {
  from: string;
  to: string;
  rel: string;
};

export type ProjectGraphResult = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: { nodes: boolean; edges: boolean };
  totals: { nodes: number; edges: number };
};

/** Caps keep the payload renderable: drawing degrades well past this, the
 * network transfer doesn't. Truncation is flagged, never silent. */
export const MAX_GRAPH_NODES = 2000;
export const MAX_GRAPH_EDGES = 8000;

/** A row doc's path is `~<tableId>/<rowId>`; its table doc is `~<tableId>`.
 * Bundle paths can't start with `~` (slugify strips it), so the shape is
 * unambiguous. */
export function rowDocTablePath(path: string): string | null {
  if (!path.startsWith(DB_TABLE_DOC_PREFIX)) return null;
  const slash = path.indexOf("/");
  return slash > DB_TABLE_DOC_PREFIX.length ? path.slice(0, slash) : null;
}

/** Derive the row→table containment edges (rel `"row"`) for every row-doc
 * path whose table doc is also present. Never stored — always consistent. */
export function synthesizeRowEdges(paths: ReadonlySet<string>): GraphEdge[] {
  const edges: GraphEdge[] = [];
  for (const path of paths) {
    const tablePath = rowDocTablePath(path);
    if (tablePath && paths.has(tablePath)) {
      edges.push({ from: path, to: tablePath, rel: "row" });
    }
  }
  return edges;
}
