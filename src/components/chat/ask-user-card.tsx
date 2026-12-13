"use client";

import { Check, ChevronRight, CircleCheck, MessageCircleQuestion } from "lucide-react";
import * as React from "react";

import {
  composeAnswerMessage,
  type AgentQuestionAnswer,
} from "@/lib/agent-questions/validation";
import {
  questionFromToolArgs,
  questionIdFromToolOutput,
} from "@/components/chat/ask-user-questions";
import { AgentOsMarkdown } from "@/components/chat/agent-os-copilot-assistant-message";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Lets `ChatConversationDetail` learn that a question has stopped being
 * pending: each card reports its server verdict once it has one, and the
 * detail restores the composer for questions it has been told are settled.
 * `null` outside a conversation.
 *
 * Reporting is one-directional on purpose — a card never says "this question
 * is open again", and never retracts its verdict on unmount. The transcript is
 * virtualized above ~50 messages, so a card unmounts when it scrolls out of
 * view, not when its question closes. Treating that unmount as "no longer
 * pending" made the composer's visibility a function of scroll position — and
 * since the composer is ~55px taller than the notice that replaces it, every
 * flip resized the scroll viewport, which moved the virtual window, which
 * flipped it back. The thread visibly juddered. Whether a question is still
 * the live tail is derived from the message list instead (see
 * `tailQuestionId`).
 */
export const AskUserSettledContext = React.createContext<
  ((questionId: string) => void) | null
>(null);

/**
 * The transcript-derived id of the question the thread is currently waiting on
 * (`openTailQuestionId`), provided by `ChatConversationDetail`. `null` means
 * the transcript says no question is open; `undefined` (the default) means no
 * transcript context is available and a card must rely on its status fetch
 * alone.
 *
 * This exists for first-paint honesty: the transcript is virtualized, so an
 * old card REMOUNTS every time it scrolls back into view. Starting each mount
 * optimistic-pending rendered the tall interactive card for a beat until the
 * status fetch collapsed it to the one-line row — a large height change right
 * where the user was looking, which yanked the scroll position. A card that
 * is not the open tail renders collapsed immediately; the fetch then only
 * fills in the recorded answer's summary inside the fixed-height row.
 */
export const AskUserTailQuestionContext = React.createContext<string | null | undefined>(
  undefined,
);

type ServerQuestionState = {
  status: string;
  answer: { selected?: string[]; freeText?: string } | null;
};

/**
 * Interactive options card for the `ask_user` tool: renders the question and
 * its options from the call args, records the pick via
 * POST /api/agent-questions/:id/answer, then sends a readable answer turn
 * through `ChatComposerContext`. Server state (agent_questions.status) is the
 * source of truth so answered/superseded cards stay collapsed across reloads.
 */
