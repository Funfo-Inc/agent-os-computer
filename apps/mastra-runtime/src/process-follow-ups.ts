/**
 * "Tell me when it finishes": one follow-up turn when a background command exits.
 *
 * An agent that starts a long command with `background: true` (a Claude Code
 * or Codex coding run, a build) used to stay in its turn and ask for the
 * output every 30 seconds, one model call per ask, and lost the result if the
 * turn ended first. With the `background_follow_up` tool
 * (tools/background-follow-up.ts) it can end its turn instead: this module
 * waits for the process and, when it exits, asks the control plane to start
 * ONE new turn of the same agent in the same conversation, carrying the exit
 * code and the end of the output (`POST /api/runtime/chat/follow-up`).
 *
 * What it is careful about:
 *   - Opt-in, per command. Nothing is watched unless the agent asked.
 *   - A process the turn's Stop button killed, or the agent killed with
 *     `kill_process`, gets no follow-up: someone already decided it is over.
 *   - The note carries the output's tail itself. `get_process_output` can read
 *     an exited process only once (after a rebuild of the agents too, since
 *     process-carry.ts). A coding CLI's last message (its answer) goes whole,
 *     beside that tail.
 *   - A coding CLI's session becomes the chat's session when its run ends
 *     (coding-sessions.ts), so the next message continues it.
 *   - While a watch is open the agent computer counts as busy
 *     (`/admin/active-runs`), so it is not put to sleep or restarted under a
 *     run nobody is polling. A watch stops counting after `MAX_WATCH_MS`.
 *   - Watches live in memory. A restart of the agent computer ends the process
 *     and the watch with it; no follow-up comes.
 */
