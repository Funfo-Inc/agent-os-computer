"use client";

import { AlertTriangle, ExternalLink, RotateCcw } from "lucide-react";
import * as React from "react";

import type { MentionDirectory } from "@/components/shell/types";
import type { ReplyCard } from "@/lib/feed/turns/card";
import {
  replyCardActions,
  replyCardDisplay,
  replyCardWorkingCount,
  replyCardWorkingDetail,
  replyCardWorkingLabel,
} from "@/lib/feed/turns/card-display";
import { cardLangForLocale } from "@/lib/feed/turns/card-steps";
import { useLocale } from "@/lib/i18n";
import { RunActivity } from "@/components/chat/run-activity";

import { MentionChipSpan } from "./mention-chip";
import { ReplyConnectRequests, type ConnectContinuation } from "./reply-connect-requests";

/**
 * An agent's reply as one live card (docs/plans/robust-group-chat.md, "Live
 * card on the web"): the person it answers, the reply text as it streams in,
 * one inline activity while working, an expandable step log, and the turn's
 * links once it is done. A finished reply reads like an ordinary message;
 * its duration and step count are the disclosure for the folded activity.
 *
 * Surface-agnostic like the rest of the discussion renderer: the host passes
 * the rendered reply text, and Stop / Retry through `ReplyCardActionsProvider`
 * (a surface without it gets a read-only card).
 */

export type ReplyCardActions = {
  /** Whether the caller may stop this turn (the server decides again). */
  canStop: (input: { card: ReplyCard; turnId: string }) => boolean;
  /** Whether Retry is offered at all here (an archived group says no). */
  canRetry: boolean;
  stop: (turnId: string) => Promise<unknown>;
  retry: (turnId: string) => Promise<unknown>;
  /**
   * Tell the agent a connect card under its reply was completed, by posting
   * the confirmation into this conversation. A surface without it still
   * draws the card, and the card then says to mention the agent.
   */
  continueAfterConnect?: (continuation: ConnectContinuation) => Promise<unknown>;
};

const ReplyCardActionsContext = React.createContext<ReplyCardActions | null>(null);

export function ReplyCardActionsProvider({
  value,
  children,
}: {
  value: ReplyCardActions | null;
  children: React.ReactNode;
}): React.ReactElement {
  return <ReplyCardActionsContext.Provider value={value}>{children}</ReplyCardActionsContext.Provider>;
}

