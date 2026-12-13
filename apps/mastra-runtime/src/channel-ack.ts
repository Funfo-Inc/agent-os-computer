// "Working on it" acknowledgment for channel-originated messages.
//
// Lark has no bot typing indicator in DMs, so an inbound message gets a
// reaction (`OnIt`) as the channel-native "I'm on it" marker, cleared once the
// agent has actually said something.
//
// The subtlety is WHEN to clear it. The obvious place — after the channel
// handler returns — is wrong: `AgentChannels.handleChatMessage` only creates
// the memory thread and `sendSignal`s the run, then resolves. The reply is
// rendered later, by the background thread-subscription consumer, and (because
// core buffers text deltas and flushes them at step/finish) it lands as ONE
// `thread.post`. So clearing on handler return dropped the marker within a
// second or so of the message arriving, leaving the user staring at a chat
// with no sign of activity for the several seconds until the reply appeared.
//
// Instead the marker survives until the agent's FIRST outbound message on that
// conversation actually lands: we patch the adapter's `postMessage` (the single
// funnel for `sdkThread.post`, which is all core uses to render replies, error
// messages and approval cards) and settle the pending acks for the thread once
// the post resolves. Removing AFTER the post resolves — rather than racing it —
// means there is never a moment with neither the marker nor the reply on screen.
//
// Backstops, because a reaction that never clears looks like a hung agent:
//   - a turn that ends having posted nothing clears its own markers at its
//     final step (`settleAckAtTurnEnd`, called by reply-buttons.ts). An agent
//     told to answer only when mentioned reads an unmentioned thread reply and
//     says nothing, and the marker used to sit there for 15 minutes;
//   - a run that never reaches a final step (a crash, a lost stream) is caught
//     by a safety timer;
//   - a handler that throws before the run starts settles immediately
//     (channel-mirror.ts).

/** Minimal adapter surface this needs. Every chat-SDK adapter has these. */
type AckAdapter = {
  addReaction(threadId: string, messageId: string, emoji: string): Promise<void>;
  removeReaction(threadId: string, messageId: string, emoji: string): Promise<void>;
  /**
   * Maps a platform thread id to its conversation id. Acks are keyed by
   * conversation, not thread: in Lark every new top-level DM message gets its
   * own thread handle (`lark:{chatId}:{rootId}`), so a reply posted while a
   * second message is in flight carries a DIFFERENT thread id than the one the
   * first message was acked under. Falls back to the raw thread id.
   */
  channelIdFromThreadId?(threadId: string): string;
};

export type ChannelAck = {
  /** Mark an inbound message as being worked on. */
  begin(threadId: string, messageId: string): void;
  /** Clear the marker now — nothing will be posted for this message. */
  settle(threadId: string, messageId: string): void;
};

/**
 * How long a marker may survive with no outbound message before it is cleared
 * anyway. Long enough not to cut short a genuinely slow run (agents driving a
 * CLI can work for many minutes), short enough that a silent run doesn't leave
 * a stale reaction sitting in the chat forever.
 */
const DEFAULT_ACK_MAX_MS = 15 * 60_000;

type PendingAck = {
  threadId: string;
  messageId: string;
  /** Resolves true once the reaction is actually on the message. */
  added: Promise<boolean>;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
};

/**
 * Build a reaction-based ack controller and wire it to the adapter's outbound
 * path: the marker clears when the agent's first message on the conversation
 * lands. Patches `adapter.postMessage` in place — pass an adapter instance this
 * agent owns (channels.ts mints one per agent).
 */
