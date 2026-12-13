/**
 * Data deletion on the agent computer: find and remove everything one agent,
 * one set of conversations, one person or one connection's tools left behind.
 *
 * The control plane drives it (docs/data-deletion.md): it owns the durable job,
 * the retries and the verification, and knows which conversations belong to an
 * agent (`chat_sessions`). This module owns the stores on this volume, which
 * nothing else can reach:
 *
 *   memory        `data/mastra.db`: threads, messages, working memory,
 *                 observational memory, paused-run snapshots, eval runs
 *   files         `agents/<slug>/`, thread folders, a person's folders
 *   runs          `data/background-runs/` records and progress notices,
 *                 `data/background-run-events/` logs
 *   activity      `data/observability.duckdb`: every event of a trace in scope
 *   coding sessions `.funfo/coding-sessions.json`: each chat's Claude Code /
 *                 Codex session to continue (coding-sessions.ts)
 *
 * Three modes over one selector:
 *   plan     read-only. What is in scope and how much of it there is. The same
 *            call verifies a finished deletion: every `found` must be 0.
 *   purge    remove everything in scope.
 *   redact   keep the conversations, remove the payloads of the tools named by
 *            `toolPrefixes` (the data a connection brought in), and the
 *            activity records and run logs that copied them.
 *
 * Every step is idempotent, so a retry after a partial failure finishes the
 * job instead of failing on what is already gone. Failures are collected in
 * `errors`, never swallowed: the caller keeps retrying until the list is empty.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join, normalize, resolve, sep } from "node:path";

import type { Client, InValue } from "@libsql/client";

import { deleteCodingSessions } from "./coding-sessions.js";
import { removeAgentTree, sanitizeWorkspaceSegment } from "./config.js";

/** The slice of the DuckDB connection this module uses (a fake in tests). */
export type ActivityDb = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<unknown>;
};

export type DeletionSelector = {
  /** Everything this agent left. Refused in `purge` while the agent exists. */
  agentSlug?: string;
  /** These conversations, whichever agent they belong to. */
  threadIds?: string[];
  /** Resource ids (a member's user id): their conversations and memory. */
  userIds?: string[];
  /** Workspace folder names of a person (`agents/<slug>/users/<name>`). */
  wsUsers?: string[];
  /** Background runs already known to be in scope. */
  runIds?: string[];
  /** `redact` only: tool id prefixes whose payloads go (`youtube_`). */
  toolPrefixes?: string[];
  /**
   * `redact` only: an ISO time. Only what is older goes (a message written
   * before it, a run that ended before it), for data that may be kept for a
   * limited time and must then be refreshed or deleted.
   */
  before?: string;
};

export type DeletionMode = "plan" | "purge" | "redact";

export type StoreCount = { found: number; removed: number };

export type DeletionReport = {
  mode: DeletionMode;
  /** Every conversation in scope, so the caller can keep the list for retries. */
  threadIds: string[];
  /** Every background run in scope (their logs may also be in archives). */
  runIds: string[];
  stores: Record<string, StoreCount>;
  errors: string[];
};

export type DeletionDeps = {
  root: string;
  memoryDb: Client;
  activityDb: ActivityDb | null;
  /** Agent leftovers kept by other modules (version attribution, Lark store). */
  removeAgentExtras?: (slug: string) => Promise<void> | void;
  /** Called after activity rows were deleted (drops the compaction memo). */
  onActivityDeleted?: () => Promise<void> | void;
};

const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const TOOL_PREFIX_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
const MAX_IDS = 200_000;
const SQL_CHUNK = 400;

export const ACTIVITY_TABLES = [
  "span_events",
  "metric_events",
  "log_events",
  "score_events",
  "feedback_events",
] as const;

/** What a redacted tool payload is replaced with in a stored message. */
export const REDACTED_TOOL_PAYLOAD = Object.freeze({
  removed: true,
  reason: "This data was deleted. Fetch it again if you still need it.",
});

function stringList(value: unknown, label: string): string[] | { error: string } {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return { error: `${label} must be a list` };
  const out = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") return { error: `${label} must be a list of strings` };
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > 512) return { error: `${label} has an entry longer than 512 characters` };
    out.add(trimmed);
  }
  if (out.size > MAX_IDS) return { error: `${label} has more than ${MAX_IDS} entries` };
  return [...out];
}

