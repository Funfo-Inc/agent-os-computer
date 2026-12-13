// When the turn a channel message started is over.
//
// Whoever handles a channel message never gets its run back: dispatch resolves
// once core has accepted the message (channel-dispatch.ts), and a queued group
// mention runs later, started by core. Every such run does pass through the
// agent's `stream`, with the message's own request context, so agent-activity.ts
// reports each one here and the handler subscribes by message.
//
// Keyed by agent as well as message: two bots in one Lark group receive the same
// message id, and a teammate run under `agent_run` can carry its caller's channel
// context while the caller is still working.
//
// `saved` is true when the run finished normally (or stopped to wait for an
// approval), which is when core has written the turn to memory. A process that
// dies mid-run never reports at all, and that silence is what a subscriber relies
// on: lark-group-thread.ts moves its durable marker only on a saved turn.
//
// A message can have more than one subscriber: a LINE group mention is watched
// by the reply hold (line-adapter.ts) and by the group log (line-group-thread.ts).
//
// A Lark turn whose run failed is run once more (lark-turn-failure.ts), and for
// its subscribers the turn ends with that second run: a group's marker moves
// when the second run was saved, as if the first had been. So whoever runs it
// again takes the first run's end for itself (`rerunChannelTurnAfterEnd`), and
// reports the turn ended if no second run starts after all.

/** Enough for every message in flight; an entry whose turn never ran goes first. */
const MAX_WATCHED_TURNS = 512;

type TurnEndListener = (saved: boolean) => void;

const listeners = new Map<string, Set<TurnEndListener>>();

/** Turns about to be run again: who hears the failed run's end in place of the subscribers. */
const reruns = new Map<string, TurnEndListener>();

const turnKey = (agentSlug: string, platform: string, messageId: string) =>
  `${agentSlug}:${platform}:${messageId}`;

/** Hear when this agent's turn for this message ends. Returns the unsubscribe. */
export function onChannelTurnEnd(
  agentSlug: string,
  platform: string,
  messageId: string,
  listener: TurnEndListener,
): () => void {
  const key = turnKey(agentSlug, platform, messageId);
  const subscribed = listeners.get(key) ?? new Set<TurnEndListener>();
  // Re-inserted, so the newest message is the last to be dropped below.
  listeners.delete(key);
  subscribed.add(listener);
  listeners.set(key, subscribed);
  while (listeners.size > MAX_WATCHED_TURNS) {
    const oldest = listeners.keys().next().value;
    if (oldest === undefined) break;
    listeners.delete(oldest);
  }
  return () => {
    const current = listeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) listeners.delete(key);
  };
}

/**
 * This turn's run failed and is about to be run again. `onEnd` hears the end
 * of the failing run, and when that end is a failure the turn's subscribers
 * don't: they hear the second run's instead. Whoever asked must call
 * `channelTurnEnded(…, false)` if no second run starts. Returns the undo.
 */
export function rerunChannelTurnAfterEnd(
  agentSlug: string,
  platform: string,
  messageId: string,
  onEnd: TurnEndListener,
): () => void {
  const key = turnKey(agentSlug, platform, messageId);
  reruns.delete(key);
  reruns.set(key, onEnd);
  while (reruns.size > MAX_WATCHED_TURNS) {
    const oldest = reruns.keys().next().value;
    if (oldest === undefined) break;
    reruns.delete(oldest);
  }
  return () => {
    if (reruns.get(key) === onEnd) reruns.delete(key);
  };
}

/** Tell the turn's subscribers it ended. Fires once; a listener that throws is logged. */
export function channelTurnEnded(agentSlug: string, platform: string, messageId: string, saved: boolean): void {
  const key = turnKey(agentSlug, platform, messageId);
  const rerun = reruns.get(key);
  if (rerun) {
    reruns.delete(key);
    try {
      rerun(saved);
    } catch (err) {
      console.warn(`[channel-turn-end] rerun hook failed for ${key}:`, err instanceof Error ? err.message : err);
    }
    // The turn isn't over: its second run reports the end the subscribers wait for.
    if (!saved) return;
  }
  const subscribed = listeners.get(key);
  if (!subscribed) return;
  listeners.delete(key);
  for (const listener of subscribed) {
    try {
      listener(saved);
    } catch (err) {
      console.warn(`[channel-turn-end] listener failed for ${key}:`, err instanceof Error ? err.message : err);
    }
  }
}

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

