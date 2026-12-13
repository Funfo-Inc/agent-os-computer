import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { readRunSurface, readStringFromRequestContext } from "./agent-request-context.js";
import { writeFileAtomic } from "./background-runs-store.js";

type ContextReader = { get?: (key: string) => unknown } | null | undefined;
type RunProgress = { message: string; updatedAt: number };

/** Runtime-owned identity, distinct from the control-plane background_run_id.
 * Do not change readRunSurface: normal streaming chats also use durable runs. */
export function withBackgroundRunIdentity(
  context: Record<string, unknown> | undefined,
  runId: string,
  agentSlug: string,
): Record<string, unknown> {
  return { ...context, runtime_background_run_id: runId, runtime_background_agent_slug: agentSlug };
}

export function progressRunId(context: ContextReader, agentSlug: string | null): string | null {
  const surface = readRunSurface(context);
  // Streaming web chat shows its progress live; the notice is for runs nobody
  // is watching (tasks, schedules, discussion mentions).
  if (surface === "assessment" || surface === "channel" || surface === "web") return null;
  // A delegated child must not overwrite its parent's pending reply.
  if (!agentSlug || context?.get?.("runtime_background_agent_slug") !== agentSlug) return null;
  return readStringFromRequestContext(context?.get?.("runtime_background_run_id"));
}

function progressPath(root: string, runId: string): string {
  // Separate from cached run records: lifecycle/event writes cannot overwrite
  // a newer notice. The hash preserves distinct ids without accepting paths.
  const key = createHash("sha256").update(runId).digest("hex");
  return join(root, "data", "background-runs", "progress", `${key}.json`);
}

export async function readRunProgress(root: string, runId: string): Promise<RunProgress | null> {
  try {
    const value = JSON.parse(await readFile(progressPath(root, runId), "utf8")) as RunProgress;
    return typeof value?.message === "string" && value.message.trim() && Number.isFinite(value.updatedAt)
      ? { message: value.message.slice(0, 1_000), updatedAt: value.updatedAt }
      : null;
  } catch {
    return null;
  }
}

const writes = new Map<string, Promise<unknown>>();
const MIN_UPDATE_INTERVAL_MS = 30_000;

/** One replaceable notice; parallel calls, retries and restarts retain the cap. */
export async function writeRunProgress(
  root: string,
  runId: string,
  message: string,
  now = Date.now(),
): Promise<boolean> {
  const path = progressPath(root, runId);
  const previous = writes.get(path) ?? Promise.resolve();
  const write = previous.catch(() => undefined).then(async () => {
    const text = message.trim().slice(0, 1_000);
    if (!text) return false;
    const current = await readRunProgress(root, runId);
    if (current && (current.message === text || now - current.updatedAt < MIN_UPDATE_INTERVAL_MS)) return false;
    await mkdir(dirname(path), { recursive: true });
    await writeFileAtomic(path, JSON.stringify({ message: text, updatedAt: now }));
    return true;
  });
  writes.set(path, write);
  try {
    return await write;
  } finally {
    if (writes.get(path) === write) writes.delete(path);
  }
}
