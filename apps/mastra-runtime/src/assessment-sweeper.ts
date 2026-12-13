/**
 * TTL sweeper for hidden `agent_assessment` test threads.
 *
 * **Why this exists.** Every `agent_assessment` run creates a memory thread
 * (`test:<agent_slug>:<uuid>`, `metadata.kind = "agent_assessment"`) that is
 * invisible to users — no UI lists it, so nothing ever deletes it. Each run
 * may also leave a per-thread workspace directory on the volume when the
 * target agent wrote files during the test. Without a sweeper both accumulate
 * for the lifetime of the tenant.
 *
 * **Strategy.** Every `MASTRA_ASSESSMENT_SWEEPER_MS` (default 6 h) we page
 * through threads whose metadata matches `kind = "agent_assessment"` (the
 * memory storage supports metadata-filtered listThreads) and delete any whose
 * `updatedAt` is older than `MASTRA_ASSESSMENT_SWEEPER_TTL_MS` (default 14
 * days) — messages cascade with the thread. When the thread metadata carries
 * the workspace coordinates (`target_agent_slug` + `workspace_segment`,
 * stamped by `agent_assessment` at creation), the matching per-thread
 * workspace directory is removed first; threads from before that stamp simply
 * skip the directory step.
 *
 * The TTL is deliberately generous: an assessor may reuse a thread for
 * multi-turn probing over days, and `updatedAt` advances on every turn, so
 * only genuinely abandoned test threads age out.
 */

import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { StorageThreadType } from "@mastra/core/memory";

import type { RuntimeState } from "./agents.js";
import { sanitizeWorkspaceSegment, userWorkspacePath } from "./config.js";

export const ASSESSMENT_THREAD_KIND = "agent_assessment";

const DEFAULT_ASSESSMENT_SWEEPER_INTERVAL_MS = 6 * 60 * 60_000;
const DEFAULT_ASSESSMENT_SWEEPER_TTL_MS = 14 * 24 * 60 * 60_000;
const DEFAULT_ASSESSMENT_SWEEPER_BATCH = 100;

/**
 * Minimal slice of the memory storage the sweeper depends on, so the
 * self-test can hand it a fake instead of standing up a real LibSQL store.
 */
export type AssessmentSweeperStorage = {
  listThreads(args: {
    perPage?: number | false;
    page?: number;
    orderBy?: { field?: "createdAt" | "updatedAt"; direction?: "ASC" | "DESC" };
    filter?: { resourceId?: string; metadata?: Record<string, unknown> };
  }): Promise<{ threads: StorageThreadType[] }>;
  deleteThread(args: { threadId: string }): Promise<void>;
};

export type AssessmentSweeperConfig = {
  enabled: boolean;
  intervalMs: number;
  ttlMs: number;
  batch: number;
};

export type AssessmentSweepResult = {
  scanned: number;
  deleted: number;
  cutoff: Date;
};

/**
 * Read sweeper config from env. Malformed values fall back to defaults —
 * better to keep sweeping with sane settings than refuse to start.
 */
export function readAssessmentSweeperConfig(
  env: NodeJS.ProcessEnv = process.env,
): AssessmentSweeperConfig {
  const enabled = parseBool(env.MASTRA_ASSESSMENT_SWEEPER_ENABLED, true);
  const intervalMs = parsePositiveInt(
    env.MASTRA_ASSESSMENT_SWEEPER_MS,
    DEFAULT_ASSESSMENT_SWEEPER_INTERVAL_MS,
    60_000,
  );
  const ttlMs = parsePositiveInt(
    env.MASTRA_ASSESSMENT_SWEEPER_TTL_MS,
    DEFAULT_ASSESSMENT_SWEEPER_TTL_MS,
    60 * 60_000,
  );
  const batch = parsePositiveInt(
    env.MASTRA_ASSESSMENT_SWEEPER_BATCH,
    DEFAULT_ASSESSMENT_SWEEPER_BATCH,
    1,
  );
  return { enabled, intervalMs, ttlMs, batch };
}

/**
 * One sweeper pass: list assessment threads oldest-first, delete the ones
 * past the TTL (workspace dir first, then the thread + its messages).
 * Exported for the self-test.
 */
