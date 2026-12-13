// Run a channel turn again after it failed.
//
// A turn that dies part-way (the model's provider failing after its answer had
// started, which lane-fallback-model.ts can't retry) leaves the person's
// message saved and unanswered. The platform that wants a second attempt has
// only the chat thread to go by, while the run was started by
// channel-dispatch.ts with a target and a request context nothing else holds.
// So the dispatch leaves the means here, by chat thread, and the platform asks
// for it when its turn failed (line-turn-failure.ts).
//
// The second attempt is not the person's message again, which would be saved
// twice: it is a reminder to the agent that wakes the same thread with the
// same request context, so the run answers as the same sender, with the same
// tools, and reports its end under the same message (channel-turn-end.ts).
//
// The first run broke on the agent's model, so the second starts one step down
// the model's lane (eval-model.ts `chatModel`), with the rest of the lane, the
// first model included, behind it as usual.
//
// Only for the platforms listed below: a handle keeps a turn's request context
// alive until the thread's next message replaces it.
//
// Lark asks differently (lark-turn-failure.ts). Its failure is seen in the
// run's own stream, by the live card, which holds the run's request context.
// So a Lark dispatch is remembered by that context and run again by it
// (`retryableRun`, `retryChannelRun`): two bots in one Lark group share the
// chat thread's id, and a thread-keyed handle would hand one bot the other's
// turn. Nothing is kept alive: the entry goes when the context does.

import { RETRY_ON_NEXT_MODEL_KEY } from "./eval-model.js";

/** Platforms whose turns can be run again, asked for by chat thread. */
const RETRYABLE_PLATFORMS = new Set(["line"]);

/** Platforms whose failed run is run again as itself, asked for by its request context. */
const RUN_RETRYABLE_PLATFORMS = new Set(["lark"]);

/** Enough for every chat in flight; the chat that wrote longest ago goes first. */
const MAX_HANDLES = 256;

export type TurnRetryOutcome =
  /** A run was started for the reminder. */
  | "started"
  /** The thread already has a run (a newer message): that one answers. */
  | "superseded"
  /** Nothing to retry with (no dispatch remembered, or core refused). */
  | "unavailable";

type Accepted = { action: string; output?: { consumeStream(): Promise<unknown> } };

export type RetryingAgent = {
  /** The agent's slug. */
  id?: unknown;
  sendSignal?: (
    signal: { type: "system-reminder"; contents: string },
    target: {
      resourceId: string;
      threadId: string;
      ifActive: { behavior: "discard" };
      ifIdle: { behavior: "wake"; streamOptions: Record<string, unknown> };
    },
  ) => { accepted: Promise<Accepted> };
};

type Handle = {
  agent: RetryingAgent;
  memory: { thread: string; resource: string };
  requestContext: unknown;
  /** The message this dispatch carried: a run started with it reports its end under this id. */
  messageId: string | null;
  autoResumeSuspendedTools?: true;
};

const handles = new Map<string, Handle>();

/** A dispatch by its own request context, with the agent it was for. */
type RunHandle = Handle & { agentSlug: string; platform: string; threadId: string };

const runs = new WeakMap<object, RunHandle>();

const handleKey = (platform: string, threadId: string) => `${platform}:${threadId}`;

/** The platform, chat thread and message a run's request context says it answers, if any. */
function channelThreadOf(
  requestContext: unknown,
): { platform: string; threadId: string; messageId: string | null } | null {
  const channel = (requestContext as { get?: (key: string) => unknown } | null | undefined)?.get?.("channel") as
    | { platform?: unknown; threadId?: unknown; messageId?: unknown }
    | undefined;
  if (typeof channel?.platform !== "string" || typeof channel.threadId !== "string") return null;
  return {
    platform: channel.platform,
    threadId: channel.threadId,
    messageId: typeof channel.messageId === "string" ? channel.messageId : null,
  };
}

/** A message was dispatched: keep what running its turn again would need. */
export function rememberChannelDispatch(
  agent: RetryingAgent,
  args: {
    requestContext: unknown;
    memory: { thread: string; resource: string };
    autoResumeSuspendedTools?: true;
  },
): void {
  const channel = channelThreadOf(args.requestContext);
  if (!channel || typeof agent.sendSignal !== "function") return;
  if (RUN_RETRYABLE_PLATFORMS.has(channel.platform)) {
    if (typeof agent.id !== "string" || !agent.id) return;
    if (typeof args.requestContext !== "object" || args.requestContext === null) return;
    runs.set(args.requestContext, {
      agent,
      agentSlug: agent.id,
      platform: channel.platform,
      threadId: channel.threadId,
      memory: args.memory,
      requestContext: args.requestContext,
      messageId: channel.messageId,
      ...(args.autoResumeSuspendedTools ? { autoResumeSuspendedTools: true } : {}),
    });
    return;
  }
  if (!RETRYABLE_PLATFORMS.has(channel.platform)) return;
  const key = handleKey(channel.platform, channel.threadId);
  handles.delete(key);
  handles.set(key, {
    agent,
    memory: args.memory,
    requestContext: args.requestContext,
    messageId: channel.messageId,
    ...(args.autoResumeSuspendedTools ? { autoResumeSuspendedTools: true } : {}),
  });
  while (handles.size > MAX_HANDLES) {
    const oldest = handles.keys().next().value;
    if (oldest === undefined) break;
    handles.delete(oldest);
  }
}

