/**
 * A Claude Code or Codex run in a chat with a person always goes to the
 * background (docs/cody-claude-code-runs.md, "Background by default").
 *
 * An agent that typed `claude -p …` or `codex exec …` as an ordinary command
 * waited in its turn under a time limit it had to guess. A run cut off at that
 * limit was lost (on the Mac the cut also stopped the run on the Mac), the chat
 * showed a raw command card instead of the run's steps, and nobody was woken
 * when it ended. Telling the agent to pass `background: true` worked most of
 * the time, not always: "a short run that only reads" is a guess too.
 *
 * So the agent computer decides. In a turn that can get a follow-up (a chat a
 * person is having with the agent in the Agent OS app: `followUpTurnOf`), a
 * foreground command that starts a run of either CLI is started as a
 * background process instead, and watched for its follow-up from the first
 * moment, live steps included. The command then waits up to
 * `IN_TURN_WAIT_MS`:
 *   - finished by then: its output is the command's result, as if it had run
 *     in the foreground, and no follow-up turn is started;
 *   - still running: the result says so, with its PID, and the agent ends its
 *     turn. The follow-up turn comes when the process exits
 *     (process-follow-ups.ts).
 * Either way no time limit stops the run. A line in the result names the
 * run's live steps, which is how the web app finds them under this call
 * (src/components/chat/thread-activity.ts).
 *
 * Everything else keeps what the agent asked for: a task's run, a chat-app
 * turn, a group, a visitor, a follow-up already three deep, a run the agent
 * started with `background: true` itself, and every other command.
 *
 * Mastra hands the sandbox a command and its options, not the turn, so the
 * turn travels in an AsyncLocalStorage set around the run's stream
 * (background-runs.ts).
 */
import { AsyncLocalStorage } from "node:async_hooks";

import type { CommandResult, ExecuteCommandOptions } from "@mastra/core/workspace";

import type { CodingCli } from "./coding-activity.js";
import { StartFolderError } from "./command-start-folder.js";
import type { RuntimeEnv } from "./config.js";
import {
  followUpActivity,
  followUpTurnOf,
  watchForFollowUp,
  type FollowUpHandle,
  type FollowUpTurn,
} from "./process-follow-ups.js";

/** How long a run's command waits for it before the run goes on in the background. */
export const IN_TURN_WAIT_MS = 30_000;
let inTurnWaitMs = IN_TURN_WAIT_MS;

export type CodingRunTurn = FollowUpTurn & { env: RuntimeEnv };

/**
 * The tools that mark an agent driving a coding CLI: `claude_code_pull_token`
 * (tools/claude-code-cli.ts) and `codex_pull_token` (tools/codex-cli.ts),
 * named here so the sandbox does not load those tools (a test keeps them in
 * step). Such an agent gets `background_follow_up` and, in the Mac app,
 * `mac_folder_open` (agents.ts), and this rule.
 */
const CODING_CLI_TOOL_IDS: ReadonlySet<string> = new Set(["claude_code_pull_token", "codex_pull_token"]);

export function drivesCodingCli(toolNames: readonly string[] | null | undefined): boolean {
  return (toolNames ?? []).some((name) => CODING_CLI_TOOL_IDS.has(name));
}

const turnStore = new AsyncLocalStorage<CodingRunTurn>();

/**
 * The turn this rule serves, or null: an agent that drives a coding CLI, on an
 * agent computer that can start follow-up turns, in a turn that can get one.
 */
export function codingRunTurn(
  env: RuntimeEnv,
  agentSlug: string,
  drivesCodingCli: boolean,
  requestContext: { get?: (key: string) => unknown } | null | undefined,
): CodingRunTurn | null {
  if (!drivesCodingCli || !env.agentOsApiUrl) return null;
  const checked = followUpTurnOf((key) => requestContext?.get?.(key), agentSlug);
  return "turn" in checked ? { ...checked.turn, env } : null;
}

/** Run `fn` (a turn's stream, start to end) with its turn known to the commands it runs. */
export function runInCodingRunTurn<T>(turn: CodingRunTurn | null, fn: () => T): T {
  return turn ? turnStore.run(turn, fn) : fn();
}

export function currentCodingRunTurn(): CodingRunTurn | undefined {
  return turnStore.getStore();
}

/** Which CLI a command line starts a run of (coding-activity.ts, where the session memory reads it too). */
export { codingRunOfCommand } from "./coding-activity.js";

/** The line in a command's result that names its run's live steps (read by the web app). */
export function liveStepsLine(cli: CodingCli, activityId: string): string {
  return `[live steps: ${cli} ${activityId}]`;
}