export async function sweepStaleAssessmentThreads(input: {
  storage: AssessmentSweeperStorage;
  root: string;
  now?: Date;
  ttlMs?: number;
  batch?: number;
}): Promise<AssessmentSweepResult> {
  const now = input.now ?? new Date();
  const ttlMs = input.ttlMs ?? DEFAULT_ASSESSMENT_SWEEPER_TTL_MS;
  const batch = input.batch ?? DEFAULT_ASSESSMENT_SWEEPER_BATCH;
  const cutoff = new Date(now.getTime() - ttlMs);

  const { threads } = await input.storage.listThreads({
    perPage: batch,
    page: 0,
    orderBy: { field: "updatedAt", direction: "ASC" },
    filter: { metadata: { kind: ASSESSMENT_THREAD_KIND } },
  });

  let deleted = 0;
  for (const thread of threads) {
    const updatedAt =
      thread.updatedAt instanceof Date ? thread.updatedAt : new Date(thread.updatedAt);
    if (Number.isNaN(updatedAt.getTime()) || updatedAt >= cutoff) continue;
    await removeAssessmentWorkspaceDir(input.root, thread);
    await input.storage.deleteThread({ threadId: thread.id });
    deleted += 1;
  }

  return { scanned: threads.length, deleted, cutoff };
}

/**
 * Best-effort removal of the per-thread workspace directory the target agent
 * may have written during the test. Requires the workspace coordinates the
 * assessment tool stamps into thread metadata; older threads without them
 * only lose the DB rows. Never throws — a failed rm must not block the
 * thread delete.
 */
async function removeAssessmentWorkspaceDir(
  root: string,
  thread: StorageThreadType,
): Promise<void> {
  const metadata = thread.metadata ?? {};
  const slug = metadata.target_agent_slug;
  const segment = metadata.workspace_segment;
  if (typeof slug !== "string" || !slug || typeof segment !== "string" || !segment) return;
  const threadSegment = sanitizeWorkspaceSegment(thread.id, "");
  if (!threadSegment) return;
  const dir = join(userWorkspacePath(root, slug, segment), threadSegment);
  try {
    await rm(dir, { recursive: true, force: true });
  } catch (error) {
    log("warn", "workspace dir removal failed", {
      thread_id: thread.id,
      dir,
      error: errorString(error),
    });
  }
}

/**
 * Start the periodic sweeper. Returns the timer handle so the caller can
 * `clearInterval` it on shutdown; the timer is `unref`ed so it never holds
 * the event loop open. Resolves to `null` when disabled via
 * `MASTRA_ASSESSMENT_SWEEPER_ENABLED=0`.
 */
export function startAssessmentSweeper(
  state: RuntimeState,
  config: AssessmentSweeperConfig = readAssessmentSweeperConfig(),
): NodeJS.Timeout | null {
  if (!config.enabled) {
    log("info", "sweeper disabled", { reason: "config.enabled=false" });
    return null;
  }

  const tick = async (): Promise<void> => {
    const storage = await state.storage
      .getStore("memory")
      .catch((error: unknown) => {
        log("warn", "sweeper getStore failed", { error: errorString(error) });
        return undefined;
      });
    if (!storage) return;
    try {
      const result = await sweepStaleAssessmentThreads({
        storage: storage as unknown as AssessmentSweeperStorage,
        root: state.env.root,
        ttlMs: config.ttlMs,
        batch: config.batch,
      });
      if (result.deleted > 0) {
        log("info", "sweeper deleted stale assessment threads", {
          deleted: result.deleted,
          scanned: result.scanned,
          cutoff: result.cutoff.toISOString(),
          ttlMs: config.ttlMs,
        });
      }
    } catch (error) {
      log("warn", "sweeper tick failed", { error: errorString(error) });
    }
  };

  void tick();
  const timer = setInterval(() => {
    void tick();
  }, config.intervalMs);
  timer.unref?.();
  log("info", "sweeper started", {
    intervalMs: config.intervalMs,
    ttlMs: config.ttlMs,
    batch: config.batch,
  });
  return timer;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return /^(1|true|yes|on)$/i.test(value);
}

function parsePositiveInt(
  value: string | undefined,
  fallback: number,
  min: number,
): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return parsed;
}

function errorString(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown>): void {
  const stream = level === "error" ? "error" : "log";
  console[stream](JSON.stringify({ level, msg: `assessment-sweeper: ${msg}`, ...extra }));
}
