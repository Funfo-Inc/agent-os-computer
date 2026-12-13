// A LINE turn that failed, on an account anyone can write to.
//
// When a run dies, core posts "❌ Error: …" to the chat, and
// channel-error-copy.ts only rewords it. On a private line that is useful: the
// member reads that the model is busy and sends again. On a public Official
// Account the reader is a customer, who was told to "switch this agent to a
// different model" and to quote an OpenAI request id (2026-12-01 to
// 12-05: six times, five customers). None of them got an answer afterwards,
// and nobody on the team knew.
//
// So in a chat anyone can write to (an `open` account's 1-on-1 chats, and
// every group), a failed turn:
//
//   1. sends nothing. The error post is swallowed, and so is whatever the turn
//      had written and not yet sent (the reply is held until the turn ends,
//      line-adapter.ts `holdReplies`): half an answer cut off mid-sentence is
//      no better than the error.
//   2. runs once more, when it has ended, on the next model of the agent's
//      lane (channel-turn-retry.ts). The failures seen were the model's
//      provider breaking off after the answer had started, which the model
//      layer can't retry (lane-fallback-model.ts retries and switches only
//      before the response commits).
//   3. if that fails too, saves a note at the end of the conversation
//      (`lineNotAnsweredNote`): the customer is still waiting. Nothing goes to
//      the customer. Who on the team hears about it, and where, is each
//      agent's own business: a task that reviews the agent's chats
//      (`agent_chat_list`) finds the note and tells them. The agent reads the
//      note too, the next time the customer writes.
//
// A turn that started while the customer was with staff (`line_pause`) writes
// nothing to them anyway: its error is swallowed and that is all.
//
// A provider refusing the message itself (a content policy) is left as it was:
// the customer reads the plain "I can't help with that request"
// (channel-error-copy.ts), which was written for a member of the public. A
// second attempt would be refused the same way, and sending a flagged message
// twice counts twice against the account that sent it.
//
// The error post and the end of the run arrive in either order, so both are
// noted and the decision waits for the pair (or, with no end reported, a
// while). Everything here is in memory: a restart mid-failure loses the retry,
// as it loses the run.

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";

import { isModelRefusal } from "./channel-error-copy.js";
import { onChannelTurnEnd } from "./channel-turn-end.js";
import { retryChannelTurn, retryableMessageId, type TurnRetryOutcome } from "./channel-turn-retry.js";
import { extractErrorEnvelope } from "./model-stream-error.js";

/** Second runs per failed turn. */
const MAX_RETRIES = 1;
/** After the run ends, how long its last posts (the error among them) may still arrive. */
const SETTLE_MS = 1_500;
/** An error with no end of run reported: decide anyway after this long. */
const NO_END_MS = 20_000;
/** Chats tracked at once; the quietest goes first. */
const MAX_CHATS = 1_000;
/** How much of the error the note quotes. */
const QUOTE_CHARS = 300;

/** The run that answers a failed turn reads this first. Nothing from the failed attempt was sent. */
export const LINE_RETRY_NOTE = [
  "Your previous attempt to answer this LINE chat failed with a temporary error on our side, and nothing you wrote in it reached the customer.",
  "Answer their latest message now, in full, as if for the first time. Don't mention the error or apologize for a delay.",
  "Tools you called in the failed attempt may already have taken effect: read their results above before calling one again.",
  "If you handed this chat to staff in that attempt, your message telling the customer so was not sent either: write it now, and it is sent.",
].join(" ");

/** As above, when part of the answer had already gone out (the reply window closed mid-turn). */
export const LINE_RETRY_NOTE_PARTLY_SENT = [
  "Your previous attempt to answer this LINE chat failed with a temporary error on our side before it finished.",
  "Part of what you wrote in it had already been sent to the customer: it is in the conversation above. Don't repeat that part; continue from there and finish the answer.",
  "Don't mention the error. Tools you called in the failed attempt may already have taken effect: read their results above before calling one again.",
].join(" ");

/**
 * How every note left by a turn that failed twice starts. A review of the
 * agent's chats looks for it (docs/channels/line-official-account.md).
 */
export const LINE_NOT_ANSWERED_PREFIX = "[Not answered:";

/**
 * The note saved at the end of the conversation when a turn failed twice. It
 * is read by a person in Agent OS, by a task that reviews the agent's chats,
 * and by the agent itself when the customer writes again.
 */
export function lineNotAnsweredNote(reason: string): string {
  return `${LINE_NOT_ANSWERED_PREFIX} the reply to the customer's message above failed twice with an error on our side (${reason}), and nothing was sent to them. They are still waiting for an answer.]`;
}

