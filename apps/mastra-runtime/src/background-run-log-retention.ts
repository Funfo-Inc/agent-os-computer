/**
 * Run logs are kept for a few days on the agent computer, then deleted.
 *
 * Every background run appends an NDJSON event log under
 * `data/background-run-events/<runId>.ndjson`. It is what a live reply is
 * streamed and replayed from, and what the control plane reads once a run
 * ends to settle its row. Nothing reads it after that: the reply and its steps
 * are in the chat. Until 0.287.0 old logs were packed into one archive a day
 * on cloud storage that nothing in the app could open, and the upload failed
 * for good on a big day: one computer's stopped on 2026-10-15 and 47 GB of logs
 * piled up behind it. Now a log is deleted once it has not been written for
 * `RUN_LOG_KEEP_DAYS`, here, with no upload: the policy works the same on a
 * computer in the cloud and on one on a person's Mac.
 *
 * **What is never deleted.** The log of a run that is still queued, running
 * or waiting for an approval, however old its last write: its reply may still
 * need replaying. Only plain `<runId>.ndjson` files are touched, and the run
 * records next to them stay.
 *
 * **When.** At start-up, after orphaned runs are settled, and then every few
 * hours. A computer that sleeps catches up when it wakes.
 */
import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";

import { readBackgroundRunFile } from "./background-runs-store.js";
import { isTerminalStatus } from "./background-runs-util.js";

/** How long a run log is kept after its last write. `RUN_LOG_KEEP_DAYS` overrides. */
export const RUN_LOG_KEEP_DAYS = 5;

const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Log files are `<safeRunId>.ndjson`; `safeRunId` restricts to this charset. */
const LOG_NAME_RE = /^[a-zA-Z0-9._-]+\.ndjson$/;

export function runLogKeepDaysFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env.RUN_LOG_KEEP_DAYS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return RUN_LOG_KEEP_DAYS;
  const days = Number(raw);
  // At least one day: a log is read for a while after its run ends.
  return days >= 1 && days <= 3650 ? days : RUN_LOG_KEEP_DAYS;
}

export type RunLogPruneResult = { files: number; bytes: number; keptActive: number };

/**
 * Deletes the run logs under `root` whose last write is older than `keepDays`,
 * except those of runs that are not finished. Never throws for one file: a log
 * that cannot be read or deleted is left for the next pass.
 */
export async function pruneRunLogs(
  root: string,
  opts: { keepDays?: number; now?: number } = {},
): Promise<RunLogPruneResult> {
  const keepDays = opts.keepDays ?? RUN_LOG_KEEP_DAYS;
  const cutoff = (opts.now ?? Date.now()) - keepDays * DAY_MS;
  const eventsDir = join(root, "data", "background-run-events");
  const runsDir = join(root, "data", "background-runs");
  const result: RunLogPruneResult = { files: 0, bytes: 0, keptActive: 0 };

  let names: string[];
  try {
    names = await readdir(eventsDir);
  } catch {
    return result; // no runs yet
  }
  for (const name of names) {
    if (!LOG_NAME_RE.test(name)) continue;
    const path = join(eventsDir, name);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile() || info.mtimeMs >= cutoff) continue;
    const record = await readBackgroundRunFile(join(runsDir, `${name.slice(0, -".ndjson".length)}.json`));
    if (record && !isTerminalStatus(record.status)) {
      result.keptActive += 1;
      continue;
    }
    try {
      await unlink(path);
      result.files += 1;
      result.bytes += info.size;
    } catch {
      // Gone already, or not ours to delete: the next pass looks again.
    }
  }
  return result;
}

function log(level: "info" | "warn", msg: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ level, msg: `run-log-retention: ${msg}`, ...extra }));
}

/** Prunes now and then every few hours. */
export function startRunLogPruner(
  root: string,
  keepDays: number = runLogKeepDaysFromEnv(),
): NodeJS.Timeout {
  const tick = async (): Promise<void> => {
    try {
      const pruned = await pruneRunLogs(root, { keepDays });
      if (pruned.files > 0 || pruned.keptActive > 0) {
        log("info", "deleted old run logs", {
          files: pruned.files,
          mb: Math.round(pruned.bytes / 1024 ** 2),
          keptActive: pruned.keptActive,
          keepDays,
        });
      }
    } catch (error) {
      log("warn", "prune failed", { error: error instanceof Error ? error.message : String(error) });
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), PRUNE_INTERVAL_MS);
  timer.unref();
  return timer;
}
