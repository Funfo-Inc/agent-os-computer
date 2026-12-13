// A Lark turn that failed part-way is run once more.
//
// When a run failed, the Lark card ended with the error and the person had to
// send the message again. On one agent computer four Lark turns ended that way between
// 2026-11-20 and 12-08, the last one as "❌ Error: terminated": the model's
// provider had closed the connection after the reply had started, which the
// model layer can't retry (stream-reconnect-model.ts stops at the first
// visible output).
//
// So a failed Lark turn, in a DM or a group:
//
//   1. doesn't show the error. The live card (live-card.ts) asks here when its
//      run fails; when the turn will be run again, a card already in the chat
//      keeps its steps, loses the half-written reply and says it is trying
//      again, and a turn that had shown nothing yet stays silent.
//   2. runs once more, when the failed run has ended, on the next model of the
//      agent's lane (channel-turn-retry.ts `retryChannelRun`), with the failed
//      run's own request context: the same sender, tools and message. The
//      second run draws a card of its own.
//   3. shows the error after all when no second run could be started, and
//      when the second run fails too: a run is retried once
//      (`RetryableRun.retried`), so its card ends with the error as before.
//
// Left as they are: a provider refusing the message and an agent held back
// from a shared key (`isLastingFailure`: a second attempt would end the same
// way), a turn someone stopped (an abort, not an error), and Lark with the
// live card switched off, where core posts the error itself.
//
// For everyone who waits on the turn's end (a group's marker,
// lark-group-thread.ts), the turn ends with its second run
// (channel-turn-end.ts `rerunChannelTurnAfterEnd`).
//
// Nothing here survives a restart: a restart mid-failure loses the retry, as
// it loses the run.

import { isLastingFailure } from "./channel-error-copy.js";
import { channelTurnEnded, rerunChannelTurnAfterEnd } from "./channel-turn-end.js";
import { retryableRun, retryChannelRun, type TurnRetryOutcome } from "./channel-turn-retry.js";

/** After the failed run ends, how long its thread gets to go idle before it is woken again. */
const SETTLE_MS = 1_500;
/** A failed run whose end is never reported: stop waiting and show the error. */
const NO_END_MS = 20_000;
/** How much of the error a log line quotes. */
const QUOTE_CHARS = 300;

/** The run that answers a failed Lark turn reads this first. The half reply was taken off the card. */
export const LARK_RETRY_NOTE = [
  "Your previous attempt to answer this Lark message failed with a temporary error on our side before it finished, and the reply you were writing was not delivered.",
  "Answer the person's latest message now, in full, as if for the first time. Don't mention the error or apologize for a delay.",
  "Tools you called in the failed attempt may already have taken effect: read their results above before calling one again.",
].join(" ");

export type LarkTurnRetryOptions = {
  settleMs?: number;
  noEndMs?: number;
  /** Defaults to channel-turn-retry.ts. */
  run?: (requestContext: unknown, note: string) => Promise<TurnRetryOutcome>;
};

let defaults: LarkTurnRetryOptions = {};

/** Test hook: the waits (and the wake) every later call uses. */
export function __setLarkTurnRetryDefaults(options: LarkTurnRetryOptions = {}): void {
  defaults = options;
}

/**
 * The run answering `requestContext` failed with `rawError`. True when the
 * turn will be run again, so the chat must not be shown the error. `giveUp` is
 * called if no second run starts after all, to show it then.
 */
export function retryFailedLarkTurn(
  requestContext: unknown,
  rawError: string,
  giveUp: () => void | Promise<void>,
  options: LarkTurnRetryOptions = {},
): boolean {
  const run = retryableRun(requestContext);
  if (!run || run.platform !== "lark" || run.retried || !run.messageId) return false;
  if (isLastingFailure(rawError)) return false;
  const { agentSlug, messageId } = run;
  const settleMs = options.settleMs ?? defaults.settleMs ?? SETTLE_MS;
  const noEndMs = options.noEndMs ?? defaults.noEndMs ?? NO_END_MS;
  const wake = options.run ?? defaults.run ?? retryChannelRun;
  const reason = rawError.trim().slice(0, QUOTE_CHARS) || "unknown error";
  const tag = `[lark-turn-failure] agent ${agentSlug}:`;

  const showError = async (why: string) => {
    console.error(`${tag} a Lark turn failed (${reason}) and was not run again: ${why}`);
    try {
      await giveUp();
    } catch (err) {
      console.warn(`${tag} the error could not be shown:`, err instanceof Error ? err.message : err);
    }
  };

  const runAgain = async () => {
    let outcome: TurnRetryOutcome;
    try {
      outcome = await wake(requestContext, LARK_RETRY_NOTE);
    } catch (err) {
      console.warn(`${tag} waking the turn again threw:`, err instanceof Error ? err.message : err);
      outcome = "unavailable";
    }
    if (outcome === "started") {
      console.warn(`${tag} a Lark turn failed (${reason}); running it again`);
      return;
    }
    // No second run: the turn is over for whoever waited on its end.
    channelTurnEnded(agentSlug, "lark", messageId, false);
    if (outcome === "superseded") {
      // A newer message has a run of its own, which reads this one too.
      console.warn(`${tag} a Lark turn failed (${reason}); a newer message's run answers instead`);
      return;
    }
    await showError("no second run could be started");
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopWaiting = rerunChannelTurnAfterEnd(agentSlug, "lark", messageId, (saved) => {
    if (timer) clearTimeout(timer);
    // It ended well after all: there is nothing to make up for.
    if (saved) return;
    const settle = setTimeout(() => void runAgain(), settleMs);
    settle.unref?.();
  });
  timer = setTimeout(() => {
    stopWaiting();
    void showError("its end was never reported");
  }, noEndMs);
  timer.unref?.();
  return true;
}
