/**
 * Inline page embeds (projects.md §10.3 "linked view"): a paragraph that is
 * nothing but a `[label](<scheme>:<target>)` link renders as live content
 * inside the page. Agents see an ordinary link line in clean Markdown; humans
 * see the thing itself. Three schemes:
 *
 *  - `table:<id>` — a SQLite-backed database Table, rendered as the live grid.
 *    The page never owns the table's data; it references it.
 *  - `html:<path>` — a static HTML file in the Project bundle, rendered in a
 *    sandboxed iframe (§4.3). Visualization only: the OKF indexer walks `.md`
 *    alone, so an embedded report is never a node, an edge, or a search hit.
 *    An `html:` target may name Tables to feed into the frame —
 *    `html:dash.html?table=<id>` — see "the data bridge" below.
 *  - `video:<drive object id>` — a video file in Drive, rendered as a player.
 *    A video is too big for the bundle (10 MB an asset, on the agent
 *    computer's own disk), so the Page names the file where it already lives.
 *    See "Video embeds" below.
 *
 * (Legacy file-collection dir links are no longer embedded; they render as
 * plain Markdown links.)
 *
 * All survive the BlockNote round-trip because all are just Markdown links —
 * the editor shows a link line, the read view expands it — provided the editor
 * accepts the schemes ({@link isEditorLinkHref}). Its slash menu inserts
 * the same lines (page-slash-menu.tsx).
 */

import { EMBED_THEME_PARAM, parseEmbedScheme, type EmbedScheme } from "@/lib/projects/embed-theme";
import { parseEmbedHeightParam } from "./embed-height";
import type { CollectionColumn, DbRow } from "./types";

export type BodySegment =
  | { kind: "markdown"; text: string }
  /** A SQLite-backed database Table: `[label](table:<id>)`. */
  | { kind: "dbtable"; id: string; label: string }
  /** A bundle-relative HTML visualization:
   * `[label](html:<path>[?table=<id>…][&height=<px>][&theme=light|dark])`.
   * `tables` lists the database Tables the frame asked to be fed (§4.3);
   * `height` is how tall the card opens for everyone (null = the default);
   * `theme` is the scheme someone chose for it (null = follow the page);
   * `line` is the body line the link sits on, so a writer's drag or toggle can
   * rewrite exactly that line ({@link setHtmlEmbedHeight}). */
  | {
      kind: "html";
      path: string;
      label: string;
      tables: string[];
      height: number | null;
      theme: EmbedScheme | null;
      line: number;
    }
  /** A video file in Drive: `[label](video:<drive object id>[?poster=<path>])`.
   * `objectId` is the Drive object; `poster` is a bundle image shown before
   * the video plays (null = the video's own first frame). */
  | { kind: "video"; objectId: string; label: string; poster: string | null };

/** A full line consisting solely of one `[label](target)` link. */
const EMBED_LINE = /^\s*\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

/** Extensions an `html:` embed may point at — the document itself, nothing else.
 * A page that wants to show an image already has Markdown image syntax. */
const HTML_EMBED_EXTENSIONS = [".html", ".htm"];

/** Most Tables one embed may subscribe to — bounds the per-embed fetch fan-out. */
export const HTML_EMBED_MAX_TABLES = 4;

// ---- The data bridge (parent page → sandboxed frame) -----------------------
//
// An `html:` embed runs in an opaque origin: its scripts cannot reach any
// authenticated API, so a report normally shows only the data baked into the
// file. `?table=<id>` on the embed target asks the PAGE VIEW to feed the named
// Table(s) in instead: the view fetches definition + rows with the reader's
// session and posts them into the frame, re-sending whenever the data changes.
// Data flows one way (parent → frame) and carries only rows the reader could
// already see in a `table:` embed — the sandbox model is unchanged.

/** Sent by the framed document (optional) to request data as early as possible:
 * `parent.postMessage({ type: "funfo:embed-ready" }, "*")`. */
export const HTML_EMBED_READY_MESSAGE = "funfo:embed-ready";

/** Posted into the frame with the subscribed Tables' data — on load, on the
 * ready announcement, and again every time the data changes. */