/** The platform and message a run's request context says it answers, if any. */
function channelMessageOf(requestContext: ContextReader): { platform: string; messageId: string } | null {
  const channel = requestContext?.get?.("channel") as { platform?: unknown; messageId?: unknown } | undefined;
  if (typeof channel?.platform !== "string" || typeof channel.messageId !== "string") return null;
  return { platform: channel.platform, messageId: channel.messageId };
}

/** Who a chat's running turn answers, and which run it is (`runningChannelTurn`). */
export type RunningChannelTurn = { userId: string | null; runId: string | null };

/** The turn running in each chat, by agent, platform and chat thread. */
const runningTurns = new Map<string, RunningChannelTurn>();

/** The chat thread and sender a run's request context names, if any. */
function channelChatOf(requestContext: ContextReader): { threadId: string; userId: string | null } | null {
  const channel = requestContext?.get?.("channel") as { threadId?: unknown; userId?: unknown } | undefined;
  if (typeof channel?.threadId !== "string") return null;
  return { threadId: channel.threadId, userId: typeof channel.userId === "string" && channel.userId ? channel.userId : null };
}

/**
 * The turn this agent is running in this chat right now, as far as its runs
 * have reported: who it answers and its run id. channel-dispatch.ts lets a
 * group member's follow-up mention join their own running turn, never
 * someone else's.
 */
export function runningChannelTurn(agentSlug: string, platform: string, threadId: string): RunningChannelTurn | null {
  return runningTurns.get(turnKey(agentSlug, platform, threadId)) ?? null;
}

/**
 * Runs already watched. Core's `stream` passes through the wrapped method more
 * than once for one run (agent-activity.ts), and a run that reported its end
 * twice would have its second report taken for the end of the turn's second
 * run (`rerunChannelTurnAfterEnd`).
 */
const watchedRuns = new WeakSet<object>();

/** A run for a channel message started and has its output: report when it ends, once. */
export function watchChannelTurn(agentSlug: string, requestContext: ContextReader, output: unknown): void {
  const message = channelMessageOf(requestContext);
  const live = output as { status?: unknown; runId?: unknown; _waitUntilFinished?: () => Promise<void> } | null;
  if (!message || !live || typeof live._waitUntilFinished !== "function") return;
  if (watchedRuns.has(live)) return;
  watchedRuns.add(live);
  const { platform, messageId } = message;
  const chat = channelChatOf(requestContext);
  const chatKey = chat ? turnKey(agentSlug, platform, chat.threadId) : null;
  const running: RunningChannelTurn = {
    userId: chat?.userId ?? null,
    runId: typeof live.runId === "string" ? live.runId : null,
  };
  if (chatKey) runningTurns.set(chatKey, running);
  const ended = (saved: boolean) => {
    // A turn that started after this one keeps its place.
    if (chatKey && runningTurns.get(chatKey) === running) runningTurns.delete(chatKey);
    channelTurnEnded(agentSlug, platform, messageId, saved);
  };
  void live._waitUntilFinished().then(
    () => ended(live.status === "success" || live.status === "suspended"),
    () => ended(false),
  );
}

/** A run for a channel message never got as far as an output. */
export function channelTurnFailedToStart(agentSlug: string, requestContext: ContextReader): void {
  const message = channelMessageOf(requestContext);
  if (message) channelTurnEnded(agentSlug, message.platform, message.messageId, false);
}

/** Test hook. */
export function __clearChannelTurnListeners(): void {
  listeners.clear();
  reruns.clear();
  runningTurns.clear();
}
