"use client";

import { CopilotChatAssistantMessage } from "@copilotkit/react-core/v2";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronDown, CircleDashed, ShieldAlert, Square, X } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { ExpandableDispatchMessage } from "@/components/chat/expandable-dispatch-message";
import { useRuntimeAgentsFetch } from "@/components/chat/hooks";
import { RunActivity } from "@/components/chat/run-activity";
import { useStoppedToolOverride, useToolDispatch } from "@/components/chat/run-state-context";
import { isPlainObject } from "@/components/chat/stream-parsers";
import type { ChatToolDispatch } from "@/components/shell/types";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { dispatchActivity } from "@/lib/chat/dispatch-progress";
import { parseDispatchResult, type DispatchResult } from "@/lib/chat/dispatch-result";
import { cardLangForLocale, stepLabel } from "@/lib/feed/turns/card-steps";
import { useLocale, useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

/**
 * The `agent_run` family renders as a CONVERSATION, not a tool card: one agent
 * messaging a teammate and the teammate writing back. The hand-off out is a
 * single line — the teammate's avatar and "Messaged {agent}", with the brief
 * behind a disclosure — the wait shares the group card’s activity log, and
 * `result_text` comes back as a reply bubble under the dispatched agent's own
 * name — the same voice the tool's guidance asks the model to relay it in
 * ("Kai found…"), never run ids or status enums. The weight is deliberately
 * on the reply: the brief is a step, the answer is the substance.
 *
 *   - `agent_run`          → brief + working row + reply.
 *   - `agent_run_status`   → the later collect: reply bubble when the answer
 *                            landed, quiet presence row while it hasn't.
 *   - `agent_run_cancel`   → a quiet one-line note, matching how the stopped-
 *                            run marker treats interruption as a normal act.
 *
 * `agent_run_status` / `agent_run_cancel` and the background statuses
 * (queued / running / waiting_approval) were RETIRED with the background
 * dispatch lane — the runtime no longer registers the tools. Their render
 * paths stay so stored transcripts that contain those calls keep replaying as
 * the conversation they were, instead of degrading to generic tool cards.
 */
export const AGENT_DISPATCH_TOOL_NAMES = new Set([
  "agent_run",
  "agent_run_status",
  "agent_run_cancel",
]);

function humanizeAgentSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.replace(/^\w/, (char) => char.toUpperCase()))
    .join(" ");
}

/**
 * Display name for a dispatched agent's slug, off the same `/api/agents`
 * cache the chat surface already holds (the observer mostly reads cache; a
 * cold view refetches once). Falls back to a humanized slug so the card
 * never shows a raw `research-assistant`.
 */
function useDispatchedAgentName(slug: string | null): string {
  const fetchRuntimeAgents = useRuntimeAgentsFetch();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    enabled: Boolean(workspaceSlug && slug),
    staleTime: 30_000,
    queryFn: ({ signal }) => fetchRuntimeAgents(signal),
  });
  const agents = query.data?.agents;
  return React.useMemo(() => {
    if (!slug) return "";
    const row = agents?.find((agent) => agent.slug === slug);
    return row?.name?.trim() || humanizeAgentSlug(slug);
  }, [agents, slug]);
}

/**
 * The agent whose thread this transcript belongs to — the one SENDING a
 * dispatch. Provided by the conversation detail so the "Messaged {teammate}"
 * row can wear the sender's own mark (an outgoing message wears its author's
 * face, like any messaging app), while the typing bubble and the reply wear
 * the teammate's. Surfaces that don't provide it (null slug) fall back to the
 * teammate's mark on every row — the pre-context behavior.
 */
export const DispatchSenderContext = React.createContext<{
  slug: string | null;
  name: string | null;
}>({ slug: null, name: null });

/** The dispatched agent's identity mark (the same generated avatar the hub
 * and sidebar draw for it), with the app's emerald "run is alive" dot while
 * the agent is actively working. */