/** Validate what came over the wire. An empty selector is refused: it would mean "everything". */
export function normalizeDeletionSelector(
  raw: unknown,
): { ok: true; selector: DeletionSelector } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "selector must be an object" };
  }
  const input = raw as Record<string, unknown>;
  const selector: DeletionSelector = {};
  if (input.agentSlug !== undefined && input.agentSlug !== null) {
    if (typeof input.agentSlug !== "string" || !SLUG_RE.test(input.agentSlug)) {
      return { ok: false, error: "agentSlug must be a valid agent slug" };
    }
    selector.agentSlug = input.agentSlug;
  }
  for (const key of ["threadIds", "userIds", "wsUsers", "runIds", "toolPrefixes"] as const) {
    const list = stringList(input[key], key);
    if (!Array.isArray(list)) return { ok: false, error: list.error };
    if (list.length > 0) selector[key] = list;
  }
  for (const prefix of selector.toolPrefixes ?? []) {
    if (!TOOL_PREFIX_RE.test(prefix)) {
      return { ok: false, error: `toolPrefixes: "${prefix}" is not a tool id prefix` };
    }
  }
  if (input.before !== undefined && input.before !== null) {
    if (typeof input.before !== "string" || !Number.isFinite(Date.parse(input.before))) {
      return { ok: false, error: "before must be an ISO time" };
    }
    if (!selector.toolPrefixes?.length) {
      return { ok: false, error: "before only applies to a redact (it needs toolPrefixes)" };
    }
    selector.before = new Date(input.before).toISOString();
  }
  for (const name of selector.wsUsers ?? []) {
    // `.` and `..` survive the folder-name sanitizer and would name a parent.
    if (!isFolderName(sanitizeWorkspaceSegment(name, ""))) {
      return { ok: false, error: `wsUsers: "${name}" is not a folder name` };
    }
  }
  const scoped =
    selector.agentSlug ||
    selector.threadIds?.length ||
    selector.userIds?.length ||
    selector.wsUsers?.length ||
    selector.runIds?.length;
  if (!scoped) {
    return { ok: false, error: "selector needs an agent, conversations, a person or runs" };
  }
  return { ok: true, selector };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A single path segment that names something inside its parent. */
function isFolderName(name: string): boolean {
  return name.length > 0 && !/^\.+$/.test(name) && !/[\\/]/.test(name);
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function chunks<T>(items: readonly T[], size = SQL_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function placeholders(count: number): string {
  return new Array(count).fill("?").join(", ");
}

/** Escape `%`, `_` and `\` so a value matches literally inside a LIKE pattern. */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** An ISO time as a DuckDB timestamp literal body (UTC). */
function sqlTimestamp(iso: string): string {
  return new Date(iso).toISOString().replace("T", " ").replace("Z", "");
}

/** A string as a DuckDB literal. */
function lit(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function safeRunFileId(value: string): string {
  // Mirrors `safeRunId` (background-runs-util.ts), which names the run files.
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 160) || "unknown";
}

/** Only "not there" is false. Any other error is a failure, not an absence. */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

/** Refuse any path that is not strictly inside `base`. */
function inside(base: string, ...parts: string[]): string {
  const root = normalize(resolve(base));
  const target = normalize(resolve(root, ...parts));
  if (target === root || !target.startsWith(root + sep)) {
    throw new Error(`refusing a path outside ${root}`);
  }
  return target;
}

class Report {
  readonly stores: Record<string, StoreCount> = {};
  readonly errors: string[] = [];
  constructor(readonly mode: DeletionMode) {}
  add(store: string, found: number, removed = 0): void {
    const entry = (this.stores[store] ??= { found: 0, removed: 0 });
    entry.found += found;
    entry.removed += removed;
  }
  fail(store: string, error: unknown): void {
    this.add(store, 0);
    this.errors.push(`${store}: ${errorText(error)}`);
  }
  async step(store: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.fail(store, error);
    }
  }
}

// ── Scope ────────────────────────────────────────────────────────────────

type RunRef = {
  runId: string;
  agentSlug: string | null;
  thread: string | null;
  resource: string | null;
  /** Queued or running, and written to recently: the run is still producing data. */
  active: boolean;
};

/** A run record untouched for this long is a leftover, not a run in progress. */
const ACTIVE_RUN_WINDOW_MS = 60 * 60 * 1000;

function memoryRef(memory: unknown): { thread: string | null; resource: string | null } {
  if (!memory || typeof memory !== "object") return { thread: null, resource: null };
  const record = memory as Record<string, unknown>;
  const thread =
    typeof record.thread === "string"
      ? record.thread
      : record.thread && typeof record.thread === "object" && typeof (record.thread as { id?: unknown }).id === "string"
        ? ((record.thread as { id: string }).id)
        : null;
  return { thread, resource: typeof record.resource === "string" ? record.resource : null };
}

async function readRunRefs(root: string): Promise<RunRef[]> {
  const dir = join(root, "data", "background-runs");
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const refs: RunRef[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    let text: string;
    try {
      text = await readFile(join(dir, name), "utf8");
    } catch (error) {
      if (isMissing(error)) continue; // removed while we were listing
      throw error;
    }
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(text) as Record<string, unknown>;
    } catch {
      continue; // a record mid-write or a stray file: not a run we can attribute
    }
    const runId = typeof record.runId === "string" ? record.runId : null;
    if (!runId) continue;
    const options = record.options && typeof record.options === "object" ? (record.options as Record<string, unknown>) : {};
    const updatedAt = typeof record.updatedAt === "string" ? Date.parse(record.updatedAt) : Number.NaN;
    refs.push({
      runId,
      agentSlug: typeof record.agentSlug === "string" ? record.agentSlug : null,
      ...memoryRef(options.memory),
      active:
        (record.status === "queued" || record.status === "running") &&
        Number.isFinite(updatedAt) &&
        Date.now() - updatedAt < ACTIVE_RUN_WINDOW_MS,
    });
  }
  return refs;
}

