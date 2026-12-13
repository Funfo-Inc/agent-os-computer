/**
 * `project_history`: who changed what in a Project, and when — the agent's
 * read of Page history (docs/project-page-history.md) plus the authorship
 * Table rows carry. It answers "what happened in this Project yesterday?" in
 * one call: every Page version in the window with what it changed, and every
 * row added or last edited in it. Read-only, so it rides every membership
 * like `project_search`.
 *
 * People are stored by email (or user id) on Pages and rows alike, but agent
 * output never carries an address (`agentSafeDisplayName` in the control
 * plane). The tool swaps each for the person's display name through
 * `/api/runtime/members/names`, and falls back to the address's local part
 * when that cannot answer — an older control plane, a person who has left, a
 * run with no signed-in human.
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { projectContentUrl } from "../projects/page-url.js";
import { getProjectIndexStore, type PageActivity } from "../projects/store.js";
import { getProjectTablesStore, type TableChange } from "../projects/tables.js";
import { DB_TABLE_DOC_PREFIX } from "../projects/tables-index.js";
import { callAgentOsApi } from "../tool-http.js";
import { currentAgentSlug } from "./agent-admin.js";

import type { HistoryVerb } from "../projects/history.js";

export const PROJECT_HISTORY_TOOL_ID = "project_history";

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TABLE_CHANGES = 100;
const CELLS_PREVIEW_CHARS = 300;
const NAMES_TIMEOUT_MS = 5_000;

/** The sentinel author of an edit that bypassed the write path (store.ts). */
const FILESYSTEM_ACTOR = "filesystem";

/** History verbs in the words the agent reports. A baseline never reaches a
 * listing (it is where history starts, not a change). */
const PAGE_CHANGE = {
  create: "created",
  update: "edited",
  delete: "deleted",
  restore: "restored",
  adopt: "edited_directly",
  baseline: "edited",
} as const satisfies Record<HistoryVerb, string>;

const whoKind = z.enum(["person", "agent", "unknown"]);

export const projectHistoryTool = createTool({
  id: PROJECT_HISTORY_TOOL_ID,
  description:
    "See who changed what in a Project you are a member of, and when. With no arguments it covers the last 24 hours of your Project: every Page version (who, when, created/edited/deleted/restored, lines added/removed, and the diff of what changed) plus the Table rows added or last edited and the Tables created. Use it for questions like \"who changed what today\", \"what did Aki edit in the plan this week\" or \"what did this section say before\". Pass `since`/`until` for another window (convert the person's \"today\" or \"yesterday\" into timestamps in their timezone), `path` for one Page, and `rev` + `path` to open one version with its full diff (do this when a diff came back `diff_truncated`). Read the diffs and summarize the substance of each change rather than listing line counts. Limits to state plainly when they matter: Page history begins at `page_history_starts_at`; a Table row remembers only who added it and who edited it LAST, so earlier edits and deleted rows are not visible; `who_kind: unknown` means the change was made outside the normal tools and nobody was recorded. Give people the `url` to open a Page or Table.",
  inputSchema: z.object({
    project_id: z.string().optional().describe("Project id; optional when you have exactly one."),
    since: z
      .string()
      .optional()
      .describe(
        "Window start, ISO 8601 with a timezone offset (e.g. `2026-10-24T00:00:00+09:00`). Default: 24 hours before `until`.",
      ),
    until: z.string().optional().describe("Window end, ISO 8601. Default: now."),
    path: z
      .string()
      .optional()
      .describe("Only this Page, e.g. `pages/plan.md`. Table changes are left out when set."),
    rev: z
      .string()
      .optional()
      .describe(
        "A version's `rev` from an earlier result. With `path`, returns just that version with its full diff; the window is ignored.",
      ),
    limit: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Most Page versions to return (default 50, max 200)."),
  }),
  outputSchema: z.object({
    project_id: z.string(),
    since: z.string(),
    until: z.string(),
    page_history_starts_at: z
      .string()
      .nullable()
      .describe("When Page history begins; edits before it were not recorded."),
    page_changes: z.array(
      z.object({
        path: z.string(),
        url: z.string().nullable(),
        rev: z.string(),
        who: z.string().nullable(),
        who_kind: whoKind,
        change: z.enum(["created", "edited", "deleted", "restored", "edited_directly"]),
        started_at: z.string().describe("When this version's first save happened."),
        at: z.string().describe("When its last save happened."),
        lines_added: z.number(),
        lines_removed: z.number(),
        restored_from: z.string().optional().describe("For a restore: the rev it brought back."),
        diff: z
          .string()
          .nullable()
          .describe("Unified diff of the change: `-` before, `+` after. Null for a delete in a listing."),
        diff_truncated: z.boolean(),
      }),
    ),
    more_page_changes: z
      .boolean()
      .describe("More Page versions fell in the window — narrow it or raise `limit`."),
    table_changes: z.array(
      z.object({
        change: z.enum(["table_created", "row_added", "row_edited"]),
        table_id: z.string(),
        table: z.string(),
        row_id: z.string().nullable(),
        url: z.string().nullable(),
        who: z.string().nullable(),
        who_kind: whoKind,
        at: z.string(),
        cells: z.string().nullable().describe("The row's cells as they are NOW (JSON, shortened)."),
      }),
    ),
    more_table_changes: z.boolean(),
  }),
  execute: async (input, context) => {
    const agentSlug = currentAgentSlug(context);
    if (!agentSlug) throw new Error("could not resolve the calling agent for a Project tool");
    const until = parseInstant(input.until, "until") ?? new Date();
    const since = parseInstant(input.since, "since") ?? new Date(until.getTime() - DEFAULT_WINDOW_MS);
    if (since.getTime() > until.getTime()) throw new Error("`since` must be before `until`");

    const env = loadEnv();
    const pages = await getProjectIndexStore(env.root).pageActivity({
      agentSlug,
      projectId: input.project_id,
      since,
      until,
      path: input.path,
      rev: input.rev,
      limit: input.limit,
    });
    const tables =
      input.path === undefined && input.rev === undefined
        ? await getProjectTablesStore(env.root).activityIn(pages.projectId, {
            since,
            until,
            limit: MAX_TABLE_CHANGES,
          })
        : { changes: [], more: false };

    const people = [
      ...pages.changes.filter((c) => c.actorKind === "user").map((c) => c.actor),
      ...tables.changes.filter((c) => c.actorKind === "user" && c.actor).map((c) => c.actor as string),
    ];
    const names = await personNames(context, [...new Set(people)]);
    const url = (path: string) => projectContentUrl(env.agentOsApiUrl, pages.projectId, path);

    return {
      project_id: pages.projectId,
      since: since.toISOString(),
      until: until.toISOString(),
      page_history_starts_at: pages.historyStartsAt,
      page_changes: pages.changes.map((c) => ({
        path: c.path,
        url: c.verb === "delete" ? null : url(c.path),
        rev: c.rev,
        ...pageAuthor(c, names),
        change: PAGE_CHANGE[c.verb],
        started_at: c.startedAt,
        at: c.at,
        lines_added: c.additions,
        lines_removed: c.deletions,
        ...(c.restoredFrom ? { restored_from: c.restoredFrom } : {}),
        diff: c.diff,
        diff_truncated: c.diffTruncated,
      })),
      more_page_changes: pages.more,
      table_changes: tables.changes.map((c) => ({
        change: c.change,
        table_id: c.tableId,
        table: c.tableTitle,
        row_id: c.rowId,
        url: url(`${DB_TABLE_DOC_PREFIX}${c.tableId}`),
        ...tableAuthor(c, names),
        at: c.at,
        cells: c.cells === null ? null : preview(c.cells),
      })),
      more_table_changes: tables.more,
    };
  },
});