export function createReactionAck(
  adapter: AckAdapter,
  opts: { emoji: string; platform: string; maxMs?: number },
): ChannelAck {
  const maxMs = opts.maxMs ?? DEFAULT_ACK_MAX_MS;
  const pending = new Map<string, Map<string, PendingAck>>();

  const conversationKey = (threadId: string): string => {
    try {
      return adapter.channelIdFromThreadId?.(threadId) || threadId;
    } catch {
      return threadId;
    }
  };

  const settleEntry = async (key: string, messageId: string): Promise<void> => {
    const byMessage = pending.get(key);
    const entry = byMessage?.get(messageId);
    if (!byMessage || !entry || entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    byMessage.delete(messageId);
    if (byMessage.size === 0) pending.delete(key);

    // Never remove before the add landed: a fast reply can outrun the reaction
    // API call, and removing a reaction that isn't there yet leaves it stuck on
    // the message forever.
    if (!(await entry.added)) return;
    try {
      await adapter.removeReaction(entry.threadId, entry.messageId, opts.emoji);
    } catch (err) {
      // Removing a reaction that was never added fails by design; only log
      // removals that fail for some other reason.
      const reason = err instanceof Error ? err.message : String(err);
      if (!/no reaction of type/i.test(reason)) {
        console.warn(
          `[channel-ack] ack reaction removal failed (${opts.platform} message ${messageId}): ${reason}`,
        );
      }
    }
  };

  const settleConversation = (threadId: string): void => {
    const byMessage = pending.get(conversationKey(threadId));
    if (!byMessage) return;
    for (const messageId of [...byMessage.keys()]) {
      void settleEntry(conversationKey(threadId), messageId);
    }
  };

  patchOutbound(adapter, opts.platform, settleConversation);

  // The turn's own markers: the message that started it, anything else acked
  // on the same thread (a message sent mid-run joins the running turn), and
  // in a DM the whole conversation. Another thread of the same channel may
  // still be running, so the channel's other markers stay.
  controllers.set(adapter as unknown as object, (turn) => {
    const key = conversationKey(turn.threadId);
    const byMessage = pending.get(key);
    if (!byMessage) return;
    for (const entry of [...byMessage.values()]) {
      if (turn.isDM || entry.threadId === turn.threadId || entry.messageId === turn.messageId) {
        void settleEntry(key, entry.messageId);
      }
    }
  });

  return {
    begin(threadId, messageId) {
      const key = conversationKey(threadId);
      let byMessage = pending.get(key);
      if (!byMessage) {
        byMessage = new Map();
        pending.set(key, byMessage);
      }
      if (byMessage.has(messageId)) return;
      // Best-effort: a failed reaction must never block the reply — but log the
      // failure (likely a missing app scope on the platform side) so it is
      // diagnosable from the runtime logs.
      const added = adapter
        .addReaction(threadId, messageId, opts.emoji)
        .then(() => true)
        .catch((err: unknown) => {
          console.warn(
            `[channel-ack] ack reaction failed (${opts.platform} message ${messageId}):`,
            err instanceof Error ? err.message : err,
          );
          return false;
        });
      const timer = setTimeout(() => {
        void settleEntry(key, messageId);
      }, maxMs);
      // Never hold the process open on a marker that may outlive the run.
      timer.unref?.();
      byMessage.set(messageId, { threadId, messageId, added, timer, settled: false });
    },
    settle(threadId, messageId) {
      void settleEntry(conversationKey(threadId), messageId);
    },
  };
}

type TurnEnd = { threadId: string; messageId: string | null; isDM: boolean };

/** The ack controller of each adapter instance, for the turn-end hook. */
const controllers = new WeakMap<object, (turn: TurnEnd) => void>();

/**
 * A turn on this adapter has ended: clear its markers if they are still up.
 * After a reply this is a no-op (the post already cleared them). An adapter
 * with no reaction ack is ignored.
 */
export function settleAckAtTurnEnd(adapter: unknown, turn: TurnEnd): void {
  if (!adapter || typeof adapter !== "object") return;
  controllers.get(adapter)?.(turn);
}

/**
 * Wrap the adapter's `postMessage` so the first message the agent posts to a
 * conversation clears that conversation's pending markers. If a future adapter
 * version renames the method this degrades to timer-only clearing rather than
 * breaking replies.
 */
function patchOutbound(
  adapter: AckAdapter,
  platform: string,
  onPosted: (threadId: string) => void,
): void {
  const target = adapter as unknown as {
    postMessage?: (threadId: string, message: unknown) => Promise<unknown>;
  };
  const original = target.postMessage;
  if (typeof original !== "function") {
    console.error(
      `[channel-ack] ${platform} adapter has no postMessage; the working-on-it reaction will only clear on the safety timer`,
    );
    return;
  }
  target.postMessage = async (threadId: string, message: unknown) => {
    const result = await original.call(adapter, threadId, message);
    onPosted(threadId);
    return result;
  };
}