async function memoryTables(db: Client): Promise<Map<string, Set<string>>> {
  const tables = new Map<string, Set<string>>();
  const names = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
  for (const row of names.rows) {
    const name = String(row.name);
    if (!/^[a-zA-Z0-9_]+$/.test(name)) continue;
    const info = await db.execute(`PRAGMA table_info(${name})`);
    tables.set(name, new Set(info.rows.map((column) => String(column.name))));
  }
  return tables;
}

type Scope = {
  threads: string[];
  runs: string[];
  /** In-scope runs that are still going: purging now would miss what they write next. */
  activeRuns: string[];
  agentSlug: string | null;
  userIds: string[];
  wsUsers: string[];
};

async function resolveScope(
  deps: DeletionDeps,
  selector: DeletionSelector,
  tables: Map<string, Set<string>>,
): Promise<Scope> {
  const threads = new Set(selector.threadIds ?? []);
  const userIds = selector.userIds ?? [];
  const threadColumns = tables.get("mastra_threads");
  if (threadColumns?.has("metadata") && selector.agentSlug) {
    // Channel, assessment, eval and dispatch conversations record their agent;
    // ordinary web chats do not (the control plane supplies those ids).
    // A dispatch is matched on the agent that did the work (`target_agent`),
    // not the one that asked (`parent_agent`): that conversation is the other
    // agent's, and it outlives the one that asked.
    const slug = selector.agentSlug;
    const result = await deps.memoryDb.execute({
      sql: `SELECT id FROM mastra_threads
            WHERE json_valid(metadata) AND (
              json_extract(metadata, '$.channel_ownerId') = ?
              OR json_extract(metadata, '$.target_agent_slug') = ?
              OR json_extract(metadata, '$.target_agent') = ?)`,
      args: [slug, slug, slug],
    });
    for (const row of result.rows) threads.add(String(row.id));
  }
  if (threadColumns?.has("resourceId")) {
    for (const userId of userIds) {
      const result = await deps.memoryDb.execute({
        sql: `SELECT id FROM mastra_threads WHERE resourceId = ? OR resourceId LIKE ? ESCAPE '\\'`,
        args: [userId, `eval:${likeLiteral(userId)}:%`],
      });
      for (const row of result.rows) threads.add(String(row.id));
    }
  }

  const refs = await readRunRefs(deps.root);
  const runs = new Set(selector.runIds ?? []);
  const users = new Set(userIds);
  for (const ref of refs) {
    if (selector.agentSlug && ref.agentSlug === selector.agentSlug) {
      runs.add(ref.runId);
      if (ref.thread) threads.add(ref.thread);
    }
    if (ref.resource && users.has(ref.resource)) {
      runs.add(ref.runId);
      if (ref.thread) threads.add(ref.thread);
    }
  }
  for (const ref of refs) {
    if (ref.thread && threads.has(ref.thread)) runs.add(ref.runId);
  }
  return {
    threads: [...threads],
    runs: [...runs],
    activeRuns: refs.filter((ref) => ref.active && runs.has(ref.runId)).map((ref) => ref.runId),
    agentSlug: selector.agentSlug ?? null,
    userIds,
    wsUsers: (selector.wsUsers ?? []).map((name) => sanitizeWorkspaceSegment(name, "")).filter(isFolderName),
  };
}

// ── Memory (data/mastra.db) ──────────────────────────────────────────────

async function countOrDelete(
  db: Client,
  purge: boolean,
  table: string,
  where: string,
  args: InValue[],
): Promise<{ found: number; removed: number }> {
  const counted = await db.execute({ sql: `SELECT count(*) AS n FROM ${table} WHERE ${where}`, args });
  const found = Number(counted.rows[0]?.n ?? 0);
  if (!purge || found === 0) return { found, removed: 0 };
  const result = await db.execute({ sql: `DELETE FROM ${table} WHERE ${where}`, args });
  return { found, removed: Number(result.rowsAffected ?? 0) };
}

