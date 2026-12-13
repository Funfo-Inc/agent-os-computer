/**
 * Workspace-ops report endpoints (`/admin/ops/*`) — the runtime-local halves
 * of the admin-only `agent_report` / `volume_report` / `security_report`
 * tools (docs/plans/admin-agent-ops-redesign.md). All three are READ-ONLY:
 * they aggregate what already exists (traces, the volume, agent configs) and
 * never mutate anything.
 *
 * They live as HTTP endpoints rather than in-tool code because the reports
 * need `RuntimeState` (the observability store, the agent rows) which tools
 * don't hold — the tools call these on loopback with the gateway secret, the
 * same pattern `tool_catalog_list` → `/admin/catalog/tools` uses. That also
 * makes each report probe-able directly during debugging.
 */

import type { HonoBindings, HonoVariables } from "@mastra/hono";
import type { Hono } from "hono";
import type { Dirent } from "node:fs";
import { lstat, readdir, readFile, statfs } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { RuntimeState } from "../agents.js";
import { listLiveTraces, traceVolume } from "../observability-live-list.js";
import { isSecretSetForAgent } from "../secrets.js";
import { authWarningsForToolNames } from "../tools/auth-requirements.js";
import {
  foldUsageByPerson,
  loadRunUsageGroups,
  type RunUsageGroup,
} from "../usage-by-person.js";

type RuntimeApp = Hono<{ Bindings: HonoBindings; Variables: HonoVariables }>;

// --- agent report ------------------------------------------------------------

const REPORT_DAYS_DEFAULT = 7;
const REPORT_DAYS_MAX = 90;

// The token metrics Mastra records per model call. Same names the control
// plane's usage page reads (src/lib/usage/runtime-usage.ts) — one vocabulary.
const TOKEN_INPUT_METRIC = "mastra_model_total_input_tokens";
const TOKEN_OUTPUT_METRIC = "mastra_model_total_output_tokens";

export type AgentRunAggregate = {
  /** rootEntityName from the trace — the agent as observability names it. */
  name: string;
  /** The matching agent row's slug, when the name resolves to one. */
  slug: string | null;
  runs: number;
  succeeded: number;
  errored: number;
  running: number;
  avgDurationMs: number | null;
  lastRunAt: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};

type MutableAggregate = {
  runs: number;
  succeeded: number;
  errored: number;
  running: number;
  durationMsTotal: number;
  durationRuns: number;
  lastRunAt: number | null;
};

/**
 * Per-agent run stats, folded from the same run groups the per-person
 * breakdown uses (usage-by-person.ts). Keyed by the root span's agent name —
 * the dimension the token metrics group by, so the two join.
 *
 * This replaced paging the stock `listTraces`, which broke twice over: the
 * installed Mastra caps `perPage` at 100 (the old 200 threw a ZodError, so
 * every agent_report call 500'd), and it aggregates every payload column per
 * run — the query that OOM'd the audit page and the retention sweeper
 * (observability-live-list.ts). One payload-free GROUP BY has no page cap.
 */
export function foldAgentRuns(groups: readonly RunUsageGroup[]): Map<string, MutableAggregate> {
  const byAgent = new Map<string, MutableAggregate>();
  for (const group of groups) {
    const name = group.agentName || group.agentId || "(unknown)";
    const agg =
      byAgent.get(name) ??
      ({
        runs: 0,
        succeeded: 0,
        errored: 0,
        running: 0,
        durationMsTotal: 0,
        durationRuns: 0,
        lastRunAt: null,
      } satisfies MutableAggregate);
    agg.runs += group.runs;
    agg.errored += group.errored;
    agg.running += group.running;
    agg.succeeded += group.runs - group.errored - group.running;
    agg.durationMsTotal += group.durationMsTotal;
    agg.durationRuns += group.durationRuns;
    if (group.lastRunAt !== null && (agg.lastRunAt === null || group.lastRunAt > agg.lastRunAt)) {
      agg.lastRunAt = group.lastRunAt;
    }
    byAgent.set(name, agg);
  }
  return byAgent;
}

type MetricBreakdownLike = {
  groups?: Array<{
    dimensions?: Record<string, string | null> | null;
    value?: number;
    estimatedCost?: number | null;
    costUnit?: string | null;
  }>;
};

