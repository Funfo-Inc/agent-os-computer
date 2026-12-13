import { stat, readFile } from "node:fs/promises";
import { join } from "node:path";

import type {
  ProcessInputArgs,
  ProcessInputResult,
  Processor,
} from "@mastra/core/processors";

import { resolveWorkspaceIdentity } from "./workspace.js";

/**
 * Explicit, user-triggered thread compaction (the composer's `/compact`
 * command). The command's canned prompt has the agent distill the whole
 * thread into a summary file at a well-known path in the thread workspace;
 * this module is the runtime half that makes the file mean something:
 *
 * - `readCompactSummary` / `compactContextFragment` — read the summary and
 *   surface it in the per-turn `Agent computer context` block (agents.ts),
 *   so the distilled history survives no matter how far the thread scrolls
 *   past the `lastMessages` recall window.
 * - `CompactedHistoryFilter` — an input processor that drops recalled
 *   messages older than the summary file from the MODEL's view of the
 *   thread. Purely in-request (`MessageList.removeByIds` touches no
 *   storage): the stored transcript, the chat UI, and `agent_thread_fetch`
 *   all keep the full history, which is also what a re-run of `/compact`
 *   reads to build the next summary.
 *
 * The file's mtime is the compaction watermark. The agent can't be trusted
 * to stamp a timestamp into the file (models don't reliably know the
 * current time), but the write instant is exactly the boundary we want:
 * every message the summary covers predates it. A later manual edit of the
 * file advances the watermark — acceptable, since the summary is re-injected
 * in full either way.
 *
 * Everything here fails open: no file, no identity, unreadable content —
 * the turn proceeds exactly as before compaction existed. This is the
 * opposite of automatic mid-run compaction (deliberately absent from this
 * runtime, see agents.ts): the summarization itself happens only when the
 * user explicitly asks for it, and this module only applies its stable,
 * deterministic result at turn start.
 */

/** Well-known summary filename inside `users/<user>/workspace/<threadId>/`. */
export const COMPACT_SUMMARY_FILENAME = "COMPACT.md";

/**
 * Injection cap. The summary rides the system prompt every turn, so a
 * runaway file must not eat the context budget the compaction was meant to
 * reclaim. 24 KB ≈ 6k tokens — generous for a thorough summary.
 */
export const COMPACT_SUMMARY_MAX_BYTES = 24 * 1024;

export type CompactSummary = {
  /** Summary text, truncated to COMPACT_SUMMARY_MAX_BYTES. */
  text: string;
  /** Watermark: the summary file's mtime. */
  compactedAt: Date;
  /** Path relative to the agent workspace root, for self-describing copy. */
  relPath: string;
};

/**
 * Absolute path of the thread's summary file, or null when the request has
 * no usable workspace identity or no per-thread directory (channel DMs).
 */
export function compactSummaryPathFor(
  root: string,
  slug: string,
  requestContext: { get: (key: string) => unknown } | undefined,
): { absPath: string; relPath: string } | null {
  const identity = resolveWorkspaceIdentity(requestContext);
  if (!identity || !identity.threadId) return null;
  const relPath = join(
    "users",
    identity.workspaceUser,
    "workspace",
    identity.threadId,
    COMPACT_SUMMARY_FILENAME,
  );
  return { absPath: join(root, "agents", slug, relPath), relPath };
}

/**
 * Read the summary file, capped. Returns null when absent or unreadable —
 * callers treat that as "thread was never compacted".
 */
export async function readCompactSummary(paths: {
  absPath: string;
  relPath: string;
}): Promise<CompactSummary | null> {
  try {
    const info = await stat(paths.absPath);
    if (!info.isFile()) return null;
    const raw = await readFile(paths.absPath, "utf8");
    const text =
      Buffer.byteLength(raw, "utf8") > COMPACT_SUMMARY_MAX_BYTES
        ? `${Buffer.from(raw, "utf8").subarray(0, COMPACT_SUMMARY_MAX_BYTES).toString("utf8")}\n\n[Summary truncated — read ${paths.relPath} for the rest.]`
        : raw;
    const trimmed = text.trim();
    if (trimmed.length === 0) return null;
    return { text: trimmed, compactedAt: info.mtime, relPath: paths.relPath };
  } catch {
    return null;
  }
}

/**
 * The system-prompt fragment carrying the summary, appended after the
 * `Agent computer context` block each turn. Self-describing so the model
 * knows why older messages are missing and how to refresh the summary.
 * (Surfaced content: say "agent computer"/"workspace", never internal
 * provider or framework names.)
 */
export function compactContextFragment(summary: CompactSummary): string {
  return [
    `Compacted conversation summary (from \`${summary.relPath}\`):`,
    "",
    summary.text,
    "",
    "Messages covered by this summary are no longer in your visible chat history — treat the summary as the authoritative record of the earlier conversation. If the user runs /compact again, overwrite the same file with a fresh summary of the whole thread.",
  ].join("\n");
}

const toDate = (value: unknown): Date | null => {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
};

/**
 * Input processor dropping recalled (memory-source) messages that predate
 * the thread's compaction watermark from the model's context. Runs before
 * `TokenLimiterProcessor` so the budget applies to the already-compacted
 * view. Never touches the current turn's input (only `get.remembered`),
 * never touches storage, and fails open on any error.
 */
export class CompactedHistoryFilter
  implements Processor<"compact-history-filter">
{
  readonly id = "compact-history-filter" as const;
  readonly name = "CompactedHistoryFilter";

  constructor(private readonly opts: { root: string; slug: string }) {}

  async processInput({
    messageList,
    requestContext,
  }: ProcessInputArgs): Promise<ProcessInputResult> {
    try {
      const paths = compactSummaryPathFor(
        this.opts.root,
        this.opts.slug,
        requestContext,
      );
      if (!paths) return messageList;
      const info = await stat(paths.absPath);
      if (!info.isFile()) return messageList;
      const watermark = info.mtime;
      const dropIds = messageList.get.remembered
        .db()
        .filter((message) => {
          const createdAt = toDate(message.createdAt);
          return createdAt !== null && createdAt < watermark;
        })
        .map((message) => message.id);
      if (dropIds.length > 0) {
        // In-request state only — removeByIds never deletes stored rows.
        messageList.removeByIds(dropIds);
      }
    } catch {
      // Fail open: an unreadable watermark must never break the turn.
    }
    return messageList;
  }
}