export function LiveReplyCard({
  card,
  status,
  turnId,
  agentId,
  agent = null,
  parentId = null,
  directory,
  callerUserId,
  children,
}: {
  card: ReplyCard;
  /** The message's own status (`streaming` | `complete` | `failed`). */
  status: string | null | undefined;
  turnId: string | null | undefined;
  /** The agent that wrote the reply: whose connections its connect cards are for. */
  agentId?: string | null;
  /** That agent as the message names it, when it does; the directory is the fallback. */
  agent?: { slug: string; name: string } | null;
  /** The thread the reply is in, where a completed connect card continues. */
  parentId?: string | null;
  directory: MentionDirectory;
  callerUserId: string | null;
  /** The reply text, already rendered; null while only steps exist. */
  children: React.ReactNode;
}): React.ReactElement {
  const { locale, t } = useLocale();
  const actions = React.useContext(ReplyCardActionsContext);
  const display = replyCardDisplay(card, status);
  const allowed = replyCardActions(display, {
    turnId,
    canStop: Boolean(actions && turnId && actions.canStop({ card, turnId })),
    canRetry: Boolean(actions?.canRetry),
  });
  const [busy, setBusy] = React.useState<"stop" | "retry" | null>(null);

  const author = agent ?? (agentId ? directory.agents.find((entry) => entry.agentId === agentId) : undefined);
  const asker = card.mention ? directory.people.find((person) => person.userId === card.mention) : undefined;
  const askerName = asker?.name ?? asker?.email ?? null;
  // A card left "working" by a turn that ended elsewhere would otherwise
  // keep saying "Working on it…".
  const statusLine = display === "ended" || display === "interrupted" || display === "working" ? null : card.status;
  const workingLabel = display === "working" ? replyCardWorkingLabel(card) ?? t("Working…") : null;
  // While it works, the line is the step it is on, then how far a teammate it
  // handed work to has got, or else how many steps it has started.
  const workingCount =
    display === "working"
      ? (replyCardWorkingDetail(card) ?? replyCardWorkingCount(card, workingLabel, cardLangForLocale(locale)))
      : null;
  const notice =
    display === "interrupted"
      ? t("Interrupted: the agent computer lost this reply.")
      : display === "failed" && !card.error
        ? t("This reply didn't finish.")
        : display === "stopped" && !card.status
          ? t("Stopped")
          : null;

  // The platform's own note for a turn that never posted (agent computer
  // unreachable, lost, access changed): its text already says what happened,
  // so the raw error is only a detail under it.
  const platformNote = display === "failed" && !card.mention && card.steps.length === 0 && !card.status;

  const run = (kind: "stop" | "retry") => {
    if (!actions || !turnId || busy) return;
    setBusy(kind);
    void (kind === "stop" ? actions.stop(turnId) : actions.retry(turnId)).finally(() => setBusy(null));
  };

  const activityActions = allowed.stop || allowed.retry ? (
    <>
      {allowed.stop && (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run("stop")}
          className="py-0.5 underline-offset-4 hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline disabled:opacity-60 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
        >
          {busy === "stop" ? t("Stopping…") : t("Stop")}
        </button>
      )}
      {allowed.retry && (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run("retry")}
          className="inline-flex items-center gap-1 py-0.5 underline-offset-4 hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline disabled:opacity-60 [@media(pointer:coarse)]:min-h-11"
        >
          <RotateCcw aria-hidden className="size-3" />
          {busy === "retry" ? t("Retrying…") : t("Retry")}
        </button>
      )}
    </>
  ) : null;

  return (
    <div
      data-live-reply-card={display}
      aria-busy={display === "working" || undefined}
      className="space-y-1.5"
    >
      {askerName && (
        <div className="text-sm leading-6">
          <MentionChipSpan isMe={card.mention === callerUserId}>@{askerName}</MentionChipSpan>
        </div>
      )}
      {children}
      {card.error && platformNote && (
        <p className="break-words text-[11px] leading-4 text-muted-foreground">{card.error}</p>
      )}
      {card.error && !platformNote && (
        <p className="flex items-start gap-1.5 text-xs leading-5 text-destructive">
          <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 whitespace-pre-wrap break-words">{card.error}</span>
        </p>
      )}
      {notice && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {(display === "failed" || display === "interrupted") && (
            <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-destructive/80" />
          )}
          {notice}
        </p>
      )}
      {/* A lost run's card asks nothing: the run that replaces it asks again. */}
      {card.requests.length > 0 && display !== "interrupted" && (
        <ReplyConnectRequests
          requests={card.requests}
          agentSlug={author?.slug ?? null}
          agentName={author?.name ?? null}
          turnId={turnId}
          parentId={parentId}
          onConnected={actions?.continueAfterConnect ?? null}
        />
      )}
      {card.buttons.length > 0 && (display === "done" || display === "ended") && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
          {card.buttons.map((button, index) => (
            <a
              key={`${button.url}:${index}`}
              href={button.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-w-0 max-w-full items-start gap-1 py-0.5 text-sm text-primary underline-offset-4 hover:underline focus-visible:underline"
            >
              <span className="min-w-0 break-words">{button.label}</span>
              <ExternalLink aria-hidden className="mt-1 size-3 shrink-0 opacity-70" />
            </a>
          ))}
        </div>
      )}
      {/* Steps with their details when the agent computer sends them; older cards carry labels only. */}
      <RunActivity
        state={display}
        workingLabel={workingLabel}
        statusLine={workingCount ?? statusLine}
        steps={card.activity?.length ? card.activity : card.steps}
        actions={activityActions}
      />
    </div>
  );
}
