/**
 * Admin routes for data deletion (docs/data-deletion.md). The control plane's
 * deletion jobs are the only caller, behind the gateway secret like every
 * `/admin/*` route.
 *
 *   POST /admin/data-deletion                       plan | purge | redact
 *   POST /admin/data-deletion/archive/activity      rewrite one day's activity archives
 *   POST /admin/data-deletion/archive/run-logs      rewrite one day's run-log archive
 */
import { createClient, type Client } from "@libsql/client";
import { Hono } from "hono";

import { findStoredAgent, type RuntimeState } from "./agents.js";
import { removeVersionEditors } from "./agent-version-editor.js";
import type { RuntimeEnv } from "./config.js";
import {
  rewriteActivityArchiveDay,
  rewriteRunLogArchiveDay,
  type ArchiveFileInput,
} from "./data-deletion-archives.js";
import {
  normalizeDeletionSelector,
  runDataDeletion,
  type ActivityDb,
  type DeletionMode,
} from "./data-deletion.js";
import { removeAgentLarkStore } from "./lark-store.js";
import { invalidateCompactionMemo } from "./observability-compact.js";

const MODES = new Set<DeletionMode>(["plan", "purge", "redact"]);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isHttpsUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//.test(value);
}

export function dataDeletionRoutes(input: { env: RuntimeEnv; state: RuntimeState }) {
  const { env, state } = input;
  const app = new Hono();

  // A second handle on the memory database: these statements address rows the
  // memory store has no call for (working memory by agent, snapshots by run).
  let memoryDb: Client | null = null;
  const memory = () => (memoryDb ??= createClient({ url: `file:${env.root}/data/mastra.db` }));
  const activity = () => state.observabilityDb as unknown as ActivityDb;

  app.post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { mode?: unknown; selector?: unknown } | null;
    const mode = body?.mode as DeletionMode;
    if (!MODES.has(mode)) return c.json({ error: "mode must be plan, purge or redact" }, 400);
    const parsed = normalizeDeletionSelector(body?.selector);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const selector = parsed.selector;

    // "Everything filed under this slug" is only the deleted agent's data
    // while no agent has the slug. If one exists (it was created again before
    // a retry got here), it is the new agent's data: a purge is refused, and
    // a plan looks only at the conversations and runs the caller recorded,
    // so the new agent's ids are never handed back as something to delete.
    // A redact is different: it is asked of an agent that exists.
    if (mode === "purge" && selector.toolPrefixes?.length) {
      // A purge ignores tool prefixes and would remove the whole scope.
      return c.json({ error: "toolPrefixes belong to a redact (or a plan of one), not a purge" }, 400);
    }
    let agentExists = false;
    if (selector.agentSlug && (mode === "purge" || (mode === "plan" && !selector.toolPrefixes?.length))) {
      const slug = selector.agentSlug;
      try {
        // The stored record is the truth. The loaded list can lag a reload,
        // and a wrong "yes" would make the caller skip this slug for good.
        agentExists = Boolean(await findStoredAgent(state, slug));
      } catch (error) {
        return c.json({ error: `could not tell whether the agent exists: ${errorText(error)}` }, 500);
      }
      if (agentExists && mode === "purge") {
        return c.json({ error: "agent exists", code: "agent_exists", agentExists: true }, 409);
      }
      if (agentExists) {
        delete selector.agentSlug;
        if (!normalizeDeletionSelector(selector).ok) {
          return c.json({ ok: true, mode, agentExists: true, threadIds: [], runIds: [], stores: {}, errors: [] });
        }
      }
    }

    try {
      const report = await runDataDeletion(
        {
          root: env.root,
          memoryDb: memory(),
          activityDb: activity(),
          removeAgentExtras: async (slug) => {
            await removeVersionEditors(env.root, slug);
            removeAgentLarkStore(env.root, slug);
          },
          onActivityDeleted: async () => {
            const rows = await activity()
              .query<{ path: string | null }>(
                "SELECT path FROM duckdb_databases() WHERE database_name = current_database()",
              )
              .catch(() => []);
            const path = rows[0]?.path;
            if (path) await invalidateCompactionMemo(path);
          },
        },
        selector,
        mode,
      );
      return c.json({ ok: report.errors.length === 0, agentExists, ...report });
    } catch (error) {
      return c.json({ error: errorText(error) }, 500);
    }
  });

  app.post("/archive/activity", async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | { files?: unknown; selector?: unknown; traceIds?: unknown }
      | null;
    const files = Array.isArray(body?.files) ? (body.files as ArchiveFileInput[]) : [];
    if (
      files.length === 0 ||
      files.some((file) => typeof file?.domain !== "string" || !isHttpsUrl(file.getUrl) || !isHttpsUrl(file.putUrl))
    ) {
      return c.json({ error: "files must be [{domain, getUrl, putUrl}]" }, 400);
    }
    const parsed = normalizeDeletionSelector(body?.selector);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    try {
      const result = await rewriteActivityArchiveDay(activity(), {
        files,
        scope: {
          agentSlug: parsed.selector.agentSlug ?? null,
          threadIds: parsed.selector.threadIds ?? [],
          runIds: parsed.selector.runIds ?? [],
          userIds: parsed.selector.userIds ?? [],
        },
        toolPrefixes: parsed.selector.toolPrefixes,
        traceIds: Array.isArray(body?.traceIds)
          ? body.traceIds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 128)
          : [],
      });
      return c.json({ ok: true, ...result });
    } catch (error) {
      return c.json({ error: errorText(error) }, 500);
    }
  });

  app.post("/archive/run-logs", async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | { getUrl?: unknown; putUrl?: unknown; runIds?: unknown; toolPrefixes?: unknown }
      | null;
    if (!isHttpsUrl(body?.getUrl) || !isHttpsUrl(body?.putUrl)) {
      return c.json({ error: "getUrl, putUrl required" }, 400);
    }
    const strings = (value: unknown) =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
    const runIds = strings(body?.runIds);
    const toolPrefixes = strings(body?.toolPrefixes);
    // The runs are the scope. Tool prefixes only narrow it: without runs they
    // would match every agent's logs.
    if (runIds.length === 0) return c.json({ error: "runIds required" }, 400);
    try {
      const result = await rewriteRunLogArchiveDay({ getUrl: body.getUrl, putUrl: body.putUrl, runIds, toolPrefixes });
      return c.json({ ok: true, ...result });
    } catch (error) {
      return c.json({ error: errorText(error) }, 500);
    }
  });

  return app;
}