function DispatchAvatar({
  slug,
  name,
  active,
}: {
  slug: string | null;
  name: string;
  active?: boolean;
}) {
  return (
    <span aria-hidden="true" className="relative mt-0.5 size-6 shrink-0 select-none">
      <AgentAvatar slug={slug} name={name} px={24} />
      {active ? (
        <span className="absolute -bottom-0.5 -right-0.5 flex size-2">
          <span className="absolute inline-flex size-2 animate-ping rounded-full bg-emerald-500 opacity-60" />
          <span className="relative inline-flex size-2 rounded-full border border-background bg-emerald-500" />
        </span>
      ) : null}
    </span>
  );
}

/** One-line quiet note in the reply position (background hand-offs, waits,
 * cancellations) — same restraint as the stopped-run marker. */
function DispatchNoteRow({
  icon,
  text,
  avatarSlug,
  avatarName,
  avatarActive,
}: {
  icon?: React.ReactNode;
  text: string;
  avatarSlug?: string | null;
  avatarName?: string;
  avatarActive?: boolean;
}) {
  return (
    <div className="mt-2 flex items-start gap-2" role="status" aria-live="polite">
      {avatarName ? (
        <DispatchAvatar slug={avatarSlug ?? null} name={avatarName} active={avatarActive} />
      ) : null}
      <span className="flex min-w-0 items-center gap-1.5 pt-1 text-xs leading-snug text-muted-foreground">
        {icon}
        <span className="min-w-0 break-words">{text}</span>
      </span>
    </div>
  );
}

/** One teammate's activity and Stop; completion folds the same log below the reply. */
function DispatchActivity({
  running,
  stopped,
  outcome,
  dispatch,
}: {
  running: boolean;
  stopped: boolean;
  outcome: DispatchResult | null;
  dispatch: ChatToolDispatch | null;
}) {
  const t = useT();
  const { locale } = useLocale();
  const lang = cardLangForLocale(locale);
  const apiFetch = useWorkspaceApi();
  const [stopping, setStopping] = React.useState(false);
  const [now, setNow] = React.useState(Date.now);
  const progress = outcome?.progress ?? dispatch?.progress;
  const hasProgress = Boolean(progress);
  React.useEffect(() => {
    if (!running || !hasProgress) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, hasProgress]);
  const state = running
    ? "working"
    : stopped || outcome?.status === "cancelled"
      ? "stopped"
      : outcome?.status === "failed"
        ? "failed"
        : "done";
  const activity = progress
    ? dispatchActivity(progress, state, lang, now)
    : { steps: [], statusLine: null };
  const latestTool = dispatch?.step;
  const currentLabel = latestTool
    ? stepLabel(latestTool, lang)?.replace(/^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u, "")
    : null;
  const ahead = (dispatch?.queuePosition ?? 1) - 1;
  const workingLabel = !running
    ? null
    : stopping
      ? t("Stopping…")
      : dispatch?.phase === "queued"
        ? t("Waiting for a free slot…") + (ahead > 0 ? ` ${t("({count} ahead)", { count: ahead })}` : "")
        : currentLabel || t("Working…");
  const stop = async () => {
    if (!dispatch || stopping) return;
    setStopping(true);
    await apiFetch(`/api/chat/dispatch/${encodeURIComponent(dispatch.id)}/cancel`, { method: "POST" }).catch(() => undefined);
  };
  if (!running && !progress) return null;
  return (
    <RunActivity
      state={state}
      workingLabel={workingLabel}
      statusLine={activity.statusLine}
      steps={activity.steps}
      actions={running && dispatch ? (
        <button
          type="button"
          disabled={stopping}
          onClick={() => void stop()}
          className="inline-flex items-center gap-1 py-0.5 underline-offset-4 hover:text-foreground hover:underline focus-visible:underline disabled:opacity-60 [@media(pointer:coarse)]:min-h-11"
        >
          <Square aria-hidden className="size-2 fill-current opacity-70" />
          {stopping ? t("Stopping…") : t("Stop")}
        </button>
      ) : null}
    />
  );
}