type Processes = {
  spawn: (command: string, options: Record<string, unknown>) => Promise<FollowUpHandle>;
  release?: (pid: string) => void;
};

const CLI_NAME: Record<CodingCli, string> = { claude: "Claude Code", codex: "Codex" };

/**
 * Start the run in the background and wait for it as described at the top.
 * Null when it could not be started that way (the agent computer's limit on
 * background processes, for one): the command then runs in the foreground as
 * it was typed. Throws instead when its working folder cannot be used, which
 * no start in the foreground would fix.
 */
export async function startCodingRunInBackground(args: {
  turn: CodingRunTurn;
  cli: CodingCli;
  command: string;
  processes: Processes;
  options?: ExecuteCommandOptions;
}): Promise<CommandResult | null> {
  const { turn, cli, command, processes, options } = args;
  let handle: FollowUpHandle;
  try {
    // As Mastra starts a `background: true` command: the turn's Stop still
    // ends it (and then no follow-up comes), and nothing reads its input.
    handle = await processes.spawn(command, {
      cwd: options?.cwd,
      env: options?.env,
      abortSignal: options?.abortSignal,
      stdinMode: "ignore",
    });
  } catch (error) {
    // A working folder that cannot be used fails the same way in the
    // foreground, so the agent hears why at once (command-start-folder.ts).
    if (error instanceof StartFolderError) throw error;
    console.warn(
      `[coding-run] agent=${turn.agentSlug} could not start in the background, running in the foreground:`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
  const startedAt = Date.now();
  let state: "waiting" | "finished" | "background" = "waiting";
  let settle!: (outcome: { exitCode: number | null; stopped: boolean } | null) => void;
  const outcome = new Promise<{ exitCode: number | null; stopped: boolean } | null>((resolve) => (settle = resolve));
  // Both ends decide synchronously, so a run that ends just as the wait does
  // is either reported here or followed up, never both and never neither.
  const timer = setTimeout(() => {
    if (state !== "waiting") return;
    state = "background";
    settle(null);
  }, inTurnWaitMs);
  const watched = watchForFollowUp({
    env: turn.env,
    handle,
    agentSlug: turn.agentSlug,
    sessionId: turn.sessionId,
    actingUserId: turn.actingUserId,
    note: null,
    depth: turn.depth,
    runId: turn.runId,
    cwd: options?.cwd ?? null,
    codingCli: turn.codingCli,
    takenByTurn: (exit) => {
      if (state !== "waiting") return false;
      state = "finished";
      clearTimeout(timer);
      settle(exit);
      return true;
    },
  });
  if (!watched) {
    // A new process is never watched already; if it ever were, wait for it here.
    clearTimeout(timer);
    state = "finished";
    const result = await handle.wait().catch(() => ({ exitCode: undefined }));
    settle({ exitCode: typeof result.exitCode === "number" ? result.exitCode : null, stopped: Boolean(handle.killedByAbort) });
  }
  const activity = followUpActivity(handle.pid, turn.sessionId);
  const live = activity ? liveStepsLine(activity.cli, activity.id) : null;
  const exit = await outcome;
  const executionTimeMs = Date.now() - startedAt;

  if (exit) {
    const stdout = handle.stdout ?? "";
    const stderr = handle.stderr ?? "";
    // Read here, so the agent computer does not keep it for a `get_process_output` that never comes.
    processes.release?.(handle.pid);
    return {
      success: exit.exitCode === 0 && !exit.stopped,
      exitCode: exit.exitCode ?? -1,
      stdout: live ? `${stdout}${stdout && !stdout.endsWith("\n") ? "\n" : ""}${live}\n` : stdout,
      stderr,
      executionTimeMs,
      killed: exit.stopped,
      timedOut: false,
    };
  }
  const seconds = Math.round(inTurnWaitMs / 1000);
  return {
    success: true,
    exitCode: 0,
    stdout: [
      `${CLI_NAME[cli]} is still running after ${seconds} seconds, so it goes on in the background (PID ${handle.pid}). No time limit stops it.`,
      `You will get a new turn in this conversation when it finishes, with its exit code and the end of its output. End your turn now: tell the user the run is under way and that you will report when it finishes. Do not poll it, and do not call \`background_follow_up\` for it: it is already watched.`,
      ...(live ? [live] : []),
    ].join("\n"),
    stderr: "",
    executionTimeMs,
    killed: false,
    timedOut: false,
  };
}

export function setInTurnWaitMsForTests(ms: number | null): void {
  inTurnWaitMs = ms ?? IN_TURN_WAIT_MS;
}