/** Sum a token-metric breakdown into per-name totals. */
function foldTokenGroups(
  tokens: Map<string, { inputTokens: number; outputTokens: number }>,
  breakdown: MetricBreakdownLike,
  dimension: "rootEntityName" | "entityName",
  field: "inputTokens" | "outputTokens",
): void {
  for (const group of breakdown.groups ?? []) {
    const name = group.dimensions?.[dimension];
    if (typeof name !== "string" || name.length === 0) continue;
    const entry = tokens.get(name) ?? { inputTokens: 0, outputTokens: 0 };
    entry[field] += typeof group.value === "number" && Number.isFinite(group.value) ? group.value : 0;
    tokens.set(name, entry);
  }
}

// --- volume report -----------------------------------------------------------

/** fs entries (files + dirs) one report may visit before it stops walking. */
const WALK_ENTRY_BUDGET = 120_000;
const WALK_MAX_DEPTH = 16;
const TOP_FILES = 15;
/** A per-thread workspace dir untouched this long is reported as stale. */
const STALE_THREAD_DAYS = 30;

type WalkBudget = { left: number; truncated: boolean };

type TopFile = { path: string; bytes: number };

/** Keep the N largest files seen, smallest-first so eviction is O(1)-ish. */
function noteTopFile(top: TopFile[], path: string, bytes: number): void {
  if (top.length < TOP_FILES) {
    top.push({ path, bytes });
    top.sort((a, b) => a.bytes - b.bytes);
    return;
  }
  if (bytes <= top[0]!.bytes) return;
  top[0] = { path, bytes };
  top.sort((a, b) => a.bytes - b.bytes);
}

/**
 * du(1) for one directory: total bytes + file count, bounded by the shared
 * entry budget. Symlinks are counted as their own link size and never
 * followed — a link out of the volume must not pull external trees in.
 */
export async function walkDu(
  dir: string,
  budget: WalkBudget,
  root?: string,
  top?: TopFile[],
  depth = 0,
): Promise<{ bytes: number; files: number }> {
  if (budget.left <= 0 || depth > WALK_MAX_DEPTH) {
    budget.truncated = true;
    return { bytes: 0, files: 0 };
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return { bytes: 0, files: 0 };
  }
  let bytes = 0;
  let files = 0;
  for (const entry of entries) {
    if (budget.left <= 0) {
      budget.truncated = true;
      break;
    }
    budget.left -= 1;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await walkDu(full, budget, root, top, depth + 1);
      bytes += sub.bytes;
      files += sub.files;
      continue;
    }
    try {
      const st = await lstat(full);
      bytes += st.size;
      files += 1;
      if (top && root && st.isFile()) {
        noteTopFile(top, relative(root, full).split(sep).join("/"), st.size);
      }
    } catch {
      // Raced deletion — skip.
    }
  }
  return { bytes, files };
}

/**
 * Walk one agent's `users/` tree with thread-dir awareness: total size plus
 * how much of it sits in per-thread workspace dirs whose mtime is older than
 * the stale cutoff. Layout: `users/<user>/workspace/<threadId>/…`
 * (config.ts `ensureAgentTree` / workspace.ts).
 */
