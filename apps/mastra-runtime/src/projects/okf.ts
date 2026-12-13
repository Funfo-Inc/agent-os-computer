/**
 * Open Knowledge Format (OKF) parsing for the Projects indexer.
 *
 * A Project bundle holds HTML Pages and older Markdown with YAML frontmatter
 * (docs/architecture/projects.md §4). This module turns one file into the
 * pieces the indexer needs — typed frontmatter, a title, the searchable text of
 * each field, the relationship edges (links, Table subscriptions and relations),
 * — plus a walker that
 * enumerates a bundle's files. It does no I/O beyond `walkBundle`; everything
 * else is pure over a file's raw text so it is trivially testable.
 */

import { readdir, readFile } from "node:fs/promises";
import { posix as pathPosix, join, sep } from "node:path";
import YAML from "yaml";
import { isHtmlPage, isPageFile, parseHtmlPage } from "./html-page.js";

/** Reserved OKF files that are exempt from the `type` frontmatter requirement. */
export const RESERVED_FILES = new Set(["index.md", "log.md"]);

/** True when a bundle-relative path names a reserved OKF file. These are
 * generated infrastructure, not content: the write path never indexes them, so
 * neither may the bundle re-walk or the reconcile pass — otherwise `log.md`
 * (which lists every actor and every path in the Project) enters the FTS table
 * and matches nearly every query. */
export function isReservedBundlePath(path: string): boolean {
  return RESERVED_FILES.has(path.split("/").pop() ?? "");
}

export type OkfEdge = {
  /** Bundle-relative path of the file the link/relation is declared in. */
  fromPath: string;
  /** Bundle-relative path the link/relation points at. */
  toPath: string;
  /** `link` for a Markdown link, or the declared `rel` for a `relations:` entry. */
  rel: string;
};

export type ParsedOkfFile = {
  /** Bundle-relative path, POSIX separators (e.g. `customers/acme.md`). */
  path: string;
  /** The exact original file text (source of truth for the content hash). */
  raw: string;
  html?: ReturnType<typeof parseHtmlPage>;
  /** Declared `type` (e.g. `Page`, `Customer`, `Collection`), or a fallback. */
  type: string;
  /** Whether this is a reserved file (`index.md` / `log.md`). */
  reserved: boolean;
  title: string;
  tags: string[];
  /** Raw parsed frontmatter object (empty for reserved / frontmatter-less files). */
  frontmatter: Record<string, unknown>;
  /** Searchable text of the frontmatter *values* (title/tags excluded — own columns). */
  frontmatterText: string;
  /** Markdown body with the frontmatter block stripped. */
  body: string;
  edges: OkfEdge[];
};

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const MARKDOWN_LINK_RE = /\[[^\]]*\]\(([^)\s]+)\)/g;
const FIRST_HEADING_RE = /^#{1,6}\s+(.+)$/m;

/** Split raw file text into `{ frontmatter, body }`. Files without a leading
 * `---` block (the reserved `index.md` / `log.md`) yield an empty frontmatter. */
export function splitFrontmatter(raw: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  const match = FRONTMATTER_RE.exec(raw);
  if (!match) return { frontmatter: {}, body: raw };
  const yamlText = match[1] ?? "";
  const body = raw.slice(match[0].length);
  let parsed: unknown;
  try {
    parsed = YAML.parse(yamlText);
  } catch {
    // Malformed frontmatter should not sink the whole index — treat the file as
    // body-only and let it still be found by its prose.
    return { frontmatter: {}, body: raw };
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return { frontmatter: parsed as Record<string, unknown>, body };
  }
  return { frontmatter: {}, body };
}

/** Collect the searchable scalar leaves of a frontmatter object into one string.
 * Booleans are dropped (noise); `title`/`tags` are excluded at the top level
 * because they are indexed as their own weighted FTS columns. */
function collectFrontmatterText(value: unknown, out: string[], topKey?: string): void {
  if (topKey === "title" || topKey === "tags") return;
  if (value == null) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) out.push(trimmed);
    return;
  }
  if (typeof value === "number") {
    out.push(String(value));
    return;
  }
  if (typeof value === "boolean") return;
  if (Array.isArray(value)) {
    for (const item of value) collectFrontmatterText(item, out);
    return;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value)) collectFrontmatterText(item, out);
  }
}

/** Normalize a bundle-relative link target: resolve it against the source
 * file's directory and strip any `#anchor`. Returns `null` for external links
 * (absolute URLs, `mailto:`, site-absolute paths) and targets outside the Page namespace. */
function resolveLinkTarget(fromPath: string, rawTarget: string): string | null {
  const target = rawTarget.split("#")[0]?.trim();
  if (!target) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return null; // http:, mailto:, etc.
  if (target.startsWith("/")) return null; // site-absolute, not bundle-relative
  const fromDir = pathPosix.dirname(fromPath);
  const resolved = pathPosix.normalize(pathPosix.join(fromDir, target));
  if (!isPageFile(resolved) || resolved.startsWith("..")) return null; // escapes the bundle
  return resolved;
}

/** Database-Table doc paths are `~<id>` — keep in sync with
 * `DB_TABLE_DOC_PREFIX` in tables-index.ts (importing it here would cycle
 * through tables.js → store.js → okf.js). */