/**
 * The message the thread's newest dispatch carried, or null when none is
 * remembered. A second run reports its end under this id, and a caller checks
 * it against the turn that failed: a dispatch that failed before it got here
 * leaves the previous turn's handle, which must not answer for this one.
 */
export function retryableMessageId(platform: string, threadId: string): string | null {
  return handles.get(handleKey(platform, threadId))?.messageId ?? null;
}

type ContextMarks = { set?: (key: string, value: unknown) => void; delete?: (key: string) => boolean };

/**
 * Wake the thread's agent again with `note`, as the turn that last ran there,
 * on the next model of `agentSlug`'s lane. Resolves once core has decided; the
 * run, if one started, drains in the background like any channel turn.
 */
export async function retryChannelTurn(
  platform: string,
  threadId: string,
  note: string,
  agentSlug: string,
): Promise<TurnRetryOutcome> {
  const handle = handles.get(handleKey(platform, threadId));
  if (!handle || typeof handle.agent.sendSignal !== "function") return "unavailable";
  // The context is the failed turn's, whose run has ended: marked in place,
  // and unmarked again when no run starts with it.
  const context = handle.requestContext as ContextMarks | null | undefined;
  context?.set?.(RETRY_ON_NEXT_MODEL_KEY, agentSlug);
  const outcome = await wake(handle, note);
  if (outcome !== "started") context?.delete?.(RETRY_ON_NEXT_MODEL_KEY);
  return outcome;
}

/** A run that can be run again: whose it is, and whether it already was. */
export type RetryableRun = {
  agentSlug: string;
  platform: string;
  threadId: string;
  /** The message the run answers: its end, and its second run's, are reported under this id. */
  messageId: string | null;
  /** This run is itself a second attempt. */
  retried: boolean;
};

function runHandleOf(requestContext: unknown): RunHandle | null {
  if (typeof requestContext !== "object" || requestContext === null) return null;
  return runs.get(requestContext) ?? null;
}

/** The run `requestContext` was dispatched for, when its platform runs a failed run again. */
export function retryableRun(requestContext: unknown): RetryableRun | null {
  const handle = runHandleOf(requestContext);
  if (!handle) return null;
  const marks = requestContext as { get?: (key: string) => unknown };
  return {
    agentSlug: handle.agentSlug,
    platform: handle.platform,
    threadId: handle.threadId,
    messageId: handle.messageId,
    retried: marks.get?.(RETRY_ON_NEXT_MODEL_KEY) !== undefined,
  };
}

/**
 * Wake the agent again with `note`, as the run `requestContext` was dispatched
 * for, on the next model of its lane. Resolves once core has decided; the run,
 * if one started, drains in the background like any channel turn.
 */
export async function retryChannelRun(requestContext: unknown, note: string): Promise<TurnRetryOutcome> {
  const handle = runHandleOf(requestContext);
  if (!handle || typeof handle.agent.sendSignal !== "function") return "unavailable";
  const context = handle.requestContext as ContextMarks | null | undefined;
  context?.set?.(RETRY_ON_NEXT_MODEL_KEY, handle.agentSlug);
  const outcome = await wake(handle, note);
  if (outcome !== "started") context?.delete?.(RETRY_ON_NEXT_MODEL_KEY);
  return outcome;
}

async function wake(handle: Handle, note: string): Promise<TurnRetryOutcome> {
  if (typeof handle.agent.sendSignal !== "function") return "unavailable";
  try {
    const sent = handle.agent.sendSignal(
      { type: "system-reminder", contents: note },
      {
        resourceId: handle.memory.resource,
        threadId: handle.memory.thread,
        // A newer message already has a run, and it reads the unanswered one too.
        ifActive: { behavior: "discard" },
        ifIdle: {
          behavior: "wake",
          streamOptions: {
            requestContext: handle.requestContext,
            memory: handle.memory,
            ...(handle.autoResumeSuspendedTools ? { autoResumeSuspendedTools: true } : {}),
          },
        },
      },
    );
    const accepted = await sent.accepted;
    if (accepted.action === "wake" && accepted.output) {
      void accepted.output.consumeStream().catch((err: unknown) => {
        console.warn(
          `[channel-turn-retry] second run on thread ${handle.memory.thread} failed:`,
          err instanceof Error ? err.message : err,
        );
      });
      return "started";
    }
    if (accepted.action === "discard") return "superseded";
    console.warn(
      `[channel-turn-retry] thread ${handle.memory.thread} was not run again (action: ${accepted.action})`,
    );
    return "unavailable";
  } catch (err) {
    console.warn(
      `[channel-turn-retry] thread ${handle.memory.thread} could not be run again:`,
      err instanceof Error ? err.message : err,
    );
    return "unavailable";
  }
}

/** Test hook. */
export function __clearChannelTurnRetries(): void {
  handles.clear();
}
