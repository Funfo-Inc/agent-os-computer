// Which agents are mid-turn on this agent computer, whatever started the turn.
//
// The org chart's running count (`GET /api/agents/active-runs` on the control
// plane) starts from rows the control plane wrote: `background_agent_runs` for
// web chat, tasks and hand-offs, `agent_turns` for `@agent` in groups and
// discussions. A turn that begins here has no row — a Lark / Slack / Teams /
// LINE / Discord / iMessage / WeChat message, a teammate called with
// `agent_run`, a queued group mention — so without this those agents read as
// idle while they work.
//
// Every one of those turns is a call to one of an agent's run methods on an
// agent built in agents.ts (`id` = slug): core wakes idle threads and drains
// queued messages through the same public `stream()`. So the run methods are
// wrapped once, on the prototype, and each run is held here until it ends.
//
// A streamed run counts from the call on: core loads memory and runs input
// processors before there is an output to ask, which takes seconds on a long
// thread. Then it counts while its output's public `status` is "running"; that
// leaves "running" on finish, failure, abort, and an approval suspension.
// Entries go when core's own finish signal fires (`_waitUntilFinished`, the one
// its thread runtime watches) or, failing that, on the next read once no longer
// running. MAX_TRACKED_MS bounds an output nobody drains, which would report
// "running" forever.
//
// `/admin/active-runs` reads runCount too, so these turns also hold off a
// restart: a rollout, an Update, or the computer going to sleep. They have no
// row for the control plane to see, and a Lark turn killed that way lost its
// reply and its memory (2026-11-07).
//
// Each run also keeps the chat it works in, as that chat's folder is named
// (`users/<person>/workspace/<chat>`, workspace-scope.ts): a dev server
// running in a chat's folder is in use while that chat has a run going, and
// otherwise stops after an hour nobody opens it (preview-idle-stop.ts).

import { Agent } from "@mastra/core/agent";

import { channelTurnFailedToStart, watchChannelTurn } from "./channel-turn-end.js";
import { resolveWorkspaceIdentity } from "./workspace-scope.js";

/** Longest a run is believed without its finish signal; guards a leaked output. */
export const MAX_TRACKED_MS = 6 * 60 * 60_000;

/** Methods whose resolved value is the run's live output. */
const STREAM_METHODS = ["stream", "resumeStream"] as const;
/** Methods that resolve only once the run is over. */
const SETTLING_METHODS = ["generate", "resumeGenerate"] as const;

/** `chat`: the run's chat, as its folder is named; null when it works in none. */
type Run = { agentId: string; chat: string | null; startedAt: number; isRunning: () => boolean };

export class AgentActivity {
  private readonly runs = new Set<Run>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Hold a run until `done` settles; `isRunning` is asked again at every read. */
  track(
    agentId: string,
    done: Promise<unknown>,
    isRunning: () => boolean = () => true,
    chat: string | null = null,
  ): void {
    const run: Run = { agentId, chat, startedAt: this.now(), isRunning };
    this.runs.add(run);
    const drop = () => {
      this.runs.delete(run);
    };
    done.then(drop, drop);
  }

  /** Hold a streamed run for as long as its output says it is running. */
  trackOutput(agentId: string, output: unknown, chat: string | null = null): void {
    const live = output as { status?: unknown; _waitUntilFinished?: () => Promise<void> } | null;
    if (!live || typeof live.status !== "string") return;
    const finished =
      typeof live._waitUntilFinished === "function"
        ? live._waitUntilFinished()
        : new Promise<void>(() => {});
    this.track(agentId, finished, () => live.status === "running", chat);
  }

  /** Agent ids with at least one run in flight, sorted. */
  busyAgentIds(): string[] {
    return [...new Set(this.liveRuns().map((run) => run.agentId))].sort();
  }

  /** The chats with a run in flight, as `<agent id>/<chat folder>`. */
  busyChats(): Set<string> {
    return new Set(this.liveRuns().flatMap((run) => (run.chat ? [`${run.agentId}/${run.chat}`] : [])));
  }

  /** Runs in flight on this computer, whatever started them. */
  runCount(): number {
    return this.liveRuns().length;
  }

  private liveRuns(): Run[] {
    const cutoff = this.now() - MAX_TRACKED_MS;
    const live: Run[] = [];
    for (const run of this.runs) {
      let running = false;
      try {
        running = run.startedAt >= cutoff && run.isRunning();
      } catch {
        // A status getter that throws says nothing about the run; drop it.
      }
      if (running) live.push(run);
      else this.runs.delete(run);
    }
    return live;
  }
}

let shared: AgentActivity | null = null;

/** The process-wide registry the wrapped prototype reports to. */
export function agentActivity(): AgentActivity {
  shared ??= new AgentActivity();
  return shared;
}

type Wrapped = ((this: { id?: unknown }, ...args: unknown[]) => unknown) & {
  __agentOsActivity?: true;
};

/**
 * The chat a run works in, from the options it was called with: its folder's
 * name (workspace-scope.ts). Null when it says none, or reading it fails: a
 * run is tracked either way.
 */
export function runChat(options: unknown): string | null {
  try {
    const requestContext = (options as { requestContext?: { get?: unknown } } | undefined)?.requestContext;
    if (!requestContext || typeof requestContext.get !== "function") return null;
    return resolveWorkspaceIdentity(requestContext as { get: (key: string) => unknown })?.threadId || null;
  } catch {
    return null;
  }
}

/**
 * Wrap `Agent.prototype`'s run methods so every run reports to
 * {@link agentActivity}. Idempotent; a method core no longer has is logged and
 * skipped, leaving it unwrapped rather than broken.
 */
export function installAgentActivityTracking(activity: AgentActivity = agentActivity()): void {
  const proto = Agent.prototype as unknown as Record<string, unknown>;
  for (const method of [...STREAM_METHODS, ...SETTLING_METHODS]) {
    const original = proto[method] as Wrapped | undefined;
    if (typeof original !== "function") {
      console.error(`[agent-activity] Agent.${method} not found; its runs won't count as active`);
      continue;
    }
    if (original.__agentOsActivity) continue;
    const settles = (SETTLING_METHODS as readonly string[]).includes(method);
    const wrapped: Wrapped = settles
      ? function (this, ...args) {
          const result = original.apply(this, args);
          if (typeof this.id === "string") activity.track(this.id, Promise.resolve(result), undefined, runChat(args[1]));
          return result;
        }
      : async function (this, ...args) {
          const agentId = typeof this.id === "string" ? this.id : null;
          const requestContext = (args[1] as { requestContext?: { get?: (key: string) => unknown } } | undefined)
            ?.requestContext;
          const chat = runChat(args[1]);
          const starting = Promise.resolve(original.apply(this, args));
          if (agentId) activity.track(agentId, starting, undefined, chat);
          let output: unknown;
          try {
            output = await starting;
          } catch (err) {
            if (agentId) channelTurnFailedToStart(agentId, requestContext);
            throw err;
          }
          if (agentId) {
            activity.trackOutput(agentId, output, chat);
            watchChannelTurn(agentId, requestContext, output);
          }
          return output;
        };
    wrapped.__agentOsActivity = true;
    proto[method] = wrapped;
  }
}
