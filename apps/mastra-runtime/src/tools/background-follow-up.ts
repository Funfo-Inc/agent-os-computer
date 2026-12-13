import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { followUpActivity, followUpTurnOf, isWatchedForFollowUp, watchForFollowUp } from "../process-follow-ups.js";

/**
 * `background_follow_up`: "wake me when this background command finishes".
 *
 * The agent starts a long command with the command tool's `background: true`,
 * calls this with the PID it was given, and ENDS ITS TURN. When the process
 * exits, the agent computer starts one new turn of the agent in the same
 * conversation with the exit code and the end of the output
 * (process-follow-ups.ts). No polling, no model call while it runs, and the
 * result is not lost when the turn ends.
 *
 * A separate tool because the command tool's own inputs cannot be extended.
 * Chats with a person in the Agent OS app only: a chat-app thread has no
 * Agent OS conversation to start the follow-up turn in, and a task's run
 * closes the task when it ends.
 */

export const BACKGROUND_FOLLOW_UP_TOOL_ID = "background_follow_up";

type Processes = {
  list: () => Promise<Array<{ pid: string; running: boolean }>>;
  get: (pid: string) => Promise<unknown>;
};

const output = z.object({
  status: z.enum(["watching", "already_watching", "already_finished", "unavailable", "not_found"]),
  message: z.string(),
  activityId: z.string().uuid().optional(),
  /** Which coding CLI's steps the chat shows live under this call. */
  activityCli: z.enum(["claude", "codex"]).optional(),
});

function activityFields(pid: string, sessionId: string): { activityId?: string; activityCli?: "claude" | "codex" } {
  const activity = followUpActivity(pid, sessionId);
  return activity ? { activityId: activity.id, activityCli: activity.cli } : {};
}

export const backgroundFollowUpTool = createTool({
  id: BACKGROUND_FOLLOW_UP_TOOL_ID,
  description:
    "Ask to be woken when a background command finishes, instead of polling it. Call this right after starting a long command with the command tool's `background: true`, passing the PID it returned, then END YOUR TURN: tell the user it is running and that you will report when it finishes. When the process exits, you get one new turn in this same conversation with its exit code and the end of its output. Do not also poll with `get_process_output` every 30 seconds; check on it only when the user asks. If this tool answers `unavailable`, poll as before.",
  inputSchema: z.object({
    pid: z.string().min(1).max(32).describe("The PID the command tool returned for the background command."),
    claudeActivity: z.boolean().optional().describe("Set true for a Claude Code run started with --output-format stream-json --verbose --include-partial-messages. Leave stdout attached so its text and steps appear in this chat. A Codex run started with --json shows its steps without it."),
    note: z
      .string()
      .max(500)
      .optional()
      .describe("A reminder to yourself for that turn: what the run was for and what to do when it finishes."),
  }),
  outputSchema: output,
  execute: async (input, context) => {
    const rc = context?.requestContext as { get?: (key: string) => unknown } | undefined;
    const read = (name: string) => rc?.get?.(name);
    const unavailable = (message: string) => ({ status: "unavailable" as const, message });

    // Only a chat a person is having with the agent in the Agent OS app, or a
    // follow-up turn in one, not too deep (process-follow-ups.ts).
    const checked = followUpTurnOf(read, context?.agent?.agentId ?? read("agent_slug"));
    if ("refusal" in checked) return unavailable(checked.refusal);
    const { agentSlug, sessionId, actingUserId, depth, runId, codingCli } = checked.turn;
    const env = loadEnv();
    if (!env.agentOsApiUrl) return unavailable("Follow-up turns are not available on this agent computer.");

    const processes = (context?.workspace as { sandbox?: { processes?: Processes } } | undefined)?.sandbox?.processes;
    if (!processes) return unavailable("This agent cannot run background commands here.");
    const info = (await processes.list()).find((process) => process.pid === input.pid);
    if (!info) {
      return {
        status: "not_found" as const,
        message: `No background process with PID ${input.pid} was started in this conversation. Pass the PID the command tool returned.`,
      };
    }
    if (!info.running) {
      return {
        status: "already_finished" as const,
        message: `PID ${input.pid} has already finished. Read its output now with \`get_process_output\` and report in this turn.`,
      };
    }
    if (isWatchedForFollowUp(input.pid)) {
      return {
        status: "already_watching" as const,
        ...activityFields(input.pid, sessionId),
        message: `You will already be woken when PID ${input.pid} finishes. End your turn.`,
      };
    }
    // `get` on a running process returns its handle without dismissing it.
    const handle = (await processes.get(input.pid)) as Parameters<typeof watchForFollowUp>[0]["handle"] | undefined;
    if (!handle || typeof handle.wait !== "function") {
      return {
        status: "not_found" as const,
        message: `PID ${input.pid} could not be watched. Check on it with \`get_process_output\` instead.`,
      };
    }
    watchForFollowUp({
      env,
      handle,
      claudeActivity: input.claudeActivity,
      agentSlug,
      sessionId,
      actingUserId,
      note: input.note?.trim() || null,
      depth,
      runId,
      codingCli,
    });
    return {
      status: "watching" as const,
      ...activityFields(input.pid, sessionId),
      message: `You will get a new turn in this conversation when PID ${input.pid} finishes, with its exit code and the end of its output. End your turn now: tell the user the run has started and that you will report when it finishes. Do not poll it.`,
    };
  },
});