function parseInstant(value: string | undefined, field: string): Date | null {
  if (value === undefined || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  if (Number.isNaN(ms)) throw new Error(`\`${field}\` is not an ISO 8601 timestamp: ${value}`);
  return new Date(ms);
}

type Names = Map<string, string>;

/** A stored person id (email or user id) → what an agent may show. */
function personName(actor: string, names: Names): string | null {
  const named = names.get(actor);
  if (named) return named;
  const at = actor.indexOf("@");
  return at > 0 ? actor.slice(0, at) : null;
}

function pageAuthor(
  change: PageActivity["changes"][number],
  names: Names,
): { who: string | null; who_kind: "person" | "agent" | "unknown" } {
  if (change.actorKind === "user") return { who: personName(change.actor, names), who_kind: "person" };
  if (change.actorKind === "agent" && change.actor !== FILESYSTEM_ACTOR) {
    return { who: change.actor, who_kind: "agent" };
  }
  return { who: null, who_kind: "unknown" };
}

function tableAuthor(
  change: TableChange,
  names: Names,
): { who: string | null; who_kind: "person" | "agent" | "unknown" } {
  if (!change.actor || !change.actorKind) return { who: null, who_kind: "unknown" };
  if (change.actorKind === "agent") return { who: change.actor, who_kind: "agent" };
  return { who: personName(change.actor, names), who_kind: "person" };
}

function preview(cells: Record<string, unknown>): string {
  const json = JSON.stringify(cells);
  return json.length > CELLS_PREVIEW_CHARS ? `${json.slice(0, CELLS_PREVIEW_CHARS)}…` : json;
}

/**
 * Display names for the people behind `actors`, from the control plane. Best
 * effort: anything it cannot answer is simply absent, and `personName` falls
 * back to the address's local part — never the full address.
 */
async function personNames(context: unknown, actors: string[]): Promise<Names> {
  const names: Names = new Map();
  if (actors.length === 0) return names;
  const env = loadEnv();
  const raw = (context as { requestContext?: { get?: (k: string) => unknown } })?.requestContext?.get?.(
    "user_id",
  );
  const actingUserId = typeof raw === "string" ? raw.trim() : "";
  if (!env.agentOsApiUrl || !actingUserId) return names;
  try {
    const res = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/members/names`,
      env.gatewaySecret,
      { tenantId: env.tenantId, actingUserId, agentSlug: currentAgentSlug(context), actors },
      { timeoutMs: NAMES_TIMEOUT_MS },
    );
    if (!res.ok) return names;
    const body = (await res.json().catch(() => null)) as { names?: unknown } | null;
    if (body?.names && typeof body.names === "object") {
      for (const [actor, name] of Object.entries(body.names as Record<string, unknown>)) {
        if (typeof name === "string" && name.trim()) names.set(actor, name.trim());
      }
    }
  } catch {
    // Unreachable control plane: local parts stand in.
  }
  return names;
}
