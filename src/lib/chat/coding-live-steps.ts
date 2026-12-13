import type { CodingCli } from "@/lib/chat/claude-activity-completion";

/**
 * The line the agent computer adds to a command's result when the command was
 * a Claude Code or Codex run it moved to the background (agent computer
 * 0.348.0, apps/mastra-runtime/src/coding-run-background.ts `liveStepsLine`):
 * `[live steps: <cli> <id>]`. The chat shows that run's steps under the
 * command, and the line itself is not shown.
 */
const LIVE_STEPS_LINE = /\[live steps: (claude|codex) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]/i;
/** The line with the line break before or after it, raw or inside a JSON-encoded string. */
const LIVE_STEPS_LINE_WITH_BREAK = /(?:\\n|\n)?\[live steps: (?:claude|codex) [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\](?=\\n|\n|"|$)/gi;

/** The run a command's result names, or null. The result may be stored as text or as a JSON string. */
export function commandLiveSteps(output: string): { id: string; cli: CodingCli } | null {
  let text = output;
  try {
    const parsed: unknown = JSON.parse(output);
    if (typeof parsed === "string") text = parsed;
  } catch { /* Stored as plain text. */ }
  const match = LIVE_STEPS_LINE.exec(text);
  if (!match) return null;
  return { id: match[2]!.toLowerCase(), cli: match[1]!.toLowerCase() as CodingCli };
}

/**
 * The agent computer's words when a run was still going as the command stopped
 * waiting for it (coding-run-background.ts: "Claude Code is still running after
 * 30 seconds, so it goes on in the background (PID 41)."). A run that ended
 * within the turn has its own output there instead.
 */
const WENT_TO_BACKGROUND = /so it goes on in the background \(PID \d+\)/;

/** Whether a command's result says its run went on in the background. */
export function commandWentToBackground(output: string): boolean {
  return WENT_TO_BACKGROUND.test(output);
}

/** A command's result as a person reads it: without the line for the chat. */
export function withoutLiveStepsLine(output: string): string {
  return output.replace(LIVE_STEPS_LINE_WITH_BREAK, "");
}