import { codingCliOfCommand, codingRunOfCommand, type CodingCli } from "./coding-activity.js";
import { codingCliContextEntries } from "./coding-cli-choice.js";
import { openCodingActivity } from "./coding-activity-store.js";
import { directoryOfCommand, noteCodingSession, sessionIdOfOutput } from "./coding-sessions.js";
import type { RuntimeEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

/** How long a watch keeps the agent computer awake. The process may run longer; the follow-up still comes if the computer is up. */
export const MAX_WATCH_MS = 3 * 60 * 60 * 1000;
/** A follow-up turn may start another watched command; this deep and no further. */
export const MAX_FOLLOW_UP_DEPTH = 3;
export const FOLLOW_UP_DEPTH_KEY = "process_follow_up_depth";
/** `trigger_kind` of a follow-up turn (the control plane stamps it). */
export const FOLLOW_UP_TRIGGER_KIND = "process_follow_up";
const OUTPUT_TAIL_CHARS = 4_000;
const NOTE_MAX_CHARS = 500;
const POST_RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

/** What a watch needs of a background process: Mastra's process handle. */
export type FollowUpHandle = {
  pid: string;
  command?: string;
  wait: (options?: { onStdout: (data: string) => void }) => Promise<{ exitCode?: number }>;
  readonly killedByAbort?: boolean;
  readonly stdout: string;
  readonly stderr: string;
};

export type FollowUpWatch = {
  env: RuntimeEnv;
  handle: FollowUpHandle;
  /**
   * The agent says this is a Claude Code run with a structured log. A run is
   * also shown live without it when its command line says so
   * (`codingCliOfCommand`): `codex exec --json`, or `claude` with stream-json.
   */
  claudeActivity?: boolean;
  agentSlug: string;
  /** The conversation the command was started in: where the follow-up turn runs. */
  sessionId: string;
  /** Who was being answered when the command was started. */
  actingUserId: string;
  /** The agent's own words for what to do when it finishes. */
  note: string | null;
  /** 0 for a command started in a person's turn, +1 for each follow-up turn above it. */
  depth: number;
  /** The turn that started the command, for the dedupe key. */
  runId: string | null;
  /** The working directory the command was started with, when it named one (for the session memory). */
  cwd?: string | null;
  /**
   * The coding CLI choice of the message that started the command (model,
   * effort, API key: coding-cli-choice.ts), carried on to the follow-up turn,
   * which is still that message's work.
   */
  codingCli?: Record<string, string> | null;
  /**
   * Asked when the process exits, before any follow-up is sent. True means the
   * turn that started it was still waiting and took the result itself
   * (coding-run-background.ts), so no follow-up turn is started.
   */
  takenByTurn?: (exit: { exitCode: number | null; stopped: boolean }) => boolean;
};

/** A turn a follow-up can come back to: who it answers, in which conversation, how deep. */
export type FollowUpTurn = {
  agentSlug: string;
  sessionId: string;
  actingUserId: string;
  depth: number;
  runId: string | null;
  /** The turn's coding CLI choice, for the follow-up turn (`FollowUpWatch.codingCli`). */
  codingCli: Record<string, string> | null;
};

/**
 * Whether a process started in this turn can get a follow-up turn, from the
 * turn's request context. Only a chat a person is having with the agent in the
 * Agent OS app, or a follow-up turn in one, and not past `MAX_FOLLOW_UP_DEPTH`.
 * Everything else has no conversation to reopen (a chat-app thread, a visitor,
 * a group or project discussion, a run another agent started), or reports
 * somewhere a follow-up turn would not reach: a task's run closes the task
 * when it ends, so the task would say "started" and never hear the result.
 * Shared by `background_follow_up` and the coding-run rule
 * (coding-run-background.ts), so both serve the same turns.
 */
export function followUpTurnOf(
  read: (key: string) => unknown,
  agentSlug: unknown,
): { turn: FollowUpTurn } | { refusal: string } {
  const sessionId = read("session_id");
  const userId = read("user_id");
  if (typeof agentSlug !== "string" || typeof sessionId !== "string" || typeof userId !== "string") {
    return {
      refusal:
        "A follow-up turn can only be started in an Agent OS chat. Here, check on the process with `get_process_output` instead.",
    };
  }
  const trigger = read("trigger_kind");
  if (
    read("channel") ||
    read("visitor_turn") ||
    read("eval_run_id") ||
    read("turn") ||
    (typeof trigger === "string" && trigger !== FOLLOW_UP_TRIGGER_KIND)
  ) {
    return {
      refusal:
        "A follow-up turn can only be started from a chat with a person in the Agent OS app. Here, wait for the command in this turn: check on it with `get_process_output`, or run it in the foreground with a long `timeout`.",
    };
  }
  const depthValue = read(FOLLOW_UP_DEPTH_KEY);
  const depth = typeof depthValue === "number" && Number.isFinite(depthValue) ? depthValue : 0;
  if (depth >= MAX_FOLLOW_UP_DEPTH) {
    return {
      refusal:
        "This turn is already a follow-up of a follow-up. Wait for this command in the turn (poll `get_process_output`), or report and let the user decide what runs next.",
    };
  }
  const runId = read("runtime_background_run_id");
  return {
    turn: {
      agentSlug,
      sessionId,
      actingUserId: userId,
      depth,
      runId: typeof runId === "string" ? runId : null,
      codingCli: codingCliContextEntries({ get: read }),
    },
  };
}

export type FollowUpPost = (env: RuntimeEnv, body: Record<string, unknown>) => Promise<{ status: number }>;

const realPost: FollowUpPost = async (env, body) => {
  const res = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/chat/follow-up`, env.gatewaySecret, body, {
    timeoutMs: 30_000,
  });
  return { status: res.status };
};

let post: FollowUpPost = realPost;
let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Open watches, by pid (an OS process id: one process at a time has it), with when each was opened. */
const watches = new Map<string, number>();
const activeActivities = new Map<string, { sessionId: string; id: string; cli: CodingCli }>();

/** The live steps of a watched run, for the chat it was started in. */
export function followUpActivity(pid: string, sessionId: string): { id: string; cli: CodingCli } | undefined {
  const entry = activeActivities.get(pid);
  return entry?.sessionId === sessionId ? { id: entry.id, cli: entry.cli } : undefined;
}

export function followUpActivityId(pid: string, sessionId: string): string | undefined {
  return followUpActivity(pid, sessionId)?.id;
}

// A chat waits through delivery, including retries. The OS can reuse its PID
// while delivery is still pending, so the watch itself identifies each entry.
const pendingFollowUps = new Set<FollowUpWatch>();

export function pendingFollowUpSessionIds(): string[] {
  return [...new Set(Array.from(pendingFollowUps, (watch) => watch.sessionId))];
}

/** Processes an agent killed on purpose (`kill_process`): no follow-up for them. */
const killedOnPurpose = new Set<string>();

/** Watches still young enough to keep the agent computer awake. */
export function followUpWatchCount(now = Date.now()): number {
  let count = 0;
  for (const openedAt of watches.values()) if (now - openedAt < MAX_WATCH_MS) count += 1;
  return count;
}

export function isWatchedForFollowUp(pid: string): boolean {
  return watches.has(pid);
}

/** `kill_process` was called for this pid: whoever killed it does not need to be told it ended. */
export function noteProcessKilledOnPurpose(pid: string): void {
  if (watches.has(pid)) killedOnPurpose.add(pid);
}

/** That kill did not happen (the process was not this sandbox's to kill): it still gets its follow-up. */
export function forgetProcessKill(pid: string): void {
  killedOnPurpose.delete(pid);
}

function tail(text: string): { text: string; truncated: boolean } {
  return text.length > OUTPUT_TAIL_CHARS
    ? { text: text.slice(-OUTPUT_TAIL_CHARS), truncated: true }
    : { text, truncated: false };
}

async function deliver(watch: FollowUpWatch, startedAt: number, exitCode: number | null, live?: ReturnType<typeof openCodingActivity>): Promise<void> {
  const { env, handle } = watch;
  if (!env.agentOsApiUrl) return;
  // The completion note is itself a message people can expand. A live CLI
  // puts private reasoning, raw tool I/O and hooks in the same stdout stream,
  // so the note carries the run as its steps, never the stream.
  const activity = live?.activity.snapshot;
  // A coding CLI's last message is its answer: it goes whole, beside the end of the steps before it.
  const lastMessage = live?.activity.lastMessage() ?? "";
  const stdout = tail(live ? live.activity.transcript({ withLastMessage: false }) : handle.stdout ?? "");
  const stderr = tail(activity ? "" : handle.stderr ?? "");
  const body = {
    tenantId: env.tenantId,
    agentSlug: watch.agentSlug,
    sessionId: watch.sessionId,
    actingUserId: watch.actingUserId,
    // One follow-up per process, however many times this is retried.
    followUpKey: `${watch.runId ?? watch.sessionId}:${handle.pid}:${startedAt}`,
    depth: watch.depth,
    note: watch.note ? watch.note.slice(0, NOTE_MAX_CHARS) : null,
    // A web app from before this ignores it, and the follow-up turn runs without the choice.
    ...(watch.codingCli && { codingCli: watch.codingCli }),
    process: {
      ...(live && {
        activity: { id: live.id, status: live.activity.snapshot.status, cli: live.activity.snapshot.cli, counts: live.activity.snapshot.counts },
        // What a web app from before Codex runs were shown reads.
        ...(live.activity.snapshot.cli === "claude" && { claudeActivity: { id: live.id, status: live.activity.snapshot.status } }),
      }),
      pid: handle.pid,
      command: (handle.command ?? "").slice(0, 500),
      exitCode,
      startedAt: new Date(startedAt).toISOString(),
      endedAt: new Date().toISOString(),
      stdoutTail: stdout.text,
      // The web app puts it in the note from this change on (it deploys before this image).
      ...(lastMessage && { lastMessage }),
      stderrTail: stderr.text,
      truncated: Boolean(activity) || stdout.truncated || stderr.truncated,
    },
  };
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { status } = await post(env, body);
      if (status >= 200 && status < 300) return;
      // Refused for a reason a retry will not change (no such conversation,
      // access lost, too many follow-ups, a web app from before this route).
      if (status >= 400 && status < 500 && status !== 429) {
        console.warn(`[process-follow-up] agent=${watch.agentSlug} pid=${handle.pid} refused (HTTP ${status})`);
        return;
      }
    } catch (error) {
      console.warn(
        `[process-follow-up] agent=${watch.agentSlug} pid=${handle.pid} post failed:`,
        error instanceof Error ? error.message : error,
      );
    }
    const delay = POST_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      console.warn(`[process-follow-up] agent=${watch.agentSlug} pid=${handle.pid} gave up`);
      return;
    }
    await sleep(delay);
  }
}

/** A finished Claude Code or Codex run: its session, for the chat's next turns (coding-sessions.ts). */
function rememberCodingSession(
  watch: FollowUpWatch,
  exitCode: number | null,
  stopped: boolean,
  live: ReturnType<typeof openCodingActivity> | undefined,
): void {
  if (!watch.env.root) return;
  try {
    const command = watch.handle.command ?? "";
    const cli = codingRunOfCommand(command) ?? (live ? live.activity.snapshot.cli : null);
    if (!cli) return;
    const stdout = watch.handle.stdout ?? "";
    const id = live?.activity.sessionId() || sessionIdOfOutput(cli, stdout, watch.handle.stderr ?? "");
    if (!id) return;
    void noteCodingSession(
      watch.env.root,
      { agentSlug: watch.agentSlug, chatId: watch.sessionId, userId: watch.actingUserId },
      {
        cli,
        id,
        directory: directoryOfCommand(command, watch.cwd),
        exitCode,
        stopped,
      },
    );
  } catch (error) {
    // The session list is a convenience: it never costs the follow-up.
    console.warn(`[coding-sessions] agent=${watch.agentSlug} pid=${watch.handle.pid} not remembered:`, error instanceof Error ? error.message : error);
  }
}

/**
 * Wait for the process and send the follow-up when it exits. Returns false
 * when this process is already being watched.
 */
export function watchForFollowUp(watch: FollowUpWatch): boolean {
  const id = watch.handle.pid;
  if (watches.has(id)) return false;
  const startedAt = Date.now();
  watches.set(id, startedAt);
  pendingFollowUps.add(watch);
  console.log(`[process-follow-up] agent=${watch.agentSlug} pid=${watch.handle.pid} watching`);
  const cli = codingCliOfCommand(watch.handle.command ?? "");
  const live = cli || watch.claudeActivity ? openCodingActivity(watch.sessionId, cli) : undefined;
  if (live) {
    activeActivities.set(id, { sessionId: watch.sessionId, id: live.id, cli: cli ?? "claude" });
    // wait adds its stdout listener synchronously. Read the retained prefix and
    // subscribe in the same turn so no bytes are missed or played twice.
    live.activity.push(watch.handle.stdout);
  }
  void watch.handle
    .wait(live && { onStdout: (chunk) => live.activity.push(chunk) })
    .then((result) => (typeof result.exitCode === "number" ? result.exitCode : null))
    .catch(() => null)
    .then(async (exitCode) => {
      const onPurpose = killedOnPurpose.delete(id);
      const stopped = onPurpose || Boolean(watch.handle.killedByAbort);
      watches.delete(id);
      activeActivities.delete(id);
      live?.finish(exitCode, stopped);
      // Before the follow-up turn, which lists it, and also when this turn takes the result itself.
      rememberCodingSession(watch, exitCode, stopped, live);
      if (watch.takenByTurn?.({ exitCode, stopped })) {
        console.log(`[process-follow-up] agent=${watch.agentSlug} pid=${watch.handle.pid} answered in its turn: no follow-up`);
        return;
      }
      if (stopped) {
        console.log(`[process-follow-up] agent=${watch.agentSlug} pid=${watch.handle.pid} was stopped: no follow-up`);
        return;
      }
      await deliver(watch, startedAt, exitCode, live);
    })
    .finally(() => pendingFollowUps.delete(watch));
  return true;
}

export function setFollowUpDepsForTests(deps: { post?: FollowUpPost; sleep?: (ms: number) => Promise<void> } | null): void {
  post = deps?.post ?? realPost;
  sleep = deps?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (!deps) {
    watches.clear();
    activeActivities.clear();
    pendingFollowUps.clear();
    killedOnPurpose.clear();
  }
}
