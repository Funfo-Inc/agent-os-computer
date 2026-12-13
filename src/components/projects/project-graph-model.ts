import { INTRO_PAGE_PATH } from "@/lib/projects/intro-page";

import { DB_TABLE_PATH_PREFIX } from "./project-paths";
import type { ProjectGraphEdge, ProjectGraphNode } from "./types";

/**
 * The graph's shape, derived from what the runtime already returns: where each
 * thing sits (its path says), and what links to what (the edges say). Folders
 * aren't in the payload, so they are made up here from the paths; a Page named
 * like a folder (`pages/customers.md` beside `pages/customers/`) stands for that
 * folder, the way pages nest elsewhere. Pure, so the layout can be tested
 * without a browser.
 */

export const GRAPH_ROOT_ID = "project:root";

/** How many branch colors exist (`--graph-branch-1` … in globals.css). Past this
 * a branch stays neutral rather than repeating a hue that already means another
 * branch; its position and name still identify it. */
export const GRAPH_SLOT_COUNT = 6;

export type GraphEntityKind = "project" | "folder" | "page" | "table" | "row";

export type GraphEntity = {
  id: string;
  /** The index path to open it by. Null for the Project itself and for folders. */
  path: string | null;
  kind: GraphEntityKind;
  title: string;
  /** A Page's frontmatter `type`. */
  type: string | null;
  pinned: boolean;
  parentId: string | null;
  childIds: string[];
  /** The Project is 0; what sits directly in it is 1. */
  depth: number;
  descendants: number;
  /** The depth-1 ancestor (or itself), which decides its color. */
  branchId: string | null;
  slot: number | null;
  /** Ids this links to, and ids that link to this. Containment isn't a link. */
  linksOut: string[];
  linksIn: string[];
};

export type GraphModel = {
  root: GraphEntity;
  byId: ReadonlyMap<string, GraphEntity>;
};

function kindOf(path: string): GraphEntityKind {
  if (!path.startsWith(DB_TABLE_PATH_PREFIX)) return "page";
  return path.includes("/") ? "row" : "table";
}

function entity(partial: Pick<GraphEntity, "id" | "path" | "kind" | "title"> & Partial<GraphEntity>): GraphEntity {
  return {
    type: null,
    pinned: false,
    parentId: null,
    childIds: [],
    depth: 0,
    descendants: 0,
    branchId: null,
    slot: null,
    linksOut: [],
    linksIn: [],
    ...partial,
  };
}

/** Intro first, then Pages and folders by name, then Tables, then rows. */
function sortRank(item: GraphEntity): number {
  if (item.path === INTRO_PAGE_PATH) return 0;
  if (item.kind === "table") return 2;
  if (item.kind === "row") return 3;
  return 1;
}

function hashId(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Give each branch that is more than one thing a color by its own id, so that
 * adding a branch doesn't repaint the others. A small Project colors every
 * branch; a big one colors those with something under them, and only as many as
 * there are colors. Tables count even with their rows hidden, so the "Show rows"
 * switch can't shift anyone's color.
 */
function assignSlots(branches: readonly GraphEntity[]): void {
  const small = branches.length <= GRAPH_SLOT_COUNT;
  const taken = new Set<number>();
  const colored = branches
    .filter((branch) => small || branch.childIds.length > 0 || branch.kind === "table" || branch.kind === "folder")
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const branch of colored) {
    if (taken.size === GRAPH_SLOT_COUNT) break;
    let slot = hashId(branch.id) % GRAPH_SLOT_COUNT;
    while (taken.has(slot)) slot = (slot + 1) % GRAPH_SLOT_COUNT;
    taken.add(slot);
    branch.slot = slot;
  }
}