async function purgeMemory(
  deps: DeletionDeps,
  scope: Scope,
  tables: Map<string, Set<string>>,
  report: Report,
): Promise<void> {
  const db = deps.memoryDb;
  const purge = report.mode === "purge";
  const has = (table: string, ...columns: string[]) => {
    const found = tables.get(table);
    return Boolean(found && columns.every((column) => found.has(column)));
  };

  // Messages first: a failure in between leaves a thread that still lists, so
  // the retry finds it again, never orphan messages nothing points at.
  if (has("mastra_messages", "thread_id")) {
    await report.step("messages", async () => {
      for (const ids of chunks(scope.threads)) {
        const r = await countOrDelete(db, purge, "mastra_messages", `thread_id IN (${placeholders(ids.length)})`, ids);
        report.add("messages", r.found, r.removed);
      }
      report.add("messages", 0);
    });
  }
  if (has("mastra_threads", "id")) {
    await report.step("threads", async () => {
      for (const ids of chunks(scope.threads)) {
        const r = await countOrDelete(db, purge, "mastra_threads", `id IN (${placeholders(ids.length)})`, ids);
        report.add("threads", r.found, r.removed);
      }
      report.add("threads", 0);
    });
  }

  // Working memory is per person per agent: `<resourceId>#agent:<slug>`
  // (agent-scoped-storage.ts), with legacy rows at the bare resource id.
  if (has("mastra_resources", "id")) {
    await report.step("working_memory", async () => {
      if (scope.agentSlug) {
        const r = await countOrDelete(db, purge, "mastra_resources", `id LIKE ? ESCAPE '\\'`, [
          `%#agent:${likeLiteral(scope.agentSlug)}`,
        ]);
        report.add("working_memory", r.found, r.removed);
      }
      for (const userId of scope.userIds) {
        const r = await countOrDelete(db, purge, "mastra_resources", `id = ? OR id LIKE ? ESCAPE '\\'`, [
          userId,
          `${likeLiteral(userId)}#agent:%`,
        ]);
        report.add("working_memory", r.found, r.removed);
      }
      report.add("working_memory", 0);
    });
  }

  if (has("mastra_observational_memory", "lookupKey")) {
    await report.step("observational_memory", async () => {
      for (const ids of chunks(scope.threads)) {
        const keys = ids.map((id) => `thread:${id}`);
        const r = await countOrDelete(db, purge, "mastra_observational_memory", `lookupKey IN (${placeholders(keys.length)})`, keys);
        report.add("observational_memory", r.found, r.removed);
      }
      if (scope.agentSlug) {
        const r = await countOrDelete(db, purge, "mastra_observational_memory", `lookupKey LIKE ? ESCAPE '\\'`, [
          `resource:%#agent:${likeLiteral(scope.agentSlug)}`,
        ]);
        report.add("observational_memory", r.found, r.removed);
      }
      for (const userId of scope.userIds) {
        const r = await countOrDelete(db, purge, "mastra_observational_memory", `lookupKey = ? OR lookupKey LIKE ? ESCAPE '\\'`, [
          `resource:${userId}`,
          `resource:${likeLiteral(userId)}#agent:%`,
        ]);
        report.add("observational_memory", r.found, r.removed);
      }
      report.add("observational_memory", 0);
    });
  }

  // A run paused for approval keeps its state (messages and tool arguments).
  if (has("mastra_workflow_snapshot", "run_id")) {
    await report.step("workflow_snapshots", async () => {
      for (const ids of chunks(scope.runs)) {
        const r = await countOrDelete(db, purge, "mastra_workflow_snapshot", `run_id IN (${placeholders(ids.length)})`, ids);
        report.add("workflow_snapshots", r.found, r.removed);
      }
      if (has("mastra_workflow_snapshot", "resourceId")) {
        for (const ids of chunks(scope.userIds)) {
          const r = await countOrDelete(db, purge, "mastra_workflow_snapshot", `resourceId IN (${placeholders(ids.length)})`, ids);
          report.add("workflow_snapshots", r.found, r.removed);
        }
      }
      report.add("workflow_snapshots", 0);
    });
  }

  if (scope.agentSlug && has("mastra_experiments", "metadata")) {
    // Test runs keep each attempt's evidence (tool calls) in their report.
    await report.step("eval_runs", async () => {
      const r = await countOrDelete(
        db,
        purge,
        "mastra_experiments",
        `json_valid(metadata) AND json_extract(metadata, '$.agent_slug') = ?`,
        [scope.agentSlug as string],
      );
      report.add("eval_runs", r.found, r.removed);
    });
  }

  if (scope.agentSlug && has("mastra_channel_installations", "agentId")) {
    await report.step("channel_installations", async () => {
      const r = await countOrDelete(db, purge, "mastra_channel_installations", `agentId = ?`, [scope.agentSlug as string]);
      report.add("channel_installations", r.found, r.removed);
    });
  }
}

// ── Tool payloads inside stored messages (redact) ────────────────────────

function toolMatches(name: unknown, prefixes: readonly string[]): boolean {
  return typeof name === "string" && prefixes.some((prefix) => name.startsWith(prefix));
}

/**
 * Remove the arguments and results of matching tools from one stored message
 * (`MastraMessageContentV2`). Both copies go: `parts[].toolInvocation` and the
 * legacy top-level `toolInvocations[]`; and the AI SDK shape, a part typed
 * `tool-<name>` with `input` / `output`. Returns null when nothing matched.
 */