type FailureAdapter = {
  decodeThreadId(threadId: string): { chatId: string };
  dropHeld(threadId: string): void;
  withStaff(threadId: string): boolean;
  sentSince(threadId: string, since: number): boolean;
  holdReplies(threadId: string, messageId: string): void;
};

export type LineTurnFailureOptions = {
  agentSlug: string;
  adapter: FailureAdapter;
  /** A chat anyone can write to: errors stay out of it. */
  isPublicChat: (chatId: string) => boolean;
  /** Save `note` at the end of the chat's conversation. False when it couldn't be. */
  saveNote: (threadId: string, note: string) => Promise<boolean>;
  /** Defaults to channel-turn-retry.ts. */
  retry?: {
    /** The message the second run would report its end under, or null when there is nothing to run. */
    messageId: (threadId: string) => string | null;
    run: (threadId: string, note: string) => Promise<TurnRetryOutcome>;
  };
  settleMs?: number;
  noEndMs?: number;
  now?: () => number;
};

type ChatState = {
  threadId: string;
  /** When the turn now running (or last run) got its first message. */
  turnStartedAt: number;
  /** The messages this turn has received: the one that started it and any that joined. */
  turnMessageIds: Set<string>;
  /** An error post was swallowed and is not dealt with yet. */
  error: string | null;
  /** A run ended since the turn's first message. */
  ended: boolean;
  /** Second runs already made for this failure. */
  retries: number;
  unwatch: Array<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
};

/** The shortest honest reason: the provider's code and sentence, else the raw text. */
export function failureReason(raw: string): string {
  const envelope = extractErrorEnvelope(raw);
  const said = envelope?.message?.trim();
  const reason = envelope?.code ? (said ? `${envelope.code}: ${said}` : envelope.code) : said || raw.trim();
  return reason.length > QUOTE_CHARS ? `${reason.slice(0, QUOTE_CHARS)}…` : reason;
}

export type LineTurnFailures = {
  /**
   * An error post is about to go to this LINE chat. True when it was taken
   * care of here and must not be sent.
   */
  intercept(threadId: string, rawError: string): boolean;
  /** Goes around the LINE handler chain, so every message's turn is watched. */
  wrap(handlers: ChannelHandlers): ChannelHandlers;
};