export function buildGraphModel(
  nodes: readonly ProjectGraphNode[],
  edges: readonly ProjectGraphEdge[],
  projectName: string,
): GraphModel {
  const root = entity({ id: GRAPH_ROOT_ID, path: null, kind: "project", title: projectName });
  const byId = new Map<string, GraphEntity>([[root.id, root]]);
  for (const node of nodes) {
    const kind = kindOf(node.path);
    byId.set(
      node.path,
      entity({
        id: node.path,
        path: node.path,
        kind,
        title: node.title || node.path,
        type: kind === "page" ? node.type : null,
        pinned: node.pinned === true,
      }),
    );
  }

  const folderFor = (segments: readonly string[]): GraphEntity => {
    const key = segments.join("/");
    const owner = byId.get(`${key}.md`);
    if (owner) return owner;
    const id = `folder:${key}`;
    const existing = byId.get(id);
    if (existing) return existing;
    const folder = entity({ id, path: null, kind: "folder", title: segments.at(-1) ?? key });
    byId.set(id, folder);
    return folder;
  };

  const attach = (child: GraphEntity, parent: GraphEntity) => {
    if (child.parentId !== null) return;
    child.parentId = parent.id;
    parent.childIds.push(child.id);
  };

  // A snapshot: folders are added to the map as paths are walked.
  for (const item of [...byId.values()]) {
    if (item === root) continue;
    if (item.kind === "row") {
      const table = byId.get(item.id.slice(0, item.id.indexOf("/")));
      attach(item, table ?? root);
      continue;
    }
    if (item.kind === "table") {
      attach(item, root);
      continue;
    }
    const dirs = item.id.split("/").slice(0, -1);
    // `pages/` holds nearly everything, so it isn't a branch of its own.
    const start = dirs[0] === "pages" ? 1 : 0;
    let parent = root;
    for (let end = start + 1; end <= dirs.length; end += 1) {
      const folder = folderFor(dirs.slice(0, end));
      if (folder !== item) attach(folder, parent);
      parent = folder;
    }
    attach(item, parent);
  }

  const seen = new Set<string>();
  for (const edge of edges) {
    if (edge.rel === "row" || edge.from === edge.to) continue;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const key = `${edge.from}\0${edge.to}`;
    if (!from || !to || seen.has(key)) continue;
    seen.add(key);
    from.linksOut.push(to.id);
    to.linksIn.push(from.id);
  }

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const visit = (item: GraphEntity, depth: number, branchId: string | null): number => {
    item.depth = depth;
    item.branchId = branchId;
    item.childIds.sort((a, b) => {
      const left = byId.get(a)!;
      const right = byId.get(b)!;
      return sortRank(left) - sortRank(right) || collator.compare(left.title, right.title) || a.localeCompare(b);
    });
    item.descendants = item.childIds.reduce(
      (total, id) => total + 1 + visit(byId.get(id)!, depth + 1, branchId ?? id),
      0,
    );
    return item.descendants;
  };
  visit(root, 0, null);

  const branches = root.childIds.map((id) => byId.get(id)!);
  assignSlots(branches);
  for (const item of byId.values()) {
    if (item.branchId && item.branchId !== item.id) item.slot = byId.get(item.branchId)?.slot ?? null;
  }
  return { root, byId };
}

/** Parent, children and link neighbors: what stays lit when this one is active. */
export function neighborhood(model: GraphModel, id: string): Set<string> {
  const item = model.byId.get(id);
  const lit = new Set<string>([id]);
  if (!item) return lit;
  if (item.parentId) lit.add(item.parentId);
  for (const other of [...item.childIds, ...item.linksOut, ...item.linksIn]) lit.add(other);
  return lit;
}

/** The chain from the Project down to this one, for opening the tree to it. */
export function ancestorIds(model: GraphModel, id: string): string[] {
  const chain: string[] = [];
  let current = model.byId.get(id)?.parentId ?? null;
  while (current) {
    chain.push(current);
    current = model.byId.get(current)?.parentId ?? null;
  }
  return chain;
}

function normalizeSearch(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/** Name and path matches for the tree's search box. */
export function searchGraph(model: GraphModel, query: string, limit = 100): GraphEntity[] {
  const wanted = normalizeSearch(query.trim());
  if (!wanted) return [];
  const hits: GraphEntity[] = [];
  for (const item of model.byId.values()) {
    if (item === model.root) continue;
    if (normalizeSearch(`${item.title} ${item.path ?? ""}`).includes(wanted)) hits.push(item);
    if (hits.length >= limit) break;
  }
  return hits;
}