export function redactToolPayloads(content: unknown, prefixes: readonly string[]): { content: unknown; redacted: number } | null {
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  // One tool call is stored twice (a part and the legacy list): count it once.
  const calls = new Set<string>();
  const note = (id: unknown) => calls.add(typeof id === "string" && id ? id : `#${calls.size}`);
  const scrubInvocation = (invocation: unknown): unknown => {
    if (!invocation || typeof invocation !== "object") return invocation;
    const record = invocation as Record<string, unknown>;
    if (!toolMatches(record.toolName, prefixes)) return invocation;
    if (isRedacted(record.args) && (!("result" in record) || isRedacted(record.result))) return invocation;
    note(record.toolCallId);
    return {
      ...record,
      args: REDACTED_TOOL_PAYLOAD,
      ...("result" in record ? { result: REDACTED_TOOL_PAYLOAD } : {}),
      ...("errorText" in record ? { errorText: REDACTED_TOOL_PAYLOAD.reason } : {}),
    };
  };
  const record = content as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };
  if (Array.isArray(record.parts)) {
    next.parts = record.parts.map((part) => {
      if (!part || typeof part !== "object") return part;
      const p = part as Record<string, unknown>;
      if (p.type === "tool-invocation" && p.toolInvocation) {
        const scrubbed = scrubInvocation(p.toolInvocation);
        return scrubbed === p.toolInvocation ? part : { ...p, toolInvocation: scrubbed };
      }
      if (typeof p.type === "string" && p.type.startsWith("tool-") && toolMatches(p.type.slice(5), prefixes)) {
        if (isRedacted(p.input) && (!("output" in p) || isRedacted(p.output))) return part;
        note(p.toolCallId);
        return {
          ...p,
          input: REDACTED_TOOL_PAYLOAD,
          ...("output" in p ? { output: REDACTED_TOOL_PAYLOAD } : {}),
          ...("errorText" in p ? { errorText: REDACTED_TOOL_PAYLOAD.reason } : {}),
        };
      }
      return part;
    });
  }
  if (Array.isArray(record.toolInvocations)) {
    next.toolInvocations = record.toolInvocations.map(scrubInvocation);
  }
  return calls.size > 0 ? { content: next, redacted: calls.size } : null;
}

function isRedacted(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && (value as { removed?: unknown }).removed === true);
}

async function redactMessages(
  deps: DeletionDeps,
  scope: Scope,
  prefixes: readonly string[],
  tables: Map<string, Set<string>>,
  report: Report,
  apply: boolean,
  before: string | null,
): Promise<void> {
  const columns = tables.get("mastra_messages");
  if (!columns?.has("thread_id") || !columns.has("content")) return;
  // `createdAt` is an ISO string in today's store and epoch milliseconds in
  // older ones; compare each as what it is.
  if (before !== null && !columns.has("createdAt")) {
    // Without a time on the message its age is unknown; redacting all of
    // them would delete data that may still be kept.
    report.fail("tool_payloads", "messages carry no createdAt, so their age cannot be told");
    return;
  }
  const aged = before !== null;
  const ageSql = aged
    ? ` AND (CASE WHEN typeof(createdAt) IN ('integer', 'real') OR createdAt NOT GLOB '*[^0-9]*'
              THEN CAST(createdAt AS INTEGER) < ? ELSE datetime(createdAt) < datetime(?) END)`
    : "";
  const ageArgs: InValue[] = aged ? [Date.parse(before as string), before as string] : [];
  await report.step("tool_payloads", async () => {
    report.add("tool_payloads", 0);
    // A cheap text filter first, then the JSON is parsed to be sure.
    const likes = prefixes.flatMap((prefix) => [
      `%"toolName":"${likeLiteral(prefix)}%`,
      `%"type":"tool-${likeLiteral(prefix)}%`,
    ]);
    const likeSql = likes.map(() => `content LIKE ? ESCAPE '\\'`).join(" OR ");
    for (const ids of chunks(scope.threads, 200)) {
      const rows = await deps.memoryDb.execute({
        sql: `SELECT id, content FROM mastra_messages
              WHERE thread_id IN (${placeholders(ids.length)}) AND (${likeSql})${ageSql}`,
        args: [...ids, ...likes, ...ageArgs],
      });
      for (const row of rows.rows) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(row.content));
        } catch {
          continue;
        }
        const result = redactToolPayloads(parsed, prefixes);
        if (!result) continue;
        if (!apply) {
          report.add("tool_payloads", result.redacted);
          continue;
        }
        await deps.memoryDb.execute({
          sql: `UPDATE mastra_messages SET content = ? WHERE id = ?`,
          args: [JSON.stringify(result.content), String(row.id)],
        });
        report.add("tool_payloads", result.redacted, result.redacted);
      }
    }
  });
}

// ── Files ────────────────────────────────────────────────────────────────