export function createLineTurnFailures(options: LineTurnFailureOptions): LineTurnFailures {
  const { agentSlug, adapter } = options;
  const now = options.now ?? Date.now;
  const retry = options.retry ?? {
    messageId: (threadId: string) => retryableMessageId("line", threadId),
    run: (threadId: string, note: string) => retryChannelTurn("line", threadId, note, agentSlug),
  };
  const settleMs = options.settleMs ?? SETTLE_MS;
  const noEndMs = options.noEndMs ?? NO_END_MS;
  const states = new Map<string, ChatState>();

  const stateFor = (chatId: string, threadId: string): ChatState => {
    let state = states.get(chatId);
    if (!state) {
      state = {
        threadId,
        turnStartedAt: now(),
        turnMessageIds: new Set(),
        error: null,
        ended: false,
        retries: 0,
        unwatch: [],
        timer: null,
      };
    }
    // Re-inserted, so the chat that wrote longest ago is the first dropped.
    states.delete(chatId);
    states.set(chatId, state);
    while (states.size > MAX_CHATS) {
      const oldest = states.keys().next().value;
      if (oldest === undefined) break;
      forget(oldest);
    }
    return state;
  };

  const stopWatching = (state: ChatState) => {
    for (const stop of state.unwatch) stop();
    state.unwatch = [];
  };

  const forget = (chatId: string) => {
    const state = states.get(chatId);
    if (!state) return;
    stopWatching(state);
    if (state.timer) clearTimeout(state.timer);
    states.delete(chatId);
  };

  const decideAfter = (chatId: string, state: ChatState, delayMs: number) => {
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.timer = null;
      void decide(chatId, state).catch((err) => {
        console.error(
          `[line-turn-failure] agent ${agentSlug}: handling a failed turn threw:`,
          err instanceof Error ? err.message : err,
        );
      });
    }, delayMs);
    state.timer.unref?.();
  };

  const watch = (chatId: string, state: ChatState, messageId: string) => {
    state.unwatch.push(
      onChannelTurnEnd(agentSlug, "line", messageId, () => {
        if (states.get(chatId) !== state) return;
        // Messages that joined this turn never report an end of their own.
        stopWatching(state);
        state.ended = true;
        decideAfter(chatId, state, settleMs);
      }),
    );
  };

  const giveUp = async (state: ChatState, raw: string) => {
    const reason = failureReason(raw);
    let saved = false;
    try {
      saved = await options.saveNote(state.threadId, lineNotAnsweredNote(reason));
    } catch (err) {
      console.warn(
        `[line-turn-failure] agent ${agentSlug}: the note could not be saved:`,
        err instanceof Error ? err.message : err,
      );
    }
    console.error(
      `[line-turn-failure] agent ${agentSlug}: a LINE turn failed twice (${reason}); nothing was sent to the customer, ${
        saved ? "and a note was saved in the chat" : "and NO note could be saved in the chat"
      } (${state.threadId})`,
    );
  };

  const decide = async (chatId: string, state: ChatState) => {
    if (states.get(chatId) !== state) return;
    const raw = state.error;
    if (raw === null) {
      // The turn ended with nothing swallowed: answered, or nothing to say.
      if (state.ended) state.retries = 0;
      return;
    }
    state.error = null;
    state.ended = false;
    // The second run carries the newest dispatch's request context, so it
    // reports its end under that message. One this turn never received is a
    // previous turn's (this turn's dispatch failed before it was remembered),
    // and running that again would answer the wrong message.
    const messageId = retry.messageId(state.threadId);
    if (state.retries < MAX_RETRIES && messageId !== null && state.turnMessageIds.has(messageId)) {
      state.retries += 1;
      const partlySent = adapter.sentSince(state.threadId, state.turnStartedAt);
      // Watched before the run exists, so an end that comes at once is heard.
      watch(chatId, state, messageId);
      const outcome = await retry.run(state.threadId, partlySent ? LINE_RETRY_NOTE_PARTLY_SENT : LINE_RETRY_NOTE);
      if (outcome === "started") {
        console.warn(`[line-turn-failure] agent ${agentSlug}: a LINE turn failed (${failureReason(raw)}); running it again`);
        // One reply for the second run too, while the reply token is fresh.
        adapter.holdReplies(state.threadId, messageId);
        return;
      }
      stopWatching(state);
      if (outcome === "superseded") {
        // A newer message has a run of its own, which reads this one too.
        state.retries = 0;
        return;
      }
    }
    state.retries = 0;
    await giveUp(state, raw);
  };

  const intercept = (threadId: string, rawError: string): boolean => {
    const { chatId } = adapter.decodeThreadId(threadId);
    if (!options.isPublicChat(chatId)) return false;
    // Refused, not failed: the customer reads the plain refusal, as before.
    if (isModelRefusal(rawError)) return false;
    adapter.dropHeld(threadId);
    // With staff: this turn sends nothing, so there is nothing to make up for.
    if (adapter.withStaff(threadId)) return true;
    const state = stateFor(chatId, threadId);
    // The id core posts with is the one the turn was dispatched under.
    state.threadId = threadId;
    state.error = rawError;
    decideAfter(chatId, state, state.ended ? settleMs : noEndMs);
    return true;
  };

  const wrap = (handlers: ChannelHandlers): ChannelHandlers => {
    const around = (entry: ChannelHandlers["onDirectMessage"]): ChannelHandlers["onDirectMessage"] => {
      // `false` means "handler disabled" in the ChannelHandlers contract.
      if (entry === false) return false;
      const watched: ChannelHandler = async (thread, message, defaultHandler, ctx) => {
        const { chatId } = adapter.decodeThreadId(thread.id);
        if (options.isPublicChat(chatId)) {
          const state = stateFor(chatId, thread.id);
          const at = now();
          // A message with no run in flight starts a turn; one that joins a
          // running turn doesn't. `ended` is cleared here, so it answers that.
          if (state.unwatch.length === 0 || state.ended) {
            state.turnStartedAt = at;
            state.turnMessageIds = new Set();
            state.ended = false;
            // A person writing again is a new failure to count, not the old one.
            if (state.error === null) state.retries = 0;
          }
          state.threadId = thread.id;
          state.turnMessageIds.add(message.id);
          watch(chatId, state, message.id);
        }
        if (entry) await entry(thread, message, defaultHandler, ctx);
        else await defaultHandler(thread, message);
      };
      return watched;
    };
    return {
      ...handlers,
      onDirectMessage: around(handlers.onDirectMessage),
      onMention: around(handlers.onMention),
      onSubscribedMessage: around(handlers.onSubscribedMessage),
    };
  };

  return { intercept, wrap };
}
