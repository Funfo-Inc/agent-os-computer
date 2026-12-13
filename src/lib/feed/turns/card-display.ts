import { REPLY_ACTIVITY_LIMIT, type ReplyCard } from "./card";
import { CARD_COPY, detectCardLang, type CardLang } from "./card-steps";

/**
 * How a reply card reads, from its card and the message's `status` together.
 * The card is what the agent computer last wrote; the status is what the
 * platform decided since: a redelivery marks a lost card `interrupted`, a
 * failed turn marks its message `failed`, and a turn ended from outside (Stop
 * before the agent computer answered) leaves a "working" card on a message
 * that is no longer streaming.
 *
 * Pure and client-safe.
 */
export type ReplyCardDisplay =
  | "working"
  | "done"
  | "stopped"
  | "failed"
  | "continued"
  | "interrupted"
  /** The turn ended without the card's last write. Nothing is still running. */
  | "ended";

export function replyCardDisplay(card: ReplyCard, messageStatus: string | null | undefined): ReplyCardDisplay {
  if (card.interrupted) return "interrupted";
  if (messageStatus === "failed") return card.state === "stopped" || card.state === "continued" ? card.state : "failed";
  if (messageStatus === "streaming") return card.state;
  return card.state === "working" ? "ended" : card.state;
}

/** Prefer a specific progress/approval note; otherwise show the latest reported activity.
 * Steps are grouped tool-call labels, not a list of completed operations. */
export function replyCardWorkingLabel(card: ReplyCard): string | null {
  const status = card.status?.replace(/^⏳\s*/u, "").trim();
  const generic = !status || ["Working on it…", "Working…", "作業中…", "处理中…", "工作中…"].includes(status);
  if (!generic) return status;
  const step = card.steps.at(-1)?.replace(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u, "").trim();
  return step || status || null;
}

/**
 * How far a teammate the reply handed work to has got ("Working with a table ·
 * 412 steps"), off the newest working step that says. Null when none does:
 * an agent computer older than 0.311.0, or no hand-off running.
 */
export function replyCardWorkingDetail(card: ReplyCard): string | null {
  const steps = card.activity ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.status === "working" && step.detail) return step.detail;
  }
  return null;
}

/**
 * How many steps a working reply has started ("2 steps"), in the language of
 * its label so the line stays in one language. Null on the first step (the
 * label is that step), on a card that carries labels only (they are folded),
 * and at the cap (the card then holds the latest steps, not all of them).
 */
export function replyCardWorkingCount(card: ReplyCard, workingLabel: string | null, fallback: CardLang): string | null {
  const count = card.activity?.length ?? 0;
  if (count < 2 || count >= REPLY_ACTIVITY_LIMIT) return null;
  return CARD_COPY[detectCardLang(workingLabel) ?? fallback].steps(count);
}

/** Stop belongs to a card still being written; Retry to one that didn't finish. */
export function replyCardActions(
  display: ReplyCardDisplay,
  input: { turnId: string | null | undefined; canStop: boolean; canRetry: boolean },
): { stop: boolean; retry: boolean } {
  if (!input.turnId) return { stop: false, retry: false };
  return {
    stop: input.canStop && display === "working",
    retry: input.canRetry && (display === "failed" || display === "stopped" || display === "interrupted"),
  };
}

/**
 * Who may stop a turn: whoever asked for it, or an agent computer owner or
 * admin — the group form of the chat rule ("the thread owner or whoever
 * started this reply"). A group has no owner, so its moderators stand in.
 */
export function canStopTurn(input: { requestedBy: string | null; userId: string; isAdmin: boolean }): boolean {
  return input.isAdmin || (input.requestedBy !== null && input.requestedBy === input.userId);
}

/** Why a Stop or Retry was refused (`code` in the routes' error body). */
export type TurnActionCode = "forbidden" | "busy" | "not_retryable" | "archived";

/** The toast for a refused Stop or Retry. */
export function turnActionMessage(
  action: "cancel" | "retry",
  status: number,
  code: TurnActionCode | null,
  t: (key: string) => string,
): string {
  if (action === "cancel") {
    return status === 403 || code === "forbidden"
      ? t("Only whoever asked for this reply, or an agent computer owner or admin, can stop it.")
      : t("Could not stop this reply. Please try again.");
  }
  if (code === "busy") return t("This agent is already answering here.");
  if (status === 403 || code === "forbidden") return t("You can't ask this agent here anymore.");
  return t("Could not retry this reply. Please try again.");
}
