/**
 * Agent-facing Project tools (docs/architecture/projects.md §9). Each operates
 * on the caller's member Projects only — the store resolves membership from the
 * runtime mirror and fails closed. Pages are read with `project_read` (or the
 * mounted files, `projects/<id>/…` in the agent workspace) and written with
 * `project_edit` / `project_note` / `project_upsert` / `project_delete`;
 * structured data goes through the `table_*` tools
 * (SQLite-backed Tables). Search is keyword + structured filters (no embedding
 * lane) — agents reformulate queries in the content's language, filter by
 * type/tags/date, or grep the mounted files for exact strings.
 *
 * Descriptions are agent-visible, so they use product terms (Projects / Pages /
 * Tables / rows) and never name the framework or storage engine (AGENTS.md).
 */

import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, normalize, resolve, sep } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { embedWarnings } from "../projects/embed-check.js";
import { projectContentUrl } from "../projects/page-url.js";
import { hasSearchFilters } from "../projects/search.js";
import { findSection, pageOutline, sliceBody } from "../projects/page-sections.js";
import { getProjectIndexStore, projectBundleDir } from "../projects/store.js";
import { getProjectTablesStore, MAX_ROWS_PER_ADD } from "../projects/tables.js";
import { currentAgentSlug } from "./agent-admin.js";
import { resolveContainedWorkspacePath } from "./common.js";
import { AGENT_RUN_TOOL_ID, agentRunTool } from "./agent-run.js";
import { PROJECT_MEMBER_LIST_TOOL_ID, projectMemberListTool } from "./project-admin.js";
import { PROJECT_HISTORY_TOOL_ID, projectHistoryTool } from "./project-history.js";

import type { MembershipEntry } from "../projects/membership.js";

export const PROJECT_SEARCH_TOOL_ID = "project_search";
export const PROJECT_READ_TOOL_ID = "project_read";
export const PROJECT_UPSERT_TOOL_ID = "project_upsert";
export const PROJECT_EDIT_TOOL_ID = "project_edit";
export const PROJECT_NOTE_TOOL_ID = "project_note";
export const PROJECT_DELETE_TOOL_ID = "project_delete";
export const TABLE_LIST_TOOL_ID = "table_list";
export const TABLE_CREATE_TOOL_ID = "table_create";
export const TABLE_ROW_ADD_TOOL_ID = "table_row_add";
export const TABLE_ROWS_ADD_TOOL_ID = "table_rows_add";
export const TABLE_ROW_UPDATE_TOOL_ID = "table_row_update";
export const TABLE_ROW_DELETE_TOOL_ID = "table_row_delete";
export const TABLE_QUERY_TOOL_ID = "table_query";

const urlField = z
  .string()
  .nullable()
  .describe(
    "Link to open this in Agent OS — give it to the person you are reporting to. Null only when this agent computer has no app URL configured; then name the Project and path instead, and never assemble a link yourself.",
  );

const writeResultSchema = z.object({
  project_id: z.string().describe("The Project the Page was written to."),
  path: z.string(),
  hash: z.string(),
  created: z.boolean(),
  url: urlField,
  warnings: z
    .array(z.string())
    .optional()
    .describe(
      "Embed lines in the body that will not render as written (an `html:` target with a space or a file not in the Project, a `video:` target that is not a Drive id). The Page was saved — fix each one now and write it again.",
    ),
});

function requireSlug(context: unknown): string {
  const slug = currentAgentSlug(context);
  if (!slug) {
    throw new Error("could not resolve the calling agent for a Project tool");
  }
  return slug;
}

/** Characters of Page text one `project_read` returns. */
export const PAGE_READ_CHAR_BUDGET = 12_000;
const MAX_OUTLINE_ENTRIES = 100;
const MAX_LINK_ENTRIES = 30;

/**
 * The Project a call means: the one asked for, or the one this turn is inside.
 * An agent on several Projects shouldn't have to repeat the id the turn already
 * carries. Membership is still checked by the store, so this can't widen access.
 */