const DB_TABLE_DOC_PREFIX = "~";

/** A `[label](table:<id>)` link is a page's database-Table embed. Returns the
 * table id, or null when the target is any other scheme/shape. */
function resolveTableEmbed(rawTarget: string): string | null {
  const match = /^table:([^/#?\s]+)$/i.exec(rawTarget.trim());
  return match?.[1] ?? null;
}

/** Extract relationship edges from Markdown links in the body and from a
 * `relations: [{ rel, target }]` frontmatter block (§4.2). */
function extractEdges(
  path: string,
  body: string,
  frontmatter: Record<string, unknown>,
  htmlLinks?: string[],
): OkfEdge[] {
  const edges: OkfEdge[] = [];
  const seen = new Set<string>();
  const add = (toPath: string, rel: string) => {
    const key = `${toPath}\0${rel}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ fromPath: path, toPath, rel });
  };

  const targets = htmlLinks ?? Array.from(body.matchAll(MARKDOWN_LINK_RE), match => match[1]);
  for (const target of targets) {
    if (!target) continue;
    // Table embeds first: `table:` would otherwise be rejected as an external
    // scheme. The edge targets the Table's search-doc node (`~<id>`), which
    // tables-index.ts maintains — backlinks and the graph resolve against it.
    const tableId = resolveTableEmbed(target);
    if (tableId) {
      add(`${DB_TABLE_DOC_PREFIX}${tableId}`, "embed");
      continue;
    }
    const resolved = resolveLinkTarget(path, target);
    if (resolved) add(resolved, "link");
  }

  if (htmlLinks && Array.isArray(frontmatter.tables)) {
    for (const id of frontmatter.tables) {
      if (typeof id === "string" && resolveTableEmbed("table:" + id)) add(DB_TABLE_DOC_PREFIX + id, "embed");
    }
  }
  const relations = frontmatter.relations;
  if (Array.isArray(relations)) {
    for (const entry of relations) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.target !== "string") continue;
      const resolved = resolveLinkTarget(path, rec.target);
      if (!resolved) continue;
      const rel = typeof rec.rel === "string" && rec.rel.trim() ? rec.rel.trim() : "related";
      add(resolved, rel);
    }
  }

  return edges;
}

/** Parse one OKF file's raw text into the indexer's working shape. `path` is
 * the bundle-relative POSIX path. */
export function parseOkfFile(path: string, raw: string): ParsedOkfFile {
  const html = isHtmlPage(path) ? parseHtmlPage(raw) : undefined;
  const { frontmatter, body } = html ?? splitFrontmatter(raw);
  const reserved = RESERVED_FILES.has(pathPosix.basename(path));

  const declaredType = typeof frontmatter.type === "string" ? frontmatter.type.trim() : "";
  const type = declaredType || (reserved ? pathPosix.basename(path, ".md") : "Document");

  const frontmatterTitle =
    typeof frontmatter.title === "string" ? frontmatter.title.trim() : "";
  const firstHeading = FIRST_HEADING_RE.exec(body)?.[1]?.trim() ?? "";
  const title = frontmatterTitle || firstHeading || pathPosix.basename(path).replace(/\.(md|html?)$/i, "");

  const tags = Array.isArray(frontmatter.tags)
    ? frontmatter.tags.filter((t): t is string => typeof t === "string").map((t) => t.trim())
    : [];

  const frontmatterParts: string[] = [];
  for (const [key, value] of Object.entries(frontmatter)) {
    collectFrontmatterText(value, frontmatterParts, key);
  }

  return {
    path,
    raw,
    type,
    reserved,
    title,
    tags,
    frontmatter,
    frontmatterText: frontmatterParts.join(" "),
    body,
    ...(html ? { html } : {}),
    edges: extractEdges(path, body, frontmatter, html?.links),
  };
}

/** Recursively enumerate **every** file in a bundle, returning bundle-relative
 * POSIX paths. Hidden entries (`.editor`, `.git`, …) are skipped. Most callers
 * want `walkBundle`; `reconcile` takes the whole listing so a single traversal
 * covers Pages and assets alike. */
export async function walkBundleFiles(bundleDir: string): Promise<string[]> {
  const results: string[] = [];
  const walk = async (absDir: string, relDir: string): Promise<void> => {
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(join(absDir, entry.name), relPath);
      } else if (entry.isFile()) {
        results.push(relPath);
      }
    }
  };
  await walk(bundleDir, "");
  // `relPath` is already POSIX because we join with "/"; normalize any stray
  // platform separators just in case a name contained one.
  return results.map((p) => p.split(sep).join("/")).sort();
}

/** Page files in a bundle, bundle-relative and POSIX. */
export async function walkBundle(bundleDir: string): Promise<string[]> {
  const files = await walkBundleFiles(bundleDir);
  return files.filter(isPageFile);
}

/** Read + parse every file in a bundle. */
export async function parseBundle(bundleDir: string): Promise<ParsedOkfFile[]> {
  const paths = await walkBundle(bundleDir);
  const parsed: ParsedOkfFile[] = [];
  for (const relPath of paths) {
    const raw = await readFile(join(bundleDir, relPath.split("/").join(sep)), "utf8");
    parsed.push(parseOkfFile(relPath, raw));
  }
  return parsed;
}