export const HTML_EMBED_DATA_MESSAGE = "funfo:embed-data";

/** One subscribed Table inside a data message. A `title` of `null` means the
 * id resolved to no Table (deleted or mistyped) — `fields`/`rows` are empty. */
export type HtmlEmbedTableData = {
  id: string;
  title: string | null;
  fields: CollectionColumn[];
  rows: DbRow[];
};

export type HtmlEmbedDataMessage = {
  type: typeof HTML_EMBED_DATA_MESSAGE;
  tables: HtmlEmbedTableData[];
};

// ---- The query channel (sandboxed frame → parent → SQL endpoint) -----------
//
// The push above hands a report whole tables. For aggregation ("sum by
// month") or tables past the rows-page cap, the frame may instead ask the
// parent to run read-only SQL: it posts a query message, the parent forwards
// it to the project's `tables-query` endpoint (SELECT-only, enforced
// runtime-side, result rows capped) with the READER's session, and posts the
// result back. Same one-way-trust shape as the push: the frame never gains a
// credential or a network path, and a query can return nothing the reader
// could not already run in the SQL editor.

/** Frame → parent: run read-only SQL over the Project's Tables DB.
 * `{ type: "funfo:embed-query", id, sql, limit? }` — `id` is the frame's own
 * correlation token, echoed back verbatim on the result. */
export const HTML_EMBED_QUERY_MESSAGE = "funfo:embed-query";

/** Parent → frame: one query's outcome — `{ type, id, columns, rows }` on
 * success, `{ type, id, error }` on failure (bad SQL, too many in flight). */
export const HTML_EMBED_RESULT_MESSAGE = "funfo:embed-result";

export type HtmlEmbedResultMessage =
  | {
      type: typeof HTML_EMBED_RESULT_MESSAGE;
      id: string;
      columns: string[];
      rows: unknown[][];
    }
  | { type: typeof HTML_EMBED_RESULT_MESSAGE; id: string; error: string };

/** Longest correlation id / SQL text the parent will accept from a frame —
 * the frame is untrusted, so both are bounded before any work happens. */
const QUERY_ID_MAX_CHARS = 128;
const QUERY_SQL_MAX_CHARS = 8_000;

/**
 * Read a query request out of a frame's message. Everything is untrusted
 * (any script in the sandbox can post anything): accept only a bounded string
 * id, a bounded non-empty `sql`, and an optional positive-integer `limit`
 * (the runtime clamps it to its own cap regardless). Null means "not a query
 * message" or "malformed" — either way the parent ignores it; a report that
 * wants an answer sends a well-formed request.
 */
export function htmlEmbedQueryFromMessage(
  data: unknown,
): { id: string; sql: string; limit?: number } | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const message = data as Record<string, unknown>;
  if (message.type !== HTML_EMBED_QUERY_MESSAGE) return null;
  const { id, sql, limit } = message;
  if (typeof id !== "string" || !id || id.length > QUERY_ID_MAX_CHARS) return null;
  if (typeof sql !== "string" || !sql.trim() || sql.length > QUERY_SQL_MAX_CHARS) return null;
  if (limit === undefined) return { id, sql };
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) return null;
  return { id, sql, limit };
}

/** A table id as it may appear in a `?table=` param — same shape `table:<id>`
 * embeds accept (no separators that could smuggle in another meaning). */
