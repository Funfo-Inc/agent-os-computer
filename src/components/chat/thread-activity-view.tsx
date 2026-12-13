"use client";

import type { CopilotChatMessageViewProps } from "@copilotkit/react-core/v2";
import { ChevronRight } from "lucide-react";
import * as React from "react";

import { CodingActivityCard } from "./coding-activity-card";
import { CopilotRunStateContext } from "./run-state-context";
import { AgentOsWorkingCursor } from "@/components/chat/agent-os-working-cursor";
import { assistantMessageShowsWorkingCursor, queuedRunStatusText } from "@/components/chat/message-transforms";
import { announceAgentBrowsing } from "@/components/chat/browser/agent-browsing";
import { browsingTurnId, groupThreadActivity, placeCodingCards, takeoverRequestId, type ThreadActivityTurn } from "@/components/chat/thread-activity";
import { THREAD_ROW_ATTRIBUTE } from "@/components/chat/thread-scroll";
import { THREAD_ACTIVITY_REVEAL_EVENT } from "@/components/chat/thread-search-dom";
import { cardLangForLocale, formatCardDuration } from "@/lib/feed/turns/card-steps";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type MessageLayoutProps = Parameters<NonNullable<CopilotChatMessageViewProps["children"]>>[0];
type MessageElement = React.ReactElement<{ message?: { id: string; role: string } }>;

function ActivityTurn({ turn, elements }: { turn: ThreadActivityTurn; elements: MessageElement[] }) {
  const t = useT();
  const { sessionId } = React.useContext(CopilotRunStateContext);
  const { locale } = useLocale();
  const [expanded, setExpanded] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const contentId = React.useId();
  const hasActivity = turn.activityIds.size > 0;
  const collapsed = hasActivity && !turn.isRunning && !expanded;

  React.useEffect(() => {
    if (turn.isRunning) setExpanded(false);
  }, [turn.isRunning]);

  // Find-in-thread searches message data, including folded progress. Keep the
  // message DOM mounted, then open the disclosure before search measures it.
  React.useEffect(() => {
    const node = root.current;
    const reveal = () => setExpanded(true);
    node?.addEventListener(THREAD_ACTIVITY_REVEAL_EVENT, reveal);
    return () => node?.removeEventListener(THREAD_ACTIVITY_REVEAL_EVENT, reveal);
  }, []);

  React.useLayoutEffect(() => {
    if (collapsed && document.activeElement?.closest("[hidden]") && root.current?.contains(document.activeElement)) {
      trigger.current?.focus({ preventScroll: true });
    }
  }, [collapsed]);

  // A coding run that ended within the turn has its card right after the step
  // that started it, outside the fold: Activity, the run, the answer. A run
  // still going on in the background, or one whose step is not on screen, has
  // its card at the end of the turn, under the agent's message.
  const others = elements.filter((element) => element.props.message?.role !== "user");
  const cards = placeCodingCards(others.map((element) => element.props.message?.id), turn);
  const card = (activity: ThreadActivityTurn["claudeActivities"][number]) =>
    sessionId ? <CodingActivityCard key={sessionId + activity.id} sessionId={sessionId} {...activity} /> : null;

  return (
    <div ref={root} className="agent-os-thread-turn flex min-w-0 flex-col gap-1.5">
      {!(sessionId && turn.completionInActivity) && elements.filter((element) => element.props.message?.role === "user")}
      {hasActivity && !turn.isRunning && (
        <button
          ref={trigger}
          type="button"
          aria-expanded={!collapsed}
          aria-controls={contentId}
          onClick={() => setExpanded((value) => !value)}
          className="agent-os-activity-trigger my-1 flex w-fit max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", !collapsed && "rotate-90")} />
          <span>{t("Activity")}</span>
          <span aria-hidden className="opacity-50">·</span>
          <span>{turn.toolCount === 1 ? t("1 tool call") : t("{count} tool calls", { count: turn.toolCount })}</span>
          {turn.durationMs !== null && (
            <>
              <span aria-hidden className="opacity-50">·</span>
              <span className="tabular-nums">{formatCardDuration(turn.durationMs, cardLangForLocale(locale))}</span>
            </>
          )}
        </button>
      )}
      <div id={contentId} className="contents">
        {others.map((element, index) => (
          <React.Fragment key={element.key}>
            <div
              hidden={collapsed && turn.activityIds.has(element.props.message?.id ?? "")}
              className="min-w-0 empty:hidden"
              // The scroll owner keeps the reader's place by these rows.
              {...{ [THREAD_ROW_ATTRIBUTE]: "" }}
            >
              {element}
            </div>
            {cards.afterRow.get(index)?.map(card)}
          </React.Fragment>
        ))}
      </div>
      {cards.atEnd.map(card)}
    </div>
  );
}

export function ThreadActivityMessages({ messageElements, messages, isRunning, interruptElement }: MessageLayoutProps) {
  const turns = React.useMemo(() => groupThreadActivity(messages, isRunning), [messages, isRunning]);
  // The agent started using its browser in this reply: the Files card shows it.
  const browsing = React.useMemo(() => browsingTurnId(messages, isRunning), [messages, isRunning]);
  React.useEffect(() => {
    if (browsing) announceAgentBrowsing(browsing);
  }, [browsing]);
  // It asked for the person's hands there: the Browser tab comes to the front again, once per ask.
  const takeover = React.useMemo(() => takeoverRequestId(messages, isRunning), [messages, isRunning]);
  React.useEffect(() => {
    if (takeover) announceAgentBrowsing(`takeover:${takeover}`);
  }, [takeover]);
  const turnByMessage = new Map(turns.flatMap((turn) => [...turn.messageIds].map((id) => [id, turn.id])));
  const elementsByTurn = new Map<string, MessageElement[]>();
  const ungrouped: React.ReactElement[] = [];
  const tail = messages[messages.length - 1];
  for (const element of messageElements as MessageElement[]) {
    const id = turnByMessage.get(element.props.message?.id ?? String(element.key));
    if (!id) {
      ungrouped.push(element);
      continue;
    }
    const elements = elementsByTurn.get(id) ?? [];
    elements.push(element);
    elementsByTurn.set(id, elements);
  }

  return (
    <div data-testid="copilot-message-list" className="agent-os-copilot-message-list flex flex-col">
      {turns.map((turn) => <ActivityTurn key={turn.id} turn={turn} elements={elementsByTurn.get(turn.id) ?? []} />)}
      {ungrouped}
      {interruptElement}
      {/* Some rich tools render nothing until their arguments are complete.
          Keep a working cue during that gap, including partial ask_user args. */}
      {isRunning && tail?.role !== "reasoning" &&
        !(tail && assistantMessageShowsWorkingCursor(tail, messages, isRunning)) && (
          <AgentOsWorkingCursor queueReason={tail?.role === "assistant" ? queuedRunStatusText(tail.content) : undefined} />
        )}
    </div>
  );
}