async function walkUsersTree(
  usersDir: string,
  budget: WalkBudget,
  staleCutoffMs: number,
  root: string,
  top: TopFile[],
): Promise<{ bytes: number; files: number; staleThreadDirs: number; staleBytes: number }> {
  let bytes = 0;
  let files = 0;
  let staleThreadDirs = 0;
  let staleBytes = 0;
  let userEntries;
  try {
    userEntries = await readdir(usersDir, { withFileTypes: true });
  } catch {
    return { bytes: 0, files: 0, staleThreadDirs: 0, staleBytes: 0 };
  }
  for (const userEntry of userEntries) {
    const userDir = join(usersDir, userEntry.name);
    if (!userEntry.isDirectory()) {
      const st = await lstat(userDir).catch(() => null);
      if (st) {
        bytes += st.size;
        files += 1;
      }
      continue;
    }
    let children;
    try {
      children = await readdir(userDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      const childPath = join(userDir, child.name);
      if (child.name !== "workspace" || !child.isDirectory()) {
        const sub = child.isDirectory()
          ? await walkDu(childPath, budget, root, top)
          : await lstat(childPath)
              .then((st) => ({ bytes: st.size, files: 1 }))
              .catch(() => ({ bytes: 0, files: 0 }));
        bytes += sub.bytes;
        files += sub.files;
        continue;
      }
      let threadDirs;
      try {
        threadDirs = await readdir(childPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const threadEntry of threadDirs) {
        const threadPath = join(childPath, threadEntry.name);
        if (!threadEntry.isDirectory()) {
          const st = await lstat(threadPath).catch(() => null);
          if (st) {
            bytes += st.size;
            files += 1;
          }
          continue;
        }
        const st = await lstat(threadPath).catch(() => null);
        const sub = await walkDu(threadPath, budget, root, top);
        bytes += sub.bytes;
        files += sub.files;
        if (st && st.mtimeMs < staleCutoffMs) {
          staleThreadDirs += 1;
          staleBytes += sub.bytes;
        }
      }
    }
  }
  return { bytes, files, staleThreadDirs, staleBytes };
}

// --- security report ---------------------------------------------------------

/**
 * Secret-shaped token patterns. Curated for precision over recall: every
 * pattern here is a well-known credential FORMAT (not a generic "key=" grep),
 * so a hit is worth a human look. All linear-time.
 */
const SECRET_PATTERNS: ReadonlyArray<{ kind: string; re: RegExp }> = [
  { kind: "openai_api_key", re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { kind: "aws_access_key_id", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: "github_token", re: /\b(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  { kind: "google_api_key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { kind: "slack_token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { kind: "private_key_block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export type SecretFinding = { kind: string; masked: string };

/**
 * Scan one text blob for secret-shaped tokens. Returns at most one finding
 * per pattern kind, and NEVER the matched value — a 6-char prefix only, so
 * the report itself cannot become the leak.
 */
export function scanTextForSecrets(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const { kind, re } of SECRET_PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;
    findings.push({ kind, masked: `${match[0].slice(0, 6)}…` });
  }
  return findings;
}

/** Files the secret scan may read per report. */
const SCAN_FILE_BUDGET = 2_000;
const SCAN_MAX_FILE_BYTES = 256 * 1024;
const SCAN_FINDINGS_CAP = 50;
/**
 * Directory names the scan skips. `.config` and `run` hold CLI homes whose
 * whole job is storing tokens (gws/gh/codex/claude-code) — flagging those
 * is pure noise; the du walk still counts their size.
 */
const SCAN_SKIP_DIRS = new Set([".config", "run", "node_modules", ".git"]);

type ScanState = {
  filesLeft: number;
  findings: Array<{ path: string } & SecretFinding>;
  truncated: boolean;
};

function looksBinary(buf: Buffer): boolean {
  const probe = buf.subarray(0, 1024);
  return probe.includes(0);
}

async function scanTreeForSecrets(
  dir: string,
  root: string,
  scan: ScanState,
  depth = 0,
): Promise<void> {
  if (scan.filesLeft <= 0 || scan.findings.length >= SCAN_FINDINGS_CAP || depth > WALK_MAX_DEPTH) {
    if (scan.filesLeft <= 0) scan.truncated = true;
    return;
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (scan.filesLeft <= 0 || scan.findings.length >= SCAN_FINDINGS_CAP) {
      if (scan.filesLeft <= 0) scan.truncated = true;
      return;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SCAN_SKIP_DIRS.has(entry.name)) continue;
      await scanTreeForSecrets(full, root, scan, depth + 1);
      continue;
    }
    if (!entry.isFile()) continue;
    const st = await lstat(full).catch(() => null);
    if (!st || st.size === 0 || st.size > SCAN_MAX_FILE_BYTES) continue;
    scan.filesLeft -= 1;
    let buf;
    try {
      buf = await readFile(full);
    } catch {
      continue;
    }
    if (looksBinary(buf)) continue;
    for (const finding of scanTextForSecrets(buf.toString("utf8"))) {
      scan.findings.push({ path: relative(root, full).split(sep).join("/"), ...finding });
      if (scan.findings.length >= SCAN_FINDINGS_CAP) break;
    }
  }
}

// --- routes ------------------------------------------------------------------

export function registerOpsRoutes(
  app: RuntimeApp,
  input: { root: string; state: RuntimeState },
): void {
  const { root, state } = input;

  // The audit Traces LIST. Not Mastra's `/api/observability/traces`: that
  // reconstruction aggregates FULL payloads per span and a 25-row page of
  // megabyte-scale inputs blows the DuckDB memory budget (see
  // observability-live-list.ts). Same query-param shape as the stock route so
  // the control plane only swaps the path.
  app.get("/admin/ops/traces-list", async (c) => {
    let window: { start?: string; end?: string } = {};
    try {
      window = JSON.parse(c.req.query("startedAt") ?? "{}") as typeof window;
    } catch {
      return c.json({ error: "startedAt must be JSON {start, end}" }, 400);
    }
    if (!window.start || !window.end) {
      return c.json({ error: "startedAt.start and startedAt.end are required" }, 400);
    }
    const statusRaw = c.req.query("status");
    const status =
      statusRaw === "success" || statusRaw === "error" || statusRaw === "running"
        ? statusRaw
        : undefined;
    try {
      const result = await listLiveTraces(state.observabilityDb, {
        start: window.start,
        end: window.end,
        page: Number.parseInt(c.req.query("page") ?? "0", 10) || 0,
        perPage: Number.parseInt(c.req.query("perPage") ?? "25", 10) || 25,
        direction: c.req.query("direction") === "ASC" ? "ASC" : "DESC",
        status,
      });
      return c.json(result);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  // Runs per agent over a window for the Audit Overview, counted without
  // reading a single payload (observability-live-list.ts `traceVolume`). The
  // Overview used to count a 100-root page of the stock `/api/observability/traces`
  // for this, every minute, full payloads and all.
  app.get("/admin/ops/trace-volume", async (c) => {
    let window: { start?: string; end?: string } = {};
    try {
      window = JSON.parse(c.req.query("startedAt") ?? "{}") as typeof window;
    } catch {
      return c.json({ error: "startedAt must be JSON {start, end}" }, 400);
    }
    if (!window.start || !window.end) {
      return c.json({ error: "startedAt.start and startedAt.end are required" }, 400);
    }
    try {
      const result = await traceVolume(state.observabilityDb, {
        start: window.start,
        end: window.end,
        entityType: c.req.query("entityType") || undefined,
      });
      return c.json(result);
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 500);
    }
  });

  app.get("/admin/ops/agent-report", async (c) => {
    const daysRaw = Number.parseInt(c.req.query("days") ?? "", 10);
    const days =
      Number.isFinite(daysRaw) && daysRaw >= 1
        ? Math.min(daysRaw, REPORT_DAYS_MAX)
        : REPORT_DAYS_DEFAULT;
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);

    const store = await state.storage
      .getStore("observability")
      .catch(() => undefined);
    if (!store) {
      return c.json({
        available: false,
        reason: "observability storage is not configured on this runtime",
      });
    }

    // Every run in the window, grouped by agent × person × lane markers — the
    // one read behind both the per-agent stats and the per-person breakdown.
    // A failure here is reported as JSON so the tool can say what broke (an
    // unhandled throw reaches it as a bare 500, "unknown error").
    let groups: RunUsageGroup[];
    try {
      groups = await loadRunUsageGroups(state.observabilityDb, {
        start: start.toISOString(),
        end: end.toISOString(),
      });
    } catch (error) {
      return c.json(
        { error: `run records could not be read: ${error instanceof Error ? error.message : String(error)}` },
        500,
      );
    }
    const byAgent = foldAgentRuns(groups);

    // Token totals per agent, best-effort: the report is still useful without
    // them, and a metrics-less store must not fail the whole call. Grouped by
    // rootEntityName with the entityName fallback the usage page uses (spans
    // recorded before root-entity attribution landed carry only entityName).
    const tokens = new Map<string, { inputTokens: number; outputTokens: number }>();
    let costTotal: number | null = null;
    let costUnit: string | null = null;
    try {
      const breakdown = (name: string, dimension: "rootEntityName" | "entityName") =>
        store.getMetricBreakdown({
          name: [name],
          groupBy: [dimension],
          aggregation: "sum",
          filters: { timestamp: { start, end } },
        });
      let dimension: "rootEntityName" | "entityName" = "rootEntityName";
      let input = await breakdown(TOKEN_INPUT_METRIC, dimension);
      let output = await breakdown(TOKEN_OUTPUT_METRIC, dimension);
      const named = (r: MetricBreakdownLike) =>
        (r.groups ?? []).filter((g) => typeof g.dimensions?.[dimension] === "string").length;
      if (named(input) + named(output) === 0) {
        dimension = "entityName";
        input = await breakdown(TOKEN_INPUT_METRIC, dimension);
        output = await breakdown(TOKEN_OUTPUT_METRIC, dimension);
      }
      foldTokenGroups(tokens, input, dimension, "inputTokens");
      foldTokenGroups(tokens, output, dimension, "outputTokens");
      for (const group of [...(input.groups ?? []), ...(output.groups ?? [])]) {
        if (typeof group.estimatedCost === "number") {
          costTotal = (costTotal ?? 0) + group.estimatedCost;
        }
        if (!costUnit && group.costUnit) costUnit = group.costUnit;
      }
    } catch {
      // Metrics unavailable — run counts alone still make the report.
    }

    // An agent may appear in metrics but not traces (or vice versa) — union.
    const names = new Set([...byAgent.keys(), ...tokens.keys()]);
    const bySlugOrName = new Map<string, string>();
    for (const row of state.rows) {
      bySlugOrName.set(row.slug, row.slug);
      if (row.name) bySlugOrName.set(row.name, row.slug);
    }
    const agents: AgentRunAggregate[] = [...names]
      .map((name) => {
        const agg = byAgent.get(name);
        const tok = tokens.get(name) ?? { inputTokens: 0, outputTokens: 0 };
        return {
          name,
          slug: bySlugOrName.get(name) ?? null,
          runs: agg?.runs ?? 0,
          succeeded: agg?.succeeded ?? 0,
          errored: agg?.errored ?? 0,
          running: agg?.running ?? 0,
          avgDurationMs:
            agg && agg.durationRuns > 0
              ? Math.round(agg.durationMsTotal / agg.durationRuns)
              : null,
          lastRunAt: agg?.lastRunAt != null ? new Date(agg.lastRunAt).toISOString() : null,
          inputTokens: tok.inputTokens,
          outputTokens: tok.outputTokens,
          totalTokens: tok.inputTokens + tok.outputTokens,
        };
      })
      .sort((a, b) => b.runs - a.runs || b.totalTokens - a.totalTokens || a.name.localeCompare(b.name));

    // Who used which agents, split web / background / channel.
    const usage = foldUsageByPerson(groups, state.rows);

    const totals = agents.reduce(
      (acc, a) => ({
        runs: acc.runs + a.runs,
        succeeded: acc.succeeded + a.succeeded,
        errored: acc.errored + a.errored,
        running: acc.running + a.running,
        inputTokens: acc.inputTokens + a.inputTokens,
        outputTokens: acc.outputTokens + a.outputTokens,
        totalTokens: acc.totalTokens + a.totalTokens,
      }),
      { runs: 0, succeeded: 0, errored: 0, running: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    );

    return c.json({
      available: true,
      period: { days, start: start.toISOString(), end: end.toISOString() },
      totals: {
        ...totals,
        estimatedCost: costTotal,
        costUnit,
      },
      agents,
      byLane: usage.byLane,
      byPerson: usage.byPerson,
    });
  });

  app.get("/admin/ops/volume-report", async (c) => {
    const budget: WalkBudget = { left: WALK_ENTRY_BUDGET, truncated: false };
    const top: TopFile[] = [];
    const staleCutoffMs = Date.now() - STALE_THREAD_DAYS * 86_400_000;

    let volume: { totalBytes: number; freeBytes: number; usedBytes: number } | null = null;
    try {
      const s = await statfs(root);
      const totalBytes = s.bsize * s.blocks;
      const freeBytes = s.bsize * s.bavail;
      volume = { totalBytes, freeBytes, usedBytes: totalBytes - freeBytes };
    } catch {
      // statfs can fail on exotic mounts; the walk below still reports.
    }

    const knownSlugs = new Set(state.rows.map((row) => row.slug));
    const agentsDir = join(root, "agents");
    const agentDirs: Dirent[] = await readdir(agentsDir, { withFileTypes: true }).catch(() => []);
    const agents: Array<{
      slug: string;
      registered: boolean;
      totalBytes: number;
      workspaceBytes: number;
      skillsBytes: number;
      configBytes: number;
      staleThreadDirs: number;
      staleThreadBytes: number;
    }> = [];
    for (const entry of agentDirs) {
      if (!entry.isDirectory()) continue;
      const slug = entry.name;
      const agentRoot = join(agentsDir, slug);
      let children;
      try {
        children = await readdir(agentRoot, { withFileTypes: true });
      } catch {
        continue;
      }
      let workspaceBytes = 0;
      let skillsBytes = 0;
      let configBytes = 0;
      let otherBytes = 0;
      let staleThreadDirs = 0;
      let staleThreadBytes = 0;
      for (const child of children) {
        const childPath = join(agentRoot, child.name);
        if (child.isDirectory() && child.name === "users") {
          const users = await walkUsersTree(childPath, budget, staleCutoffMs, root, top);
          workspaceBytes += users.bytes;
          staleThreadDirs += users.staleThreadDirs;
          staleThreadBytes += users.staleBytes;
          continue;
        }
        const sub = child.isDirectory()
          ? await walkDu(childPath, budget, root, top)
          : await lstat(childPath)
              .then((st) => ({ bytes: st.size, files: 1 }))
              .catch(() => ({ bytes: 0, files: 0 }));
        if (child.name === "skills") skillsBytes += sub.bytes;
        else if (child.name === ".config") configBytes += sub.bytes;
        else otherBytes += sub.bytes;
      }
      agents.push({
        slug,
        registered: knownSlugs.has(slug),
        totalBytes: workspaceBytes + skillsBytes + configBytes + otherBytes,
        workspaceBytes,
        skillsBytes,
        configBytes,
        staleThreadDirs,
        staleThreadBytes,
      });
    }
    agents.sort((a, b) => b.totalBytes - a.totalBytes);

    const duChild = async (name: string) => (await walkDu(join(root, name), budget, root, top)).bytes;
    const data = {
      totalBytes: await duChild("data"),
      // The two databases separately — they are the usual growth suspects.
      mastraDbBytes: await lstat(join(root, "data", "mastra.db"))
        .then((st) => st.size)
        .catch(() => 0),
      observabilityDbBytes: await lstat(join(root, "data", "observability.duckdb"))
        .then((st) => st.size)
        .catch(() => 0),
    };
    const tenant = {
      skillsBytes: await duChild("skills"),
      projectsBytes: await duChild("projects"),
      catalogBytes: await duChild("catalog"),
      binBytes: await duChild("bin"),
    };

    return c.json({
      volume,
      agents,
      data,
      tenant,
      staleThreadDays: STALE_THREAD_DAYS,
      topFiles: [...top].sort((a, b) => b.bytes - a.bytes),
      truncated: budget.truncated,
    });
  });

  app.get("/admin/ops/security-report", async (c) => {
    // 1. Attached tools whose credentials are missing — the auth_warnings
    //    check (agent_create/agent_update) swept across the whole roster.
    const credentialWarnings: Array<{ slug: string; warnings: string[] }> = [];
    for (const row of state.rows) {
      const warnings = authWarningsForToolNames(row.tool_names ?? [], (key) =>
        isSecretSetForAgent(key, row.slug),
      );
      if (warnings.length > 0) credentialWarnings.push({ slug: row.slug, warnings });
    }

    // 2. Secret-shaped strings in agent workspace files and Project bundles.
    //    CLI config homes are skipped by design (SCAN_SKIP_DIRS).
    const scan: ScanState = { filesLeft: SCAN_FILE_BUDGET, findings: [], truncated: false };
    const agentsDir = join(root, "agents");
    const agentDirs: Dirent[] = await readdir(agentsDir, { withFileTypes: true }).catch(() => []);
    for (const entry of agentDirs) {
      if (!entry.isDirectory()) continue;
      await scanTreeForSecrets(join(agentsDir, entry.name, "users"), root, scan);
    }
    await scanTreeForSecrets(join(root, "projects"), root, scan);

    return c.json({
      credentialWarnings,
      secretFindings: scan.findings,
      secretScanTruncated: scan.truncated,
      scannedAgents: state.rows.length,
    });
  });
}