function decodeTableParam(raw: string): string | null {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // keep the raw value — a lone `%` in a hand-written id is not an error
  }
  const id = decoded.trim();
  if (!id || /[/#?\s]/.test(id)) return null;
  return id;
}

/**
 * Validate already-decoded table ids into a subscription list: trimmed,
 * separator-free, deduped, capped at {@link HTML_EMBED_MAX_TABLES}. The shared
 * gate behind every subscription source — an embed target's `?table=` params
 * (via {@link parseHtmlEmbed}) and the standalone asset viewer's URL params.
 */
export function sanitizeEmbedTableIds(ids: Array<string | null | undefined>): string[] {
  const tables: string[] = [];
  for (const raw of ids) {
    const id = raw?.trim();
    if (!id || /[/#?\s]/.test(id)) continue;
    if (!tables.includes(id) && tables.length < HTML_EMBED_MAX_TABLES) tables.push(id);
  }
  return tables;
}

/**
 * Parse an `html:` link target into its bundle-relative path and the Table ids
 * its `?table=` params subscribe to, or null when the target is another scheme
 * or a shape we will not serve. Rejecting here (rather than at fetch time)
 * means a malformed embed degrades to an ordinary Markdown link instead of an
 * iframe pointed at something surprising. Unknown query params and any
 * `#fragment` are ignored; `table=` may repeat (deduped, capped at
 * `HTML_EMBED_MAX_TABLES`).
 */
export function parseHtmlEmbed(
  rawTarget: string,
): { path: string; tables: string[]; height: number | null; theme: EmbedScheme | null } | null {
  const match = /^html:(.+)$/i.exec(rawTarget.trim());
  const raw = match?.[1];
  if (!raw) return null;
  // The anchor never matters; the query may carry `table=` subscriptions. The
  // `./` prefix is a habit agents write — strip it.
  const [beforeFragment = ""] = raw.split("#");
  const [rawPath = "", ...queryParts] = beforeFragment.split("?");
  const path = rawPath.replace(/^\.\//, "");
  if (!path || path.startsWith("/")) return null; // must be bundle-relative
  const segments = path.split("/");
  if (segments.some((segment) => segment === "..")) return null; // no escaping the bundle
  if (!HTML_EMBED_EXTENSIONS.some((ext) => path.toLowerCase().endsWith(ext))) return null;

  const ids: Array<string | null> = [];
  let height: number | null = null;
  let theme: EmbedScheme | null = null;
  const query = queryParts.join("?");
  for (const pair of query.split("&")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const key = pair.slice(0, eq).trim();
    if (key === "table") ids.push(decodeTableParam(pair.slice(eq + 1)));
    // The card's height, shared by everyone who opens the page (embed-height.ts).
    else if (key === "height") height = parseEmbedHeightParam(pair.slice(eq + 1));
    // The scheme someone chose for it, shared the same way (embed-theme.ts).
    else if (key === EMBED_THEME_PARAM) theme = parseEmbedScheme(pair.slice(eq + 1));
  }
  return { path, tables: sanitizeEmbedTableIds(ids), height, theme };
}

/**
 * The same `html:` target with one param set (or, for null, removed) — every
 * other param and the fragment kept byte-for-byte, in place. The card's height
 * and scheme are the ONLY things the read view writes: the label, the path and
 * the `table=` subscriptions someone wrote are not ours to touch.
 */
function withHtmlEmbedParam(rawTarget: string, key: string, value: string | null): string {
  const target = rawTarget.trim();
  const hash = target.indexOf("#");
  const beforeFragment = hash < 0 ? target : target.slice(0, hash);
  const fragment = hash < 0 ? "" : target.slice(hash);
  const q = beforeFragment.indexOf("?");
  const base = q < 0 ? beforeFragment : beforeFragment.slice(0, q);
  const pairs = q < 0 ? [] : beforeFragment.slice(q + 1).split("&").filter(Boolean);
  const kept = pairs.filter((pair) => {
    const eq = pair.indexOf("=");
    return (eq < 0 ? pair : pair.slice(0, eq)).trim() !== key;
  });
  if (value !== null) kept.push(`${key}=${value}`);
  return `${base}${kept.length > 0 ? `?${kept.join("&")}` : ""}${fragment}`;
}

/** The same `html:` target with its `height=` set (or, for null, removed). */
export function withHtmlEmbedHeight(rawTarget: string, height: number | null): string {
  return withHtmlEmbedParam(rawTarget, "height", height === null ? null : String(height));
}

/** The same `html:` target with its `theme=` set (or, for null, removed). */
export function withHtmlEmbedTheme(rawTarget: string, theme: EmbedScheme | null): string {
  return withHtmlEmbedParam(rawTarget, EMBED_THEME_PARAM, theme);
}

/**
 * The body with the `html:` embed on `line` rewritten by `rewrite`, or null
 * when that line is no longer an html embed — the page changed under the
 * reader (an agent's edit, most likely), and a rewrite would land on the wrong
 * line. Everything else in the body is untouched.
 */
function setHtmlEmbedTarget(body: string, line: number, rewrite: (target: string) => string): string | null {
  const lines = body.split("\n");
  const current = lines[line];
  const match = current?.match(EMBED_LINE);
  const target = match?.[2];
  if (!current || !match || !target || !parseHtmlEmbed(target)) return null;
  const next = rewrite(target);
  if (next === target) return body;
  lines[line] = current.replace(`(${target})`, `(${next})`);
  return lines.join("\n");
}

/** The body with the embed on `line` carrying `height` (null removes it). */
export function setHtmlEmbedHeight(body: string, line: number, height: number | null): string | null {
  return setHtmlEmbedTarget(body, line, (target) => withHtmlEmbedHeight(target, height));
}

/** The body with the embed on `line` carrying `theme` (null removes it). */
export function setHtmlEmbedTheme(body: string, line: number, theme: EmbedScheme | null): string | null {
  return setHtmlEmbedTarget(body, line, (target) => withHtmlEmbedTheme(target, theme));
}

/** Bundle-relative path from an `html:` link target (query/anchor stripped),
 * or null when the target will not be served. */
export function htmlEmbedTarget(rawTarget: string): string | null {
  return parseHtmlEmbed(rawTarget)?.path ?? null;
}

// ---- Video embeds ----------------------------------------------------------
//
// `[label](video:<drive object id>)` on a line of its own plays the file in the
// Page. The id is the one an agent already holds: `drive_upload` returns it,
// and an attachment from a chat or a discussion arrives with it.
//
// The bytes stay in Drive. A bundle asset is capped at 10 MB, lives on the
// agent computer's own disk and is read through it on every view, which wakes
// it; a video is tens of megabytes that a player reads in ranges, so it is
// served from cloud storage instead (`/api/chat/attachments/<id>/preview`, the
// same route a `drive:` image uses, which forwards `Range`).
//
// What that route checks is not the file's Drive sharing. It opens a picture
// or a video for a reader who is in a Project with the file's owner, or with
// the agent that made or received it: the Page's own Project, whenever one of
// them is on it. So embedding a video shows it to the Page's readers, exactly
// as embedding a `drive:` image does (lib/chat/attachment-preview-rules.ts).
//
// Publishing the Page publishes the video with it: `/p/<publicId>/videos/<id>`
// serves the Drive objects the published body plays, while it plays them, and
// only if they are videos (`publicVideoTargets` / `publicVideoContentType` in
// public-pages-helpers.ts).

/** A Drive object id as an embed may name it. */
const DRIVE_OBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Parse a `video:` link target into the Drive object it plays and its poster,
 * or null when the target is another scheme or names no Drive object — the
 * line then stays an ordinary Markdown link rather than a player pointed at
 * nothing.
 *
 * `video:drive:<id>` is read the same as `video:<id>`: `drive:<id>` is how an
 * agent already writes a Drive file elsewhere, and an agent never sees the
 * Page it wrote, so the near miss should play rather than fail silently.
 * `?poster=` takes a bundle image path (`assets/cover.png`) and nothing else:
 * it is what a public link's asset route is allowed to serve. Unknown params and any
 * `#fragment` are ignored.
 */
export function parseVideoEmbed(rawTarget: string): { objectId: string; poster: string | null } | null {
  const match = /^video:(.+)$/i.exec(rawTarget.trim());
  const raw = match?.[1];
  if (!raw) return null;
  const [beforeFragment = ""] = raw.split("#");
  const [rawId = "", ...queryParts] = beforeFragment.split("?");
  const objectId = rawId.replace(/^drive:/i, "").toLowerCase();
  if (!DRIVE_OBJECT_ID.test(objectId)) return null;

  let poster: string | null = null;
  for (const pair of queryParts.join("?").split("&")) {
    const eq = pair.indexOf("=");
    if (eq < 0 || pair.slice(0, eq).trim() !== "poster") continue;
    poster = bundleImageTarget(pair.slice(eq + 1));
  }
  return { objectId, poster };
}

/** The extensions BlockNote's Markdown parser reads as a video, not an image
 * (`isVideoUrl` in @blocknote/core, repeated because the read view must not
 * load the editor). The two have to agree: the editor saves a video block as
 * `![name](url)`, and the read view decides from the same url what to draw. */
const VIDEO_URL_EXTENSIONS = ["mp4", "webm", "ogg", "mov", "mkv", "flv", "avi", "wmv", "m4v"];

/**
 * Whether an image src is a video on the web: `![name](https://…/clip.mp4)`,
 * which is how the editor's own Video block saves a pasted address. Only an
 * absolute web address counts — a bundle path or a `drive:` id is an image —
 * and a video kept in Drive is embedded with `video:<id>` instead.
 */
export function isVideoUrl(src: string): boolean {
  const url = src.trim();
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const extension = new URL(url).pathname.split(".").pop()?.toLowerCase() ?? "";
    return VIDEO_URL_EXTENSIONS.includes(extension);
  } catch {
    return false;
  }
}

/** The `video:` target that plays the Drive object `objectId`. */
export function videoEmbedTarget(objectId: string): string | null {
  const id = objectId.trim().toLowerCase();
  return DRIVE_OBJECT_ID.test(id) ? `video:${id}` : null;
}

// ---- Writing embeds from the editor ----------------------------------------
//
// The page editor inserts embeds as ordinary link blocks, so everything below
// exists to make sure what it writes is a line `segmentBody` will expand.

// BlockNote's default link allowlist (`isAllowedUri` in @blocknote/core, not
// exported): web, mail and phone schemes, plus any href that is not a scheme
// at all (relative paths, anchors). Repeated here with the embed schemes
// added, in the same shape, so nothing else it rejects (`javascript:`, …)
// gets in.
const EDITOR_LINK_HREF =
  /^(?:(?:http|https|ftp|ftps|mailto|tel|callto|sms|cid|xmpp|table|html|video):|[^a-z]|[a-z0-9+.-]+(?:[^a-z+.\-:]|$))/i;
// The characters BlockNote strips before it checks.
const LINK_WHITESPACE = /[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g;

/**
 * Whether the page editor keeps a link (BlockNote's `links.isValidLink`).
 * BlockNote checks every link entering the document — the Markdown load, a
 * paste, the export — and by default drops one whose scheme it does not know,
 * keeping only the label. Every `table:` and `html:` embed became plain text
 * the moment its page opened in the editor, and the next keystroke saved it
 * that way. A new embed scheme has to be added here, or it is lost the same way.
 */
export function isEditorLinkHref(href: string | undefined): boolean {
  if (!href) return true;
  return EDITOR_LINK_HREF.test(href.replace(LINK_WHITESPACE, ""));
}

/** An embed's link label: brackets would end the `[label]` early (the line
 * stops being an embed), and a line break would split it. */
export function embedLabel(text: string): string {
  return text.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
}

/** Characters that cannot sit in an embed link target as written: `EMBED_LINE`
 * stops at whitespace and `)`, and `?` / `#` would be read as the query and
 * fragment. */
const UNWRITABLE_TARGET = /[\s()<>?#\\[\]]/;

/**
 * The `html:` target that embeds the app at `path`, subscribed to `tables`
 * (deduped, capped like any subscription), or null when the path cannot be
 * written as one — the editor leaves such an app out rather than insert a
 * line that renders as a bare link.
 */
export function appEmbedTarget(path: string, tables: string[] = []): string | null {
  if (UNWRITABLE_TARGET.test(path)) return null;
  if (parseHtmlEmbed(`html:${path}`)?.path !== path) return null;
  // Runtime table ids are slugs, so they go in as written (readable to the
  // agents who read the page); one that would need escaping is skipped.
  const ids = sanitizeEmbedTableIds(tables).filter((id) => !/[&=%]/.test(id));
  return ids.length === 0 ? `html:${path}` : `html:${path}?${ids.map((id) => `table=${id}`).join("&")}`;
}

/**
 * The Tables an app reads, guessed from its source, for an app someone embeds
 * by hand. A data-fed app shows its loading state until the Page feeds it
 * rows, and the Page only does that for Tables the embed names (`?table=`).
 * An agent that writes one names it in the embed line it writes; a person
 * picking the app from the editor's menu can't be expected to know the ids.
 * The agent almost always wrote them into the app too: `t.id === "sales"`, a
 * query's `table_id = 'sales'`.
 *
 * Only quoted ids count, in the order they first appear — a bare word in the
 * app's prose is not a reference. An app that listens for data but quotes no
 * id gets what the standalone viewer feeds it (project-asset-viewer.tsx): the
 * Project's Tables in list order, up to the cap — so the app shows on the
 * page what it showed in the Apps tab. An app that never listens gets nothing.
 */
export function inferAppTables(source: string, tableIds: string[]): string[] {
  if (!source.includes(HTML_EMBED_DATA_MESSAGE) && !source.includes(HTML_EMBED_QUERY_MESSAGE)) return [];
  const quoted = referencedAppTables(source, tableIds);
  return quoted.length ? quoted : sanitizeEmbedTableIds(tableIds);
}

/** Explicit references in widget code. Downloads must not copy unrelated Tables
 * just because the standalone viewer happens to offer them. */
export function referencedAppTables(source: string, tableIds: string[]): string[] {
  const quoted = tableIds
    .map((id) => {
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return { id, at: source.search(new RegExp(`(["'\`])${escaped}\\1`)) };
    })
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(({ id }) => id);
  return sanitizeEmbedTableIds(quoted);
}

/** Split a page body into markdown runs and embeds. Fenced code blocks are left
 * untouched — a link line inside ``` is code, not an embed. */
export function segmentBody(body: string): BodySegment[] {
  const segments: BodySegment[] = [];
  let buffer: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = buffer.join("\n");
    if (text.trim()) segments.push({ kind: "markdown", text });
    buffer = [];
  };
  const lines = body.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const match = inFence ? null : line.match(EMBED_LINE);
    const target = match?.[2];
    const dbId = target?.startsWith("table:") ? target.slice("table:".length) : null;
    if (match && dbId) {
      flush();
      segments.push({ kind: "dbtable", id: dbId, label: match[1] ?? "" });
      continue;
    }
    const html = target ? parseHtmlEmbed(target) : null;
    if (match && html) {
      flush();
      segments.push({
        kind: "html",
        path: html.path,
        label: match[1] ?? "",
        tables: html.tables,
        height: html.height,
        theme: html.theme,
        line: index,
      });
      continue;
    }
    const video = target ? parseVideoEmbed(target) : null;
    if (match && video) {
      flush();
      segments.push({ kind: "video", objectId: video.objectId, label: match[1] ?? "", poster: video.poster });
      continue;
    }
    buffer.push(line);
  }
  flush();
  return segments;
}

// ---- Bundle images (Markdown `![alt](assets/…)`) ---------------------------
//
// An `html:` embed is a link line the view expands; an image is plain Markdown
// image syntax, and the view resolves its src. Both name a file in the same
// bundle, and neither is an OKF concept — the indexer walks `.md` alone, so an
// embedded screenshot is never a node, an edge, or a search hit.
//
// The src is written bundle-relative (`assets/shot.jpg`) because that is what
// the file IS — the same path the Assets tab lists and the agent wrote. It
// cannot be handed to the browser as-is: a Page is viewed at
// `/<tenant>/projects/<id>/pages/<path>`, so a relative src would resolve
// against the PAGE's URL and 404. Each view maps the path onto its own asset
// route (`/api/projects/:id/assets/*` for a member, `/p/:publicId/assets/*`
// for an anonymous reader); this module only says which srcs are bundle paths.

/** Image extensions the asset surface serves — the subset of
 * `PROJECT_ASSET_EXTENSIONS` a browser will render in an `<img>`. */
const IMAGE_EMBED_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".svg",
  ".ico",
];

/** Srcs that already address a resource on their own and must be left alone:
 * an absolute URL (`https:`, `data:`, `blob:`), a protocol-relative one, or a
 * site-root path (which is how a page pins an app route deliberately). */
const SELF_ADDRESSING_SRC = /^([a-z][a-z0-9+.-]*:|\/)/i;

/**
 * Bundle-relative path from a Markdown image src, or null when the src is not
 * one: already self-addressing, escaping the bundle, or not an image
 * extension the asset route serves. Mirrors `parseHtmlEmbed`'s gates so the
 * two embed kinds cannot disagree about what counts as a bundle path.
 */
export function bundleImageTarget(rawSrc: string): string | null {
  const src = rawSrc.trim();
  if (!src || SELF_ADDRESSING_SRC.test(src)) return null;
  // The anchor and query never matter for an image file; `./` is a habit
  // agents write.
  const [beforeFragment = ""] = src.split("#");
  const [rawPath = ""] = beforeFragment.split("?");
  const path = rawPath.replace(/^\.\//, "");
  if (!path) return null;
  const segments = path.split("/");
  if (segments.some((segment) => segment === "" || segment === "..")) return null;
  if (!IMAGE_EMBED_EXTENSIONS.some((ext) => path.toLowerCase().endsWith(ext))) return null;
  // A src may be percent-encoded (an agent copying a URL-shaped path). Decode
  // once so the value matches the path the store holds; the view re-encodes
  // per segment when it builds the href.
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // a lone `%` in a filename is not an error
  }
}

/** Inline `![alt](src)` / `![alt](src "title")`. Deliberately not a Markdown
 * parser — the one shape it misses is a reference-style image
 * (`![alt][ref]`), which agents do not write. */
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;

/** A code span — `` `![x](assets/y.png)` `` is literal text, not an image. */
const INLINE_CODE = /`[^`]*`/g;

/** `![alt](src "title")` with the pieces around the src kept, so a rewrite can
 * swap ONLY the src. Separate from {@link MARKDOWN_IMAGE} (which just finds
 * them) because replacing the src by string match would hit an alt text that
 * happens to repeat the path. */
const MARKDOWN_IMAGE_PARTS =
  /(!\[[^\]]*\]\(\s*)([^)\s]+)((?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\))/g;

/**
 * Rewrite the src of every image the renderer will actually draw, leaving the
 * body otherwise byte-identical. Skips fenced blocks and inline code spans on
 * the same terms as {@link markdownImageTargets}: image syntax inside code is
 * text about an image, and rewriting it would edit someone's example.
 *
 * The editor needs this in both directions — a bundle path has to become a
 * fetchable URL to be shown, and has to become a bundle path again before it
 * is saved, or the page on disk would slowly fill with absolute URLs that only
 * work for one workspace.
 */
export function rewriteMarkdownImageSrcs(
  body: string,
  map: (src: string) => string,
): string {
  const rewriteOutsideCode = (text: string): string =>
    text.replace(MARKDOWN_IMAGE_PARTS, (_whole, before: string, src: string, after: string) =>
      `${before}${map(src)}${after}`,
    );

  let inFence = false;
  return body
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      // Walk the code spans so their contents survive untouched.
      let out = "";
      let cursor = 0;
      for (const code of line.matchAll(INLINE_CODE)) {
        const start = code.index ?? 0;
        out += rewriteOutsideCode(line.slice(cursor, start)) + code[0];
        cursor = start + code[0].length;
      }
      return out + rewriteOutsideCode(line.slice(cursor));
    })
    .join("\n");
}

/**
 * Every bundle file a body DISPLAYS as an image. This is what widens the
 * PUBLIC asset allowlist beyond `html:` targets: a published page that shows a
 * screenshot has to be able to serve that screenshot, and nothing else in the
 * bundle. Recomputed from the body on every request, like `publicAssetTargets`
 * — editing the page changes what is reachable.
 *
 * "Displays" is the whole point, so this skips what the renderer will not draw
 * as an image: fenced blocks and inline code spans, where image syntax is text
 * about an image. An entry that merely NAMES an asset path in prose therefore
 * does not make that file publicly fetchable.
 */
export function markdownImageTargets(body: string): Set<string> {
  const targets = new Set<string>();
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const match of line.replace(INLINE_CODE, "").matchAll(MARKDOWN_IMAGE)) {
      const path = bundleImageTarget(match[1] ?? "");
      if (path) targets.add(path);
    }
  }
  return targets;
}