function projectIdFor(input: { project_id?: string }, context: unknown): string | undefined {
  if (input.project_id) return input.project_id;
  const value = (context as { requestContext?: { get?: (key: string) => unknown } } | null)?.requestContext?.get?.(
    "project_id",
  );
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * The calling agent's display name, set beside its slug as the turn's prompt is
 * built (agents.ts). Trusted only when that slug is the caller's: a name from
 * any other agent would sign this agent's words as someone else's, which is
 * worse than falling back to the slug.
 */
function callerName(context: unknown, slug: string): string | null {
  const requestContext = (context as { requestContext?: { get?: (key: string) => unknown } } | null)?.requestContext;
  if (requestContext?.get?.("agent_slug") !== slug) return null;
  const name = requestContext.get?.("agent_name");
  return typeof name === "string" ? name : null;
}

const linkListSchema = z.array(z.object({ path: z.string(), title: z.string(), rel: z.string() }));

export const projectReadTool = createTool({
  id: PROJECT_READ_TOOL_ID,
  description:
    "Read one Page of a Project you are a member of. Returns its frontmatter, an outline of its headings with line numbers, its text, the Pages it links to and the Pages that link to it, and its `hash`. Pass that hash as `expected_hash` when you change the Page. Long Pages come back in parts: `more: true` means there is more, so read a heading with `section` or continue with `from_line`. Use the outline to read only what you need. Tables are not Pages; read their rows with `table_query`.",
  inputSchema: z.object({
    path: z.string().min(1).describe("Page path, e.g. `pages/refund-policy.html`."),
    project_id: z
      .string()
      .optional()
      .describe("Project id; optional when you have exactly one or this turn is inside the Project."),
    source: z.boolean().optional().describe("For HTML Pages, get the original body fragment for editing. Omit for readable text and sheet IDs."),
    section: z.string().optional().describe("Read one sheet by ID or a legacy heading. Omit with source."),
    from_line: z.number().int().positive().optional().describe("Read from this line of the text (1-based)."),
  }),
  outputSchema: z.object({
    project_id: z.string(),
    path: z.string(),
    title: z.string(),
    type: z.string(),
    hash: z.string().describe("Pass as `expected_hash` when you change this Page."),
    frontmatter: z.record(z.string(), z.unknown()),
    sheets: z.array(z.object({ id: z.string(), orientation: z.enum(["portrait", "landscape"]), title: z.string() })).optional(),
    outline: z.array(z.object({ level: z.number(), heading: z.string(), line: z.number() })),
    text: z.string(),
    from_line: z.number(),
    to_line: z.number(),
    total_lines: z.number(),
    more: z.boolean().describe("More text remains in what you asked for: continue from `to_line` + 1."),
    links_to: linkListSchema,
    linked_from: linkListSchema,
    url: urlField,
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    if (input.source && input.section) throw new Error("Read source without section, or omit source to read one sheet.");
    const page = await getProjectIndexStore(env.root).readPage({
      source: input.source,
      agentSlug: requireSlug(context),
      path: input.path,
      projectId: projectIdFor(input, context),
    });
    const range = input.section ? findSection(page.body, input.section) : null;
    const slice = sliceBody(page.body, {
      fromLine: input.from_line ?? range?.line,
      endLine: range ? range.endLine - 1 : undefined,
      maxChars: PAGE_READ_CHAR_BUDGET,
    });
    const links = (edges: typeof page.outgoing) =>
      edges.slice(0, MAX_LINK_ENTRIES).map(({ path, title, rel }) => ({ path, title, rel }));
    return {
      project_id: page.projectId,
      path: page.path,
      title: page.title,
      type: page.type,
      hash: page.hash as string,
      frontmatter: page.frontmatter,
      ...(page.sheets ? { sheets: page.sheets } : {}),
      outline: pageOutline(page.body).slice(0, MAX_OUTLINE_ENTRIES),
      text: slice.text,
      from_line: slice.fromLine,
      to_line: slice.toLine,
      total_lines: slice.totalLines,
      more: slice.more,
      links_to: links(page.outgoing),
      linked_from: links(page.incoming),
      url: projectContentUrl(env.agentOsApiUrl, page.projectId, page.path),
    };
  },
});

export const projectEditTool = createTool({
  id: PROJECT_EDIT_TOOL_ID,
  description:
    "Change part of a Page without resending the rest. `expected_hash` is required: it is the `hash` from `project_read`, or from your own last write. If someone changed the Page since then, the edit is refused: read it again and redo your change on what is there now. Give `old_text` + `new_text` to replace one exact passage (it must appear once), or `section` + `new_text` to replace the inner HTML of one sheet by ID (or text under a legacy heading). Use project_read with source=true for exact HTML edits. Give `frontmatter` to set properties, with `null` removing one; for example `{\"pinned\": true}` gives the Page's text to every agent on each turn inside this Project, so pin only short Pages they all need, such as conventions or a glossary. To add one fact, `project_note` is simpler; to replace a whole Page, use `project_upsert`.",
  inputSchema: z.object({
    path: z.string().min(1).describe("Page path, e.g. `pages/refund-policy.html`."),
    expected_hash: z.string().min(1).describe("The hash you got when you read the Page."),
    project_id: z
      .string()
      .optional()
      .describe("Project id; optional when you have exactly one or this turn is inside the Project."),
    old_text: z.string().optional().describe("The exact passage to replace, as read."),
    section: z.string().optional().describe("Sheet ID or legacy heading."),
    new_text: z.string().optional().describe("What goes in its place. Empty removes it."),
    frontmatter: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Properties to set; `null` removes one. Others stay as they are."),
  }),
  outputSchema: writeResultSchema,
  execute: async (input, context) => {
    if (input.old_text !== undefined && input.section !== undefined) {
      throw new Error("Give `old_text` or `section`, not both.");
    }
    if ((input.old_text !== undefined || input.section !== undefined) && input.new_text === undefined) {
      throw new Error("`new_text` is required with `old_text` or `section`. Pass an empty string to remove it.");
    }
    if (input.old_text === undefined && input.section === undefined && !input.frontmatter) {
      throw new Error("Nothing to change: give `old_text`, `section` or `frontmatter`.");
    }
    const env = loadEnv();
    const { projectId, ...result } = await getProjectIndexStore(env.root).editPage({
      agentSlug: requireSlug(context),
      path: input.path,
      expectedHash: input.expected_hash,
      projectId: projectIdFor(input, context),
      oldText: input.old_text,
      newText: input.new_text,
      section: input.section,
      frontmatter: input.frontmatter,
    });
    const bundleDir = projectBundleDir(env.root, projectId);
    const warnings = embedWarnings(input.new_text ?? "", (path) => {
      const full = normalize(resolve(bundleDir, path));
      return full.startsWith(bundleDir + sep) && existsSync(full);
    });
    return {
      project_id: projectId,
      ...result,
      url: projectContentUrl(env.agentOsApiUrl, projectId, result.path),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  },
});

export const projectNoteTool = createTool({
  id: PROJECT_NOTE_TOOL_ID,
  description:
    "Add one short fact to a Page's notes, dated and signed with your name, without reading or rewriting the Page. Use it for something a later reader should know that doesn't change what the Page says: a correction you found, an exception, a decision someone made. No hash needed, and it can't overwrite anyone. The note goes into the Page's notes: the `notes` sheet of an HTML Page, or the `Notes` section of a Markdown one. It is created if the Page has none. When creating one on a Page that isn't in English, pass `heading` in the Page's language, such as `メモ`.",
  inputSchema: z.object({
    path: z.string().min(1).describe("Page path, e.g. `pages/refund-policy.html`."),
    text: z.string().min(1).describe("One short fact, in the Page's language."),
    heading: z.string().optional().describe("The title of the notes when they are created, and on a Markdown Page the section to add to. Defaults to `Notes`."),
    project_id: z
      .string()
      .optional()
      .describe("Project id; optional when you have exactly one or this turn is inside the Project."),
  }),
  outputSchema: writeResultSchema,
  execute: async (input, context) => {
    const env = loadEnv();
    const agentSlug = requireSlug(context);
    const { projectId, ...result } = await getProjectIndexStore(env.root).addNote({
      agentSlug,
      agentName: callerName(context, agentSlug),
      path: input.path,
      text: input.text,
      heading: input.heading,
      projectId: projectIdFor(input, context),
    });
    return {
      project_id: projectId,
      ...result,
      url: projectContentUrl(env.agentOsApiUrl, projectId, result.path),
    };
  },
});

export const projectSearchTool = createTool({
  id: PROJECT_SEARCH_TOOL_ID,
  description:
    "Search the Pages and Table rows of every Project you are a member of — by keywords, by structured filters (type / tags / a date window over the Page's frontmatter `date`), or both. Use this before answering factual questions about this agent computer's documents or data; read a hit with `project_read`. Keyword matching is literal (Japanese and English): search in the language the content is written in, not the language of the question — for Japanese-content Projects asked about in English, retry with Japanese keywords. A score near zero means the hit only matched ubiquitous words. Each hit's `url` opens it in Agent OS — that is what you give a person who should read it, rather than a file path. For dated series (daily reports, digests), prefer a date window: omit `query` and pass date_from/date_to to list them newest-first. If a phrasing misses, retry with different words, or grep the mounted files.",
  inputSchema: z.object({
    query: z
      .string()
      .optional()
      .describe(
        "Keywords or an exact identifier, in the content's language. Omit to list by filters alone.",
      ),
    type: z.string().optional().describe("Only this frontmatter `type` (e.g. `Page`)."),
    tags: z
      .array(z.string().min(1))
      .optional()
      .describe("Only Pages carrying every listed tag."),
    date_from: z
      .string()
      .optional()
      .describe("Only Pages whose frontmatter `date` >= this (YYYY-MM-DD, inclusive)."),
    date_to: z
      .string()
      .optional()
      .describe("Only Pages whose frontmatter `date` <= this (YYYY-MM-DD, inclusive)."),
    limit: z.number().int().positive().optional().describe("Max results (default 20)."),
  }),
  outputSchema: z.object({
    results: z.array(
      z.object({
        project_id: z.string(),
        path: z.string(),
        title: z.string(),
        type: z.string(),
        score: z
          .number()
          .nullable()
          .describe("Relevance (more negative = better); null on filter-only listings."),
        url: urlField,
      }),
    ),
  }),
  execute: async (input, context) => {
    const filters = {
      type: input.type,
      tags: input.tags,
      dateFrom: input.date_from,
      dateTo: input.date_to,
    };
    if (!input.query?.trim() && !hasSearchFilters(filters)) {
      throw new Error(
        "give a query, a filter (type / tags / date_from / date_to), or both",
      );
    }
    const env = loadEnv();
    const store = getProjectIndexStore(env.root);
    const { hits } = await store.search({
      agentSlug: requireSlug(context),
      query: input.query,
      limit: input.limit,
      filters,
    });
    return {
      results: hits.map((h) => ({
        project_id: h.projectId,
        path: h.path,
        title: h.title,
        type: h.type,
        score: h.score,
        url: projectContentUrl(env.agentOsApiUrl, h.projectId, h.path),
      })),
    };
  },
});

export const projectUpsertTool = createTool({
  id: PROJECT_UPSERT_TOOL_ID,
  description:
    "Create a Page in a Project you can contribute to, or replace one whole. For every new Page, including reports and dashboards, use pages/<slug>.html and the project-authoring skill. Pass full frontmatter and an HTML body fragment. Use Agent OS Page UI and one solid logo accent per Project. Each top-level <section class='pui' data-sheet='stable-id' data-orientation='portrait' aria-label='Title'> is one A4 sheet. Landscape is also supported. Keep searchable text in static markup. Legacy .md updates still take Markdown. Frontmatter is how the Page is found months later — `type` is required, but also give it a specific `title`, 2-5 topic `tags`, a `date` if it is dated, and any other structured field (owner, source, period, amount) as its own key; see the `project-authoring` skill. Link related Pages from the body with relative links — those links are the Project's graph. Replacing a Page that exists needs expected_hash = the `hash` from `project_read` or from your own last write; without it, or if someone changed the Page since, the write is refused so you can re-read. To change part of a Page use `project_edit`; to add one fact use `project_note`. Record durable new facts in a Page instead of only answering in chat. The result carries `url` — the link that opens the Page in Agent OS. When you tell someone you filed a Page, give them THAT link (with the title): a path alone is not something they can click, and a link you compose yourself will be wrong.",
  inputSchema: z.object({
    path: z.string().min(1).describe("Page path, e.g. `pages/refund-policy.html`."),
    frontmatter: z.record(z.string(), z.unknown()).describe("Full frontmatter object including `type`. On the first Page UI document choose `page_accent` from emerald, orange, gold or azure. Later Pages inherit it."),
    body: z.string().describe("HTML fragment of A4 sections, with optional style and script. Omit html, head and body wrappers."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
    expected_hash: z
      .string()
      .nullable()
      .optional()
      .describe("The hash of the Page you are replacing. Null or omitted means you expect to create a new Page."),
  }),
  outputSchema: writeResultSchema,
  execute: async (input, context) => {
    const env = loadEnv();
    const store = getProjectIndexStore(env.root);
    const { projectId, ...result } = await store.upsertPage({
      agentSlug: requireSlug(context),
      path: input.path,
      frontmatter: input.frontmatter,
      body: input.body,
      projectId: projectIdFor(input, context),
      expectedHash: input.expected_hash === undefined ? undefined : input.expected_hash,
    });
    // An agent never sees the Page it wrote, so an embed line that will not
    // render is reported here, while it can still fix it (embed-check.ts).
    const bundleDir = projectBundleDir(env.root, projectId);
    const warnings = embedWarnings(input.body, (path) => {
      const full = normalize(resolve(bundleDir, path));
      return full.startsWith(bundleDir + sep) && existsSync(full);
    });
    return {
      project_id: projectId,
      ...result,
      url: projectContentUrl(env.agentOsApiUrl, projectId, result.path),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  },
});

export const projectDeleteTool = createTool({
  id: PROJECT_DELETE_TOOL_ID,
  description:
    "Delete one Page from a Project you can contribute to. This is permanent — confirm with the user before deleting a Page you did not create in this conversation. The Project's index and change history are updated; links from other Pages to the deleted one become dangling until those Pages are edited.",
  inputSchema: z.object({
    path: z.string().min(1).describe("Path of the Page to delete, e.g. `pages/old-draft.md`."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({ path: z.string(), deleted: z.boolean() }),
  execute: async (input, context) => {
    const store = getProjectIndexStore(loadEnv().root);
    await store.deletePage({
      agentSlug: requireSlug(context),
      path: input.path,
      projectId: input.project_id,
    });
    return { path: input.path, deleted: true };
  },
});

const tableFieldSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1).describe("text | number | date | boolean | select | url"),
  options: z.array(z.string()).optional().describe("Choices, for select fields."),
});

const tableRowSchema = z.object({
  id: z.string(),
  cells: z.record(z.string(), z.unknown()),
});

const tableDefSchema = z.object({
  id: z.string(),
  title: z.string(),
  fields: z.array(tableFieldSchema),
  row_count: z.number().optional(),
});

export const tableListTool = createTool({
  id: TABLE_LIST_TOOL_ID,
  description:
    "List the database Tables of a Project you belong to, with each Table's fields (name/type/options) and row count. Start here before reading or writing structured data — the field names are the exact cell keys.",
  inputSchema: z.object({
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({ project_id: z.string(), tables: z.array(tableDefSchema) }),
  execute: async (input, context) => {
    const store = getProjectTablesStore(loadEnv().root);
    const { projectId, tables } = await store.listTables({
      agentSlug: requireSlug(context),
      projectId: input.project_id,
    });
    return {
      project_id: projectId,
      tables: tables.map((t) => ({ id: t.id, title: t.title, fields: t.fields, row_count: t.rowCount })),
    };
  },
});

export const tableCreateTool = createTool({
  id: TABLE_CREATE_TOOL_ID,
  description:
    "Create a new database Table in a Project you can contribute to. Define the fields up front (text/number/date/boolean/select/url); rows are added with table_rows_add (many in one call) or table_row_add (one), and read with table_query. To show rows on an HTML Page, include the Table ID in frontmatter.tables and use the read-only data bridge in the project-authoring skill.",
  inputSchema: z.object({
    title: z.string().min(1).describe("Human title, e.g. `Customers`."),
    fields: z.array(tableFieldSchema).optional().describe("Field definitions; defaults to one `name` text field."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({ project_id: z.string(), table: tableDefSchema }),
  execute: async (input, context) => {
    const store = getProjectTablesStore(loadEnv().root);
    const { projectId, table } = await store.createTable({
      agentSlug: requireSlug(context),
      projectId: input.project_id,
      title: input.title,
      fields: input.fields,
    });
    return {
      project_id: projectId,
      table: { id: table.id, title: table.title, fields: table.fields, row_count: 0 },
    };
  },
});

export const tableRowAddTool = createTool({
  id: TABLE_ROW_ADD_TOOL_ID,
  description:
    "Add one row to a database Table in a Project you can contribute to. `cells` is an object keyed by the Table's field names (see table_list). Use for recording a new customer, order, or similar structured record. For more than a few rows, use table_rows_add instead: one call adds them all.",
  inputSchema: z.object({
    table_id: z.string().min(1),
    cells: z.record(z.string(), z.unknown()).describe("Field values for the new row."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({ project_id: z.string(), row: tableRowSchema }),
  execute: async (input, context) => {
    const store = getProjectTablesStore(loadEnv().root);
    const { projectId, row } = await store.addRow({
      agentSlug: requireSlug(context),
      projectId: input.project_id,
      tableId: input.table_id,
      cells: input.cells,
    });
    return { project_id: projectId, row: { id: row.id, cells: row.cells } };
  },
});

/** The largest rows file `table_rows_add` reads. */
const ROWS_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** The rows in a `.json` file the agent wrote: an array, or `{ "rows": [...] }`. */
async function readRowsFile(agentSlug: string, path: string): Promise<unknown[]> {
  if (!/\.json$/i.test(path)) {
    throw new Error("`path` must be a .json file holding an array of row objects (write it with a command, e.g. Python's json.dump).");
  }
  const abs = resolveContainedWorkspacePath(join(loadEnv().root, "agents", agentSlug), path);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error(`There is no file at ${path}.`);
  if (info.size > ROWS_FILE_MAX_BYTES) throw new Error(`${path} is larger than 10 MB. Split the rows into several files.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(abs, "utf8"));
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (Array.isArray(parsed)) return parsed;
  const rows = parsed && typeof parsed === "object" ? (parsed as { rows?: unknown }).rows : undefined;
  if (Array.isArray(rows)) return rows;
  throw new Error(`${path} must hold a JSON array of row objects, or {"rows": [...]}.`);
}

export const tableRowsAddTool = createTool({
  id: TABLE_ROWS_ADD_TOOL_ID,
  description: `Add many rows to a database Table in one call (up to ${MAX_ROWS_PER_ADD.toLocaleString("en-US")}). Use it whenever you have more than a few rows, instead of calling table_row_add again and again. Pass the rows inline as \`rows\`: an array of cell objects keyed by the Table's field names (see table_list). For a large set you built with a command, write it to a .json file in your workspace (an array of row objects, e.g. with Python's json.dump) and pass its agent-root-relative \`path\` instead, so you don't have to type the rows out. All or nothing: if any row is not an object, or names a field the Table doesn't have, nothing is added and the error says which. Rows keep the order given.`,
  inputSchema: z.object({
    table_id: z.string().min(1),
    rows: z
      .array(z.record(z.string(), z.unknown()))
      .max(MAX_ROWS_PER_ADD)
      .optional()
      .describe("The rows, each an object of cells keyed by field name. Pass this or `path`."),
    path: z
      .string()
      .min(1)
      .max(1024)
      .optional()
      .describe("Agent-root-relative path of a .json file holding the rows, e.g. users/<person>/workspace/rows.json. Pass this or `rows`."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({
    project_id: z.string(),
    table_id: z.string(),
    added: z.number(),
    first_row_id: z.string().nullable(),
    last_row_id: z.string().nullable(),
  }),
  execute: async (input, context) => {
    const agentSlug = requireSlug(context);
    if (Boolean(input.rows) === Boolean(input.path)) {
      throw new Error("Pass the rows either inline as `rows` or as a .json file `path`, not both and not neither.");
    }
    const rows = input.rows ?? (await readRowsFile(agentSlug, input.path!));
    const store = getProjectTablesStore(loadEnv().root);
    const { projectId, table, ids } = await store.addRows({
      agentSlug,
      projectId: input.project_id,
      tableId: input.table_id,
      rows,
    });
    return {
      project_id: projectId,
      table_id: table.id,
      added: ids.length,
      first_row_id: ids[0] ?? null,
      last_row_id: ids.at(-1) ?? null,
    };
  },
});

export const tableRowUpdateTool = createTool({
  id: TABLE_ROW_UPDATE_TOOL_ID,
  description:
    "Update cells of one row in a database Table (cell-level merge — only the keys you pass change). Set a cell to null to clear it. Get the row id from table_query.",
  inputSchema: z.object({
    table_id: z.string().min(1),
    row_id: z.string().min(1),
    cells: z.record(z.string(), z.unknown()).describe("Cells to change, keyed by field name."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({ project_id: z.string(), row: tableRowSchema }),
  execute: async (input, context) => {
    const store = getProjectTablesStore(loadEnv().root);
    const { projectId, row } = await store.updateRow({
      agentSlug: requireSlug(context),
      projectId: input.project_id,
      tableId: input.table_id,
      rowId: input.row_id,
      cells: input.cells,
    });
    return { project_id: projectId, row: { id: row.id, cells: row.cells } };
  },
});

export const tableRowDeleteTool = createTool({
  id: TABLE_ROW_DELETE_TOOL_ID,
  description:
    "Delete one row from a database Table in a Project you can contribute to. This is permanent — confirm with the user before deleting data you did not create in this conversation.",
  inputSchema: z.object({
    table_id: z.string().min(1),
    row_id: z.string().min(1),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({ project_id: z.string(), deleted: z.boolean() }),
  execute: async (input, context) => {
    const store = getProjectTablesStore(loadEnv().root);
    const { projectId } = await store.deleteRow({
      agentSlug: requireSlug(context),
      projectId: input.project_id,
      tableId: input.table_id,
      rowId: input.row_id,
    });
    return { project_id: projectId, deleted: true };
  },
});

export const tableQueryTool = createTool({
  id: TABLE_QUERY_TOOL_ID,
  description:
    "Run a read-only SQL SELECT over a Project's database Tables. Schema: `tables(id, title, fields)` and `rows(id, table_id, cells, created_at, updated_at)` where `cells` is JSON — filter with json_extract(cells, '$.field'). This is also how you READ rows (e.g. SELECT * FROM rows WHERE table_id = '…' LIMIT 50). Use it for listing, filtering, joining, counting, and aggregation. SELECT only.",
  inputSchema: z.object({
    sql: z.string().min(1).describe("One read-only SELECT over `tables` / `rows`."),
    limit: z.number().int().positive().optional().describe("Max rows (default/cap 200)."),
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
  }),
  outputSchema: z.object({
    project_id: z.string(),
    columns: z.array(z.string()),
    rows: z.array(z.array(z.unknown())),
  }),
  execute: async (input, context) => {
    const store = getProjectTablesStore(loadEnv().root);
    const result = await store.query({
      agentSlug: requireSlug(context),
      projectId: input.project_id,
      sql: input.sql,
      limit: input.limit,
    });
    return { project_id: result.projectId, columns: result.columns, rows: result.rows };
  },
});

/**
 * Auto-attached member tools — the whole toolset (14 tools: Page + Table CRUD
 * plus search and history, plus the teammate set below). Agents that are members of at
 * least one Project get these injected at build time — same pattern as the MCP
 * auth tools (agents.ts), no `tool_names` entry needed — so joining a Project
 * is sufficient for the agent to use it, and non-member agents carry zero extra
 * tools. Role-scoped: every member gets the read set; the write set is added
 * only when at least one membership is contributor/owner (per-Project write
 * enforcement still happens inside each tool via the mirror).
 *
 * Deliberately small (tool-budget discipline): Pages are READ via the mounted
 * files + grep (the workspace hint teaches the convention), so there is no
 * page-read tool; table_query doubles as the row reader; the removed graph /
 * neighbors / row-pagination tools have no successors.
 */
export const PROJECT_MEMBER_READ_TOOLS = {
  [PROJECT_SEARCH_TOOL_ID]: projectSearchTool,
  [PROJECT_READ_TOOL_ID]: projectReadTool,
  [PROJECT_HISTORY_TOOL_ID]: projectHistoryTool,
  [TABLE_LIST_TOOL_ID]: tableListTool,
  [TABLE_QUERY_TOOL_ID]: tableQueryTool,
} as const;

export const PROJECT_MEMBER_WRITE_TOOLS = {
  [PROJECT_UPSERT_TOOL_ID]: projectUpsertTool,
  [PROJECT_EDIT_TOOL_ID]: projectEditTool,
  [PROJECT_NOTE_TOOL_ID]: projectNoteTool,
  [PROJECT_DELETE_TOOL_ID]: projectDeleteTool,
  [TABLE_CREATE_TOOL_ID]: tableCreateTool,
  [TABLE_ROW_ADD_TOOL_ID]: tableRowAddTool,
  [TABLE_ROWS_ADD_TOOL_ID]: tableRowsAddTool,
  [TABLE_ROW_UPDATE_TOOL_ID]: tableRowUpdateTool,
  [TABLE_ROW_DELETE_TOOL_ID]: tableRowDeleteTool,
} as const;

/**
 * The teammate set: being on a Project team means being able to see who else is
 * on it and to hand one of them a piece of work. Attached on ANY membership —
 * viewers included, because dispatching is not a Project write (the work runs
 * as the target agent, under the acting user's own delegation gate), and a
 * read-only member that spots something worth doing should be able to pass it
 * on rather than only describe it.
 *
 * `project_member_list` is the roster half of the Project ADMIN set
 * (project-admin.ts). It rides membership rather than `tool_names` because it
 * is read-only and, unlike its mutating siblings, does not bootstrap the first
 * membership — it answers "who is on MY Project?", which is exactly the
 * discovery step `agent_run` needs and which `agent_list` (an Agent-admin tool
 * most workers never carry) would otherwise be the only way to reach.
 */
export const PROJECT_MEMBER_TEAM_TOOLS = {
  [PROJECT_MEMBER_LIST_TOOL_ID]: projectMemberListTool,
  // agent_run also rides the baseline every agent carries; kept here so a
  // membership grant stays complete on rows whose tool_names predate that.
  [AGENT_RUN_TOOL_ID]: agentRunTool,
} as const;

export function autoProjectToolsForMemberships(
  memberships: readonly Pick<MembershipEntry, "role">[],
): Record<string, ReturnType<typeof createTool>> {
  if (memberships.length === 0) return {};
  const canWrite = memberships.some((m) => m.role === "contributor" || m.role === "owner");
  return canWrite
    ? { ...PROJECT_MEMBER_READ_TOOLS, ...PROJECT_MEMBER_TEAM_TOOLS, ...PROJECT_MEMBER_WRITE_TOOLS }
    : { ...PROJECT_MEMBER_READ_TOOLS, ...PROJECT_MEMBER_TEAM_TOOLS };
}