export function CopilotAskUserCard({
  parameters,
  result,
}: {
  parameters: unknown;
  result?: string;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const sendUserMessage = React.useContext(ChatComposerContext);
  const reportSettled = React.useContext(AskUserSettledContext);
  const tailQuestionId = React.useContext(AskUserTailQuestionContext);

  const question = React.useMemo(() => questionFromToolArgs(parameters), [parameters]);
  const questionId = React.useMemo(() => questionIdFromToolOutput(result), [result]);

  // Settled per the transcript: the shell says some OTHER question (or none)
  // is the thread's open tail, meaning a user turn already followed this one.
  // Collapse on first paint instead of flashing the interactive card until
  // the status fetch lands.
  const settledInTranscript =
    tailQuestionId !== undefined && questionId !== null && tailQuestionId !== questionId;

  const [serverState, setServerState] = React.useState<ServerQuestionState | null>(null);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [freeText, setFreeText] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [typeToContinue, setTypeToContinue] = React.useState(false);

  // Live status: an answered/superseded question renders collapsed no matter
  // where it's viewed from (reload, inbox deep link, second tab).
  React.useEffect(() => {
    if (!questionId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await apiFetch(`/api/agent-questions/${encodeURIComponent(questionId)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as { question?: ServerQuestionState };
        if (!cancelled && body.question) setServerState(body.question);
      } catch {
        // Leave the optimistic pending state; the next refetch corrects it.
      }
    };
    void load();
    const onInboxChanged = () => void load();
    window.addEventListener("agent-os:inbox-changed", onInboxChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("agent-os:inbox-changed", onInboxChanged);
    };
  }, [apiFetch, questionId]);

  // Tell the conversation shell once this question is no longer open, so it
  // can restore the composer (see `AskUserSettledContext`). Nothing is
  // reported while it is still pending — that is the shell's default for a
  // question at the tail of the thread — and nothing is retracted on unmount,
  // which here means "scrolled out of the virtualized transcript".
  const settledForShell = question !== null && (serverState?.status ?? "pending") !== "pending";
  React.useEffect(() => {
    if (!questionId || !reportSettled || !settledForShell) return;
    reportSettled(questionId);
  }, [questionId, settledForShell, reportSettled]);

  if (!question) {
    // Args still streaming in (or malformed enough that the shared parser
    // rejects them — the agent's own text carries the question in that case).
    return null;
  }

  const toggleOption = (label: string) => {
    setError(null);
    setSelected((prev) => {
      if (question.multiSelect) {
        return prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label];
      }
      return prev.includes(label) ? [] : [label];
    });
  };

  const submit = async (overrideSelected?: string[]) => {
    if (!questionId || submitting) return;
    const effectiveSelected = overrideSelected ?? selected;
    const trimmedFreeText = freeText.trim();
    const answer: AgentQuestionAnswer = {
      selected: effectiveSelected,
      ...(trimmedFreeText && question.allowFreeText ? { freeText: trimmedFreeText } : {}),
    };
    if (answer.selected.length === 0 && !answer.freeText) {
      setError(t("Pick an option or write an answer first."));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/agent-questions/${encodeURIComponent(questionId)}/answer`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(answer),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        question?: ServerQuestionState;
        error?: string;
      };
      if (res.status === 409) {
        // Someone else (or another tab) got there first — show what was recorded.
        if (body.question) setServerState(body.question);
        else setServerState({ status: "answered", answer: null });
        return;
      }
      if (!res.ok) {
        setError(body.error ?? t("Couldn't record the answer. Try again."));
        return;
      }
      if (body.question) setServerState(body.question);
      window.dispatchEvent(new Event("agent-os:inbox-changed"));
      const message = composeAnswerMessage(question, answer);
      if (sendUserMessage) {
        await sendUserMessage(message, { answeredQuestionId: questionId });
      } else {
        setTypeToContinue(true);
      }
    } catch {
      setError(t("Couldn't record the answer. Try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const status = serverState?.status ?? "pending";

  if (status !== "pending" || settledInTranscript) {
    const summaryParts: string[] = [];
    const recorded = serverState?.answer;
    if (recorded?.selected && recorded.selected.length > 0) {
      summaryParts.push(recorded.selected.join(", "));
    }
    if (recorded?.freeText) summaryParts.push(recorded.freeText);
    const isAnswered = status === "answered";
    return (
      <div
        data-tool-card="true"
        data-tool-name="ask_user"
        data-tool-status={status !== "pending" ? status : "settled"}
        className="agent-os-tool-row"
      >
        <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
          {isAnswered ? (
            <CircleCheck className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
          ) : (
            <MessageCircleQuestion className="size-3 shrink-0 text-muted-foreground" />
          )}
          <span className="agent-os-tool-row-name shrink-0 font-medium text-foreground/80">
            {question.header ?? t("Question")}
          </span>
          <span className="min-w-0 truncate text-[10.5px] text-muted-foreground">
            {isAnswered && summaryParts.length > 0
              ? summaryParts.join(" — ")
              : isAnswered
                ? t("Replied")
                : t("Answered in chat")}
          </span>
          {typeToContinue ? (
            <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
              {t("Recorded — send a message to continue.")}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  // A single-option, single-select question is a confirmation: render the one
  // option as a primary button that submits on click (a one-click "Done"
  // acknowledgement, e.g. after a QR) instead of a radio-then-send step.
  const isConfirm = question.options.length === 1 && !question.multiSelect;

  // Pending: the interactive card. Sky accent — amber is the approval flow's;
  // a question is an invitation, not a warning.
  return (
    <div
      data-tool-card="true"
      data-tool-name="ask_user"
      data-tool-status="pending"
      className="my-2 overflow-hidden rounded-xl border border-sky-500/30 bg-sky-50/40 shadow-sm dark:bg-sky-500/5"
    >
      <div className="flex items-center gap-2 border-b border-sky-500/20 bg-sky-500/10 px-3 py-1.5">
        <MessageCircleQuestion className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
        <span className="text-xs font-medium text-sky-900 dark:text-sky-200">
          {question.header ?? t("The agent has a question")}
        </span>
      </div>
      <div className="space-y-2.5 px-3 py-2.5">
        {/* The agent writes the question in Markdown, as it writes its replies. */}
        <AgentOsMarkdown content={question.question} />
        <div className="flex flex-col gap-1.5" role="group">
          {isConfirm ? (
            <Button
              type="button"
              disabled={!questionId || submitting}
              onClick={() => void submit([question.options[0].label])}
              className="h-9 w-full gap-1.5 text-sm"
            >
              <Check className="size-4" /> {question.options[0].label}
            </Button>
          ) : (
            question.options.map((option) => {
              const isSelected = selected.includes(option.label);
              return (
                <button
                  key={option.label}
                  type="button"
                  role={question.multiSelect ? "checkbox" : "radio"}
                  aria-checked={isSelected}
                  disabled={submitting}
                  onClick={() => toggleOption(option.label)}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm transition-colors",
                    isSelected
                      ? "border-sky-500/60 bg-sky-500/10"
                      : "border-border/70 bg-background/60 hover:border-sky-500/40 hover:bg-sky-500/[0.06]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex size-4 shrink-0 items-center justify-center border",
                      question.multiSelect ? "rounded-sm" : "rounded-full",
                      isSelected
                        ? "border-sky-600 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-400 dark:text-sky-950"
                        : "border-muted-foreground/40",
                    )}
                  >
                    {isSelected ? <Check className="size-3" /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium leading-5">{option.label}</span>
                    {option.description ? (
                      <span className="block text-xs leading-5 text-muted-foreground">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })
          )}
        </div>
        {question.allowFreeText ? (
          <input
            type="text"
            value={freeText}
            disabled={submitting}
            onChange={(event) => {
              setError(null);
              setFreeText(event.target.value);
            }}
            placeholder={
              isConfirm ? t("Or reply in your own words…") : t("Other — write your own answer…")
            }
            className="w-full rounded-lg border border-border/70 bg-background/60 px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground/70 focus-visible:border-sky-500/60 focus-visible:ring-[3px] focus-visible:ring-sky-500/20"
          />
        ) : null}
        {error ? <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p> : null}
      </div>
      {/* A pure confirm (single option, no free text) submits from the option
          button itself, so the footer's separate "Send answer" is redundant.
          Keep the footer whenever there's a free-text path or a real list. */}
      {isConfirm && !question.allowFreeText ? null : (
      <div className="flex items-center gap-2 border-t border-sky-500/15 bg-background/40 px-3 py-1.5">
        <Button
          size="sm"
          className="h-7 gap-1.5 text-xs"
          disabled={!questionId || submitting}
          onClick={() => void submit()}
        >
          <Check className="size-3.5" /> {t("Send answer")}
        </Button>
        {!questionId ? (
          <span className="text-[11px] text-muted-foreground">
            {t("Preparing the question…")}
          </span>
        ) : null}
      </div>
      )}
    </div>
  );
}