async function listDirs(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

async function removePath(report: Report, store: string, path: string): Promise<void> {
  if (!(await exists(path))) return;
  if (report.mode !== "purge") {
    report.add(store, 1);
    return;
  }
  await rm(path, { recursive: true, force: true });
  report.add(store, 1, 1);
}

async function purgeFiles(deps: DeletionDeps, scope: Scope, report: Report): Promise<void> {
  const agentsBase = join(deps.root, "agents");

  // Thread folders: agents/<slug>/users/<person>/workspace/<threadId>/
  // (attachments, outputs, COMPACT.md, todos). Channel DMs have none.
  await report.step("thread_files", async () => {
    report.add("thread_files", 0);
    const wanted = new Set(scope.threads.map((id) => sanitizeWorkspaceSegment(id, "")).filter(isFolderName));
    if (wanted.size === 0) return;
    for (const slug of await listDirs(agentsBase)) {
      for (const user of await listDirs(join(agentsBase, slug, "users"))) {
        const workspace = join(agentsBase, slug, "users", user, "workspace");
        for (const name of await listDirs(workspace)) {
          if (wanted.has(name)) await removePath(report, "thread_files", inside(agentsBase, slug, "users", user, "workspace", name));
        }
      }
    }
  });

  if (scope.wsUsers.length > 0) {
    await report.step("user_files", async () => {
      report.add("user_files", 0);
      for (const slug of await listDirs(agentsBase)) {
        for (const user of scope.wsUsers) {
          // Strictly inside this agent's `users/`: never the folder itself or above.
          await removePath(report, "user_files", inside(join(agentsBase, slug, "users"), user));
        }
      }
    });
  }

  if (scope.agentSlug) {
    const slug = scope.agentSlug;
    await report.step("agent_files", async () => {
      report.add("agent_files", 0);
      const tree = inside(agentsBase, slug);
      if (await exists(tree)) {
        if (report.mode === "purge") {
          await removeAgentTree(deps.root, slug);
          report.add("agent_files", 1, 1);
        } else {
          report.add("agent_files", 1);
        }
      }
      // Kept outside the agent's folder, so removing the folder misses them.
      await removePath(report, "agent_files", inside(join(deps.root, "config", "lark-group-markers"), slug));
      // What LINE groups said since the agent last answered (line-group-log.ts).
      await removePath(report, "agent_files", inside(join(deps.root, "config", "line-group-log"), slug));
      await removePath(report, "agent_files", inside(join(deps.root, "channels", "wechat"), `${slug}.json`));
      if (report.mode === "purge") await deps.removeAgentExtras?.(slug);
    });
  }
}

// ── Background runs ──────────────────────────────────────────────────────

function runPaths(root: string, runId: string): { record: string; events: string; progress: string } {
  const safe = safeRunFileId(runId);
  return {
    record: join(root, "data", "background-runs", `${safe}.json`),
    events: join(root, "data", "background-run-events", `${safe}.ndjson`),
    progress: join(root, "data", "background-runs", "progress", `${createHash("sha256").update(runId).digest("hex")}.json`),
  };
}

/** True when a file contains any of the needles (streamed: run logs get large). */
export async function fileContainsAny(path: string, needles: readonly string[]): Promise<boolean> {
  if (needles.length === 0) return false;
  const longest = Math.max(...needles.map((needle) => needle.length));
  let tail = "";
  for await (const chunk of createReadStream(path, { encoding: "utf8", highWaterMark: 1 << 20 })) {
    const text = tail + chunk;
    if (needles.some((needle) => text.includes(needle))) return true;
    tail = text.slice(-longest);
  }
  return false;
}

/** How a tool id shows up in a run's event log, whichever chunk shape wrote it. */
export function toolNeedles(prefixes: readonly string[]): string[] {
  return prefixes.flatMap((prefix) => [`"toolName":"${prefix}`, `\\"toolName\\":\\"${prefix}`]);
}

async function purgeRuns(
  deps: DeletionDeps,
  scope: Scope,
  report: Report,
  prefixes: readonly string[] | null,
  before: string | null = null,
): Promise<void> {
  const purge = report.mode !== "plan";
  const cutoff = before ? Date.parse(before) : null;
  await report.step("run_logs", async () => {
    report.add("run_logs", 0);
    const needles = prefixes ? toolNeedles(prefixes) : [];
    for (const runId of scope.runs) {
      const { events } = runPaths(deps.root, runId);
      if (!(await exists(events))) continue;
      // With a cutoff, a log last written at or after it is not old enough yet.
      if (cutoff !== null && (await stat(events)).mtimeMs >= cutoff) continue;
      // Redact keeps the logs of runs that never touched the connection.
      if (prefixes && !(await fileContainsAny(events, needles))) continue;
      if (purge) await rm(events, { force: true });
      report.add("run_logs", 1, purge ? 1 : 0);
    }
  });
  if (prefixes) return;
  // Records last: they are how a retry finds this agent's runs again.
  await report.step("run_records", async () => {
    report.add("run_records", 0);
    for (const runId of scope.runs) {
      const { record, progress } = runPaths(deps.root, runId);
      for (const path of [progress, record]) {
        if (!(await exists(path))) continue;
        if (purge) await rm(path, { force: true });
        report.add("run_records", 1, purge ? 1 : 0);
      }
    }
  });
}

// ── Activity records (data/observability.duckdb) ─────────────────────────

export type ActivityScope = {
  agentSlug?: string | null;
  threadIds?: readonly string[];
  runIds?: readonly string[];
  userIds?: readonly string[];
};

function inList(column: string, values: readonly string[]): string | null {
  if (values.length === 0) return null;
  return `${column} IN (${values.map(lit).join(", ")})`;
}

/**
 * The rows of one activity table (or archived partition) that belong to the
 * scope, as a SQL condition over the columns that table really has. Null when
 * nothing in the scope can match it.
 */
export function activityScopeCondition(columns: ReadonlySet<string>, scope: ActivityScope): string | null {
  const parts: string[] = [];
  if (scope.agentSlug) {
    for (const prefix of ["entity", "parentEntity", "rootEntity"]) {
      if (columns.has(`${prefix}Type`) && columns.has(`${prefix}Id`)) {
        parts.push(`(${prefix}Type = 'agent' AND ${prefix}Id = ${lit(scope.agentSlug)})`);
      }
    }
  }
  const threads = scope.threadIds ?? [];
  if (columns.has("threadId")) for (const ids of chunks(threads, 1000)) parts.push(inList("threadId", ids) as string);
  if (columns.has("sessionId")) for (const ids of chunks(threads, 1000)) parts.push(inList("sessionId", ids) as string);
  const runs = scope.runIds ?? [];
  if (columns.has("runId")) for (const ids of chunks(runs, 1000)) parts.push(inList("runId", ids) as string);
  const users = scope.userIds ?? [];
  for (const column of ["userId", "resourceId"]) {
    if (columns.has(column)) for (const ids of chunks(users, 1000)) parts.push(inList(column, ids) as string);
  }
  return parts.length > 0 ? `(${parts.join(" OR ")})` : null;
}

/** Tool spans whose id starts with one of the prefixes. */
export function activityToolCondition(columns: ReadonlySet<string>, prefixes: readonly string[]): string | null {
  if (!columns.has("entityType") || !columns.has("entityId") || prefixes.length === 0) return null;
  const likes = prefixes.map((prefix) => `starts_with(entityId, ${lit(prefix)})`).join(" OR ");
  return `(entityType = 'tool' AND (${likes}))`;
}

/** The table's columns, or null when it has not been created yet. A failing store throws. */
async function activityColumns(db: ActivityDb, table: string): Promise<Set<string> | null> {
  const rows = await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_name = ${lit(table)} AND table_catalog = current_database() AND table_schema = current_schema()`,
  );
  return rows.length > 0 ? new Set(rows.map((row) => String(row.column_name))) : null;
}

async function purgeActivity(
  deps: DeletionDeps,
  scope: Scope,
  report: Report,
  prefixes: readonly string[] | null,
  before: string | null = null,
): Promise<void> {
  const db = deps.activityDb;
  if (!db) return;
  const purge = report.mode !== "plan";
  await report.step("activity_records", async () => {
    report.add("activity_records", 0);
    const activityScope: ActivityScope = {
      agentSlug: scope.agentSlug,
      threadIds: scope.threads,
      runIds: scope.runs,
      userIds: scope.userIds,
    };
    // A trace is deleted whole: a tool's result is copied into the model
    // steps after it and into the run's output, so its own span is not enough.
    const spanColumns = await activityColumns(db, "span_events");
    let traceIds: string[] = [];
    if (spanColumns?.has("traceId")) {
      const scoped = activityScopeCondition(spanColumns, activityScope);
      const tools = prefixes ? activityToolCondition(spanColumns, prefixes) : null;
      // A redact follows the tool's traces INSIDE the scope. With no scope
      // condition it would take every agent's traces of that tool.
      if (prefixes && (!tools || !scoped)) return;
      const conditions: string[] = [];
      if (scoped) conditions.push(`traceId IN (SELECT DISTINCT traceId FROM span_events WHERE ${scoped})`);
      if (tools) conditions.push(`traceId IN (SELECT DISTINCT traceId FROM span_events WHERE ${tools})`);
      if (before && spanColumns.has("timestamp")) {
        // A whole trace is old once its last event is: never half of one.
        conditions.push(
          `traceId IN (SELECT traceId FROM span_events GROUP BY traceId HAVING max(timestamp) < TIMESTAMP ${lit(sqlTimestamp(before))})`,
        );
      }
      if (conditions.length > 0) {
        const rows = await db.query<{ traceId: string }>(
          `SELECT DISTINCT traceId FROM span_events WHERE ${conditions.join(" AND ")}`,
        );
        traceIds = rows.map((row) => String(row.traceId));
      }
    }

    let removedAny = false;
    // Spans last: they are how a retry finds these traces again. Cleared
    // first, a failure in a later table would strand that table's rows.
    const order = [...ACTIVITY_TABLES.filter((table) => table !== "span_events"), "span_events"] as const;
    for (const table of order) {
      const columns = table === "span_events" ? spanColumns : await activityColumns(db, table);
      if (!columns) continue;
      // Rows with no trace (metrics, logs) are matched on their own columns.
      // Redact never does this: it only follows the traces that used the tool.
      const own = prefixes ? null : activityScopeCondition(columns, activityScope);
      const conditions: string[] = own ? [own] : [];
      if (columns.has("traceId")) {
        for (const ids of chunks(traceIds, 1000)) {
          // "AND NOT own" keeps a plan's count exact: no row is counted twice.
          const inTrace = inList("traceId", ids) as string;
          conditions.push(own ? `${inTrace} AND NOT COALESCE(${own}, FALSE)` : inTrace);
        }
      }
      for (const condition of conditions) {
        const counted = await db.query<{ n: number | bigint }>(`SELECT count(*) AS n FROM ${table} WHERE ${condition}`);
        const found = Number(counted[0]?.n ?? 0);
        if (found === 0) continue;
        if (purge) {
          await db.execute(`DELETE FROM ${table} WHERE ${condition}`);
          removedAny = true;
        }
        report.add("activity_records", found, purge ? found : 0);
      }
    }
    if (removedAny) {
      await db.execute("CHECKPOINT");
      await deps.onActivityDeleted?.();
    }
  });
}

// ── Entry point ──────────────────────────────────────────────────────────

/**
 * Plan, purge or redact. Never throws for a store that fails: the failure is
 * in `errors` and every other store is still attempted, so one stuck file
 * cannot keep the rest of a person's data around.
 */
export async function runDataDeletion(
  deps: DeletionDeps,
  selector: DeletionSelector,
  mode: DeletionMode,
): Promise<DeletionReport> {
  const report = new Report(mode);
  const prefixes = selector.toolPrefixes ?? [];
  if (mode === "redact" && prefixes.length === 0) {
    throw new Error("redact needs toolPrefixes");
  }

  const tables = await memoryTables(deps.memoryDb);
  const scope = await resolveScope(deps, selector, tables);
  if (mode === "purge" && scope.activeRuns.length > 0) {
    // Whatever such a run writes next would land after the purge and after
    // the check that follows it. Come back when it has finished.
    throw new Error(`${scope.activeRuns.length} runs in scope are still in progress`);
  }

  // A plan with tool prefixes previews a redact; otherwise it previews a purge.
  const redacting = mode === "redact" || (mode === "plan" && prefixes.length > 0);
  if (redacting) {
    const before = selector.before ?? null;
    if (scope.agentSlug && prefixes.some(prefix => "tiktok_post".startsWith(prefix))) {
      await report.step("tiktok_post_forms", async () => {
        const dir = inside(join(deps.root, "agents"), scope.agentSlug!, "tiktok-post-forms");
        let names: string[];
        try { names = await readdir(dir); } catch (error) { if (isMissing(error)) return; throw error; }
        for (const name of names) {
          if (!/^[0-9a-f-]{36}\.json$/i.test(name)) continue;
          const file = join(dir, name);
          if (before && (await stat(file)).mtimeMs >= Date.parse(before)) continue;
          if (mode === "redact") await rm(file, { force: true });
          report.add("tiktok_post_forms", 1, mode === "redact" ? 1 : 0);
        }
      });
    }
    await purgeActivity(deps, scope, report, prefixes, before);
    await redactMessages(deps, scope, prefixes, tables, report, mode === "redact", before);
    await purgeRuns(deps, scope, report, prefixes, before);
  } else {
    // Order matters for retries: the run records and the threads are how a
    // later call finds this scope again, so they go last.
    await purgeActivity(deps, scope, report, null);
    await purgeFiles(deps, scope, report);
    await report.step("coding_sessions", async () => {
      const { found, removed } = await deleteCodingSessions(
        deps.root,
        { agentSlug: scope.agentSlug, threadIds: scope.threads, userIds: scope.userIds },
        mode === "purge",
      );
      report.add("coding_sessions", found, removed);
    });
    await purgeMemory(deps, scope, tables, report);
    await purgeRuns(deps, scope, report, null);
  }

  return {
    mode,
    threadIds: scope.threads,
    runIds: scope.runs,
    stores: report.stores,
    errors: report.errors,
  };
}

/** What is still there after a deletion: empty when the deletion is complete. */
export function remainingAfterDeletion(report: DeletionReport): Record<string, number> {
  const left: Record<string, number> = {};
  for (const [store, count] of Object.entries(report.stores)) {
    const remaining = report.mode === "plan" ? count.found : count.found - count.removed;
    if (remaining > 0) left[store] = remaining;
  }
  return left;
}
