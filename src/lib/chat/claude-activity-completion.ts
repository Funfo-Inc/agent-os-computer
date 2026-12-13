import { PROCESS_FOLLOW_UP_TAG, splitTemplateBlocks } from "@/components/chat/slash-command-templates";

// A coding CLI run the chat showed live (Claude Code since 2026-12-01, Codex
// since agent computer 0.341.0): how it ended, as the first line of the
// "run finished" message. The names say Claude because stored messages and the
// agent computer's request field were named when it was the only one.
export type CodingCli = "claude" | "codex";
const COUNTED = ["command", "read", "edit", "search", "web", "tool", "agent", "todo", "error"] as const;
/** Steps by kind over the whole run: what the folded card says once the live steps are gone. */
export type CodingRunCounts = Partial<Record<(typeof COUNTED)[number], number>>;
export type ClaudeRunOutcome = { id: string; status: "finished" | "failed"; cli?: CodingCli; counts?: CodingRunCounts };
export type ClaudeRunCompletion = ClaudeRunOutcome & { durationMs: number | null; details: string };

const PREFIX: Record<CodingCli, string> = { claude: "Claude Code activity: ", codex: "Codex activity: " };
export const FOLLOW_UP_INSTRUCTIONS = "\n\nFollow-up instructions:\n";

export function isClaudeActivityId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function isCodingCli(value: unknown): value is CodingCli {
  return value === "claude" || value === "codex";
}

function countsOf(value: unknown): CodingRunCounts | undefined {
  if (!value || typeof value !== "object") return undefined;
  const counts: CodingRunCounts = {};
  for (const kind of COUNTED) {
    const count = (value as Record<string, unknown>)[kind];
    if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) counts[kind] = Math.min(count, 99_999);
  }
  return Object.keys(counts).length ? counts : undefined;
}

/** What the agent computer reported about a run, with nothing else it may have sent. */
export function codingRunOutcome(value: unknown): ClaudeRunOutcome | null {
  if (!value || typeof value !== "object" || !("id" in value) || !("status" in value)) return null;
  if (!isClaudeActivityId(value.id) || (value.status !== "finished" && value.status !== "failed")) return null;
  const cli = "cli" in value && isCodingCli(value.cli) ? value.cli : undefined;
  const counts = "counts" in value ? countsOf(value.counts) : undefined;
  return { id: value.id, status: value.status, ...(cli && { cli }), ...(counts && { counts }) };
}

// The id follows the process through retries and PID reuse. Put the receipt
// first, outside all quoted command output, so logs cannot supply its status.
export function claudeCompletionHeader(outcome: ClaudeRunOutcome, durationMs: number | null) {
  return PREFIX[outcome.cli ?? "claude"] + JSON.stringify({
    id: outcome.id, status: outcome.status, durationMs, ...(outcome.counts && { counts: outcome.counts }),
  });
}

export function claudeCompletionFromBody(body: string): ClaudeRunCompletion | null {
  const cli = (Object.keys(PREFIX) as CodingCli[]).find((name) => body.startsWith(PREFIX[name]));
  if (!cli) return null;
  const end = body.indexOf("\n");
  const detailsEnd = body.lastIndexOf(FOLLOW_UP_INSTRUCTIONS);
  if (end < 0 || detailsEnd <= end) return null;
  try {
    const data: unknown = JSON.parse(body.slice(PREFIX[cli].length, end));
    const outcome = codingRunOutcome(data);
    if (!outcome || !data || typeof data !== "object") return null;
    const duration = "durationMs" in data ? data.durationMs : null;
    const durationMs = typeof duration === "number" && Number.isSafeInteger(duration) && duration >= 0 ? duration : null;
    // The first line names the CLI; nothing inside it can say otherwise.
    return { ...outcome, cli, durationMs, details: body.slice(end + 1, detailsEnd).trim() };
  } catch { return null; }
}

export function claudeCompletionFromMessage(content: unknown): ClaudeRunCompletion | null {
  if (typeof content !== "string" || !content.trimStart().startsWith(`<${PROCESS_FOLLOW_UP_TAG}>`)) return null;
  const parts = splitTemplateBlocks(content.trim(), [PROCESS_FOLLOW_UP_TAG]);
  if (parts.length !== 1 || parts[0]?.kind !== "template") return null;
  return claudeCompletionFromBody(parts[0].body);
}