function DispatchWorkingRow({ slug, name, dispatch }: {
  slug: string | null;
  name: string;
  dispatch: ChatToolDispatch | null;
}) {
  return (
    <div className="mt-2 flex items-start gap-2">
      <DispatchAvatar slug={slug} name={name} active={dispatch?.phase !== "queued"} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-[11px] font-medium text-muted-foreground">{name}</div>
        <DispatchActivity running stopped={false} outcome={null} dispatch={dispatch} />
      </div>
    </div>
  );
}

function DispatchFailureNote({
  slug,
  name,
  error,
}: {
  slug: string | null;
  name: string;
  error: string | null;
}) {
  const t = useT();
  return (
    <div className="mt-2 flex items-start gap-2">
      <DispatchAvatar slug={slug} name={name} />
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="flex items-center gap-1.5 text-xs font-medium text-destructive">
          <AlertCircle aria-hidden="true" className="size-3.5 shrink-0 opacity-80" />
          {t("{agent} couldn't finish", { agent: name })}
        </p>
        {error ? (
          <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The teammate's answer, with the same six-line disclosure as its brief. */
function DispatchReply({
  slug,
  name,
  text,
}: {
  slug: string | null;
  name: string;
  text: string | null;
}) {
  const t = useT();
  return (
    <div className="mt-2 flex items-start gap-2">
      <DispatchAvatar slug={slug} name={name} />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-muted-foreground">{name}</div>
        {text ? (
          <div className="mt-0.5 rounded-2xl rounded-tl-md border border-border/60 bg-background px-3 py-2 shadow-sm">
            <ExpandableDispatchMessage className="agent-os-dispatch-markdown">
              <CopilotChatAssistantMessage.MarkdownRenderer content={text} />
            </ExpandableDispatchMessage>
          </div>
        ) : (
          <p className="mt-0.5 pt-0.5 text-xs text-muted-foreground">
            {t("No text reply from {agent}.", { agent: name })}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The reply-position rendering for a settled (or still-pending) run outcome —
 * shared by `agent_run` and `agent_run_status`, which report the same shape at
 * different moments.
 */
function DispatchOutcome({
  slug,
  name,
  outcome,
}: {
  slug: string | null;
  name: string;
  outcome: DispatchResult;
}) {
  const t = useT();
  switch (outcome.status) {
    case "failed":
      return <DispatchFailureNote slug={slug} name={name} error={outcome.error} />;
    case "cancelled":
      return (
        <DispatchNoteRow
          icon={<X aria-hidden="true" className="size-3 shrink-0" />}
          text={t("The request to {agent} was cancelled.", { agent: name })}
        />
      );
    case "waiting_approval":
      return (
        <DispatchNoteRow
          avatarSlug={slug}
          avatarName={name}
          icon={
            <ShieldAlert
              aria-hidden="true"
              className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            />
          }
          text={t("{agent} is waiting for an approval before continuing.", { agent: name })}
        />
      );
    case "queued":
    case "running":
      return (
        <DispatchNoteRow
          avatarSlug={slug}
          avatarName={name}
          avatarActive
          text={t("{agent} is on it — working in the background.", { agent: name })}
        />
      );
    default:
      // succeeded — and unrecognized payloads, where the agent's own prose
      // carries the story.
      return <DispatchReply slug={slug} name={name} text={outcome.resultText} />;
  }
}

/**
 * The hand-off itself, as one line: the teammate's avatar and "Messaged
 * {name}", with the brief tucked behind a disclosure.
 *
 * The brief used to render as an always-open bubble — but a dispatch is a
 * step the reader passes over, not the substance of the turn. The substance
 * is what comes BACK, and a screenful of task spec above the reply buried
 * it. Worse, while the tool's arguments were still streaming there was
 * neither a name nor a prompt yet, so the card opened as an empty box
 * captioned "Writing a message…" — a placeholder shaped like content.
 *
 * The prompt is still one click away, and the row is the click target.
 */
function DispatchBriefRow({
  slug,
  name,
  label,
  expandable,
  open,
  onToggle,
}: {
  slug: string | null;
  name: string;
  label: string;
  expandable: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  // The outgoing message wears its AUTHOR's mark — the agent this thread
  // belongs to — like any messaging app; the teammate's mark belongs to the
  // typing bubble and the reply below. Falls back to the teammate on
  // surfaces that don't provide the sender.
  const sender = React.useContext(DispatchSenderContext);
  // The label IS the accessible name ("Messaged Kai") — an aria-label here
  // would replace it and cost a screen reader the teammate's name, which is
  // the one thing the row exists to say. `aria-expanded` carries the rest.
  const body = (
    <>
      <DispatchAvatar
        slug={sender.slug ?? slug}
        name={(sender.slug ? sender.name : null) ?? name}
      />
      <span className="pt-1 text-xs leading-snug text-muted-foreground transition-colors group-hover/brief:text-foreground">
        {label}
      </span>
      {expandable ? (
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "mt-1 size-3 shrink-0 text-muted-foreground/70 transition-transform group-hover/brief:text-foreground",
            open && "rotate-180",
          )}
        />
      ) : null}
    </>
  );
  if (!expandable) {
    return <div className="flex items-start gap-2">{body}</div>;
  }
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="group/brief flex items-start gap-2 rounded-md text-left"
    >
      {body}
    </button>
  );
}

/** The full `agent_run` exchange: the hand-off line, presence while working,
 * reply (or its quieter substitutes) back. */
function AgentRunExchange({
  parameters,
  running,
  stopped,
  outcome,
  dispatch,
}: {
  parameters: unknown;
  running: boolean;
  stopped: boolean;
  outcome: DispatchResult | null;
  dispatch: ChatToolDispatch | null;
}) {
  const t = useT();
  const params = isPlainObject(parameters) ? parameters : {};
  const slugFromArgs =
    typeof params.slug === "string" && params.slug.trim() ? params.slug.trim() : null;
  const slug = outcome?.agent ?? slugFromArgs;
  const name = useDispatchedAgentName(slug);
  const prompt = typeof params.prompt === "string" ? params.prompt.trim() : "";
  const [briefOpen, setBriefOpen] = React.useState(false);

  return (
    <>
      <DispatchBriefRow
        slug={slug}
        name={name}
        // Until the arguments name a target there is no teammate to name, so
        // the row reports what it honestly knows and offers nothing to open.
        label={slug ? t("Messaged {agent}", { agent: name }) : t("Writing a message…")}
        expandable={prompt.length > 0}
        open={briefOpen}
        onToggle={() => setBriefOpen((value) => !value)}
      />
      {briefOpen && prompt.length > 0 ? (
        // `ml-8` = the avatar (24px) plus the row's gap (8px), so the opened
        // brief hangs under its own label rather than out to the left of it.
        <div className="mt-1 ml-8 rounded-2xl rounded-tl-md border border-border/70 bg-muted/50 px-3 py-2 shadow-sm">
          <ExpandableDispatchMessage className="whitespace-pre-wrap">{prompt}</ExpandableDispatchMessage>
        </div>
      ) : null}
      {running && slug ? (
        <DispatchWorkingRow slug={slug} name={name} dispatch={dispatch} />
      ) : null}
      {stopped ? (
        <DispatchNoteRow
          icon={<Square aria-hidden="true" className="size-2 shrink-0 fill-current opacity-70" />}
          text={t("Run stopped.")}
        />
      ) : null}
      {!running && !stopped && outcome ? (
        <DispatchOutcome slug={slug} name={name} outcome={outcome} />
      ) : null}
      {!running && (outcome?.progress || dispatch?.progress) && (
        <div className="mt-1 ml-8">
          <DispatchActivity running={false} stopped={stopped} outcome={outcome} dispatch={dispatch} />
        </div>
      )}
    </>
  );
}

/** `agent_run_status`: the later collect on a background hand-off. The args
 * only carry the run id (plumbing — never shown); everything readable comes
 * from the result, so the pending state stays agent-agnostic. */
function AgentRunStatusCheck({
  running,
  stopped,
  outcome,
}: {
  running: boolean;
  stopped: boolean;
  outcome: DispatchResult | null;
}) {
  const t = useT();
  const name = useDispatchedAgentName(outcome?.agent ?? null);
  if (running) {
    return (
      <DispatchNoteRow
        icon={
          <CircleDashed
            aria-hidden="true"
            className="size-3 shrink-0 animate-spin text-emerald-600 opacity-80 motion-reduce:animate-none dark:text-emerald-400"
          />
        }
        text={t("Checking for the reply…")}
      />
    );
  }
  if (stopped) {
    return (
      <DispatchNoteRow
        icon={<Square aria-hidden="true" className="size-2 shrink-0 fill-current opacity-70" />}
        text={t("Run stopped.")}
      />
    );
  }
  if (!outcome) return null;
  if (outcome.status === "queued" || outcome.status === "running") {
    return (
      <DispatchNoteRow
        avatarSlug={outcome.agent}
        avatarName={name}
        avatarActive
        text={t("{agent} is still working…", { agent: name })}
      />
    );
  }
  return <DispatchOutcome slug={outcome.agent} name={name} outcome={outcome} />;
}

/** `agent_run_cancel`: interruption is a normal act — a quiet one-liner. */
function AgentRunCancelNote({
  running,
  outcome,
}: {
  running: boolean;
  outcome: DispatchResult | null;
}) {
  const t = useT();
  const name = useDispatchedAgentName(outcome?.agent ?? null);
  if (running) {
    return (
      <DispatchNoteRow
        icon={
          <CircleDashed
            aria-hidden="true"
            className="size-3 shrink-0 animate-spin opacity-80 motion-reduce:animate-none"
          />
        }
        text={t("Cancelling…")}
      />
    );
  }
  if (outcome?.status === "failed") {
    return <DispatchFailureNote slug={outcome.agent} name={name} error={outcome.error} />;
  }
  return (
    <DispatchNoteRow
      icon={<X aria-hidden="true" className="size-3 shrink-0" />}
      text={t("Cancelled the request to {agent}.", { agent: name })}
    />
  );
}

export function CopilotAgentDispatchCard({
  name,
  parameters,
  status,
  result,
  toolCallId,
}: {
  name: string;
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
  result?: string;
  /** Keys the live progress the runtime streams while the dispatch runs. */
  toolCallId?: string;
}) {
  const stopped = useStoppedToolOverride(status);
  const dispatch = useToolDispatch(toolCallId);
  const running = status !== "complete" && !stopped;
  const outcome = React.useMemo(() => parseDispatchResult(result), [result]);
  const statusAttr = stopped
    ? "stopped"
    : running
      ? "running"
      : outcome?.status === "failed"
        ? "failed"
        : "complete";

  return (
    <div
      data-tool-card="true"
      data-tool-name={name}
      data-tool-status={statusAttr}
      className="agent-os-agent-dispatch my-2 max-w-xl"
    >
      {name === "agent_run" ? (
        <AgentRunExchange
          parameters={parameters}
          running={running}
          stopped={stopped}
          outcome={outcome}
          dispatch={dispatch}
        />
      ) : name === "agent_run_status" ? (
        <AgentRunStatusCheck running={running} stopped={stopped} outcome={outcome} />
      ) : (
        <AgentRunCancelNote running={running} outcome={outcome} />
      )}
    </div>
  );
}
