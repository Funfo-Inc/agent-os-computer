"use client";

// A coding CLI run (Claude Code, Codex) as it works, under the reply that
// started it. Shown the way T3 Code shows an agent's work: the header counts
// the time ("Working for 2m 31s"), what the CLI writes reads as markdown, the steps
// between are one line each and sum up as one line when there are several, and
// when the run is done the whole thing folds under "Worked for 7m 30s".
// What a row may say is decided on the agent computer (coding-activity.ts);
// how rows are grouped and worded is coding-activity-view.ts.

import {
  Bot,
  ChevronRight,
  CircleAlert,
  Eye,
  Globe,
  ListTodo,
  Search,
  SquarePen,
  Terminal,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import type { ClaudeRunCompletion, CodingCli } from "@/lib/chat/claude-activity-completion";
import { splitLastMessage } from "@/lib/chat/process-follow-up-prompt";
import {
  activityViewOf,
  countsForSummary,
  hasStepDetail,
  liveStep,
  rowsOf,
  stepLabel,
  summaryOf,
  type ActivityView,
  type CodingStep,
  type CodingStepKind,
  type Translate,
} from "@/lib/chat/coding-activity-view";
import { cardLangForLocale, formatCardDuration } from "@/lib/feed/turns/card-steps";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { CodingActivityMarkdown } from "./coding-activity-markdown";

const CLI: Record<CodingCli, { name: string; logo: string }> = {
  claude: { name: "Claude Code", logo: "/logo/claude.svg" },
  codex: { name: "Codex", logo: "/logo/chatgpt.webp" },
};

const ICONS: Record<CodingStepKind, LucideIcon> = {
  text: Terminal,
  command: Terminal,
  read: Eye,
  edit: SquarePen,
  search: Search,
  web: Globe,
  tool: Wrench,
  agent: Bot,
  todo: ListTodo,
  error: CircleAlert,
};

/** The time now, ticking each second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function StepLine({ step, live, t }: { step: CodingStep; live?: boolean; t: Translate }) {
  const [open, setOpen] = React.useState(false);
  const Icon = ICONS[step.kind];
  const failed = step.state === "failed";
  const label = stepLabel(step, t);
  if (step.kind === "error") {
    return (
      <div className="flex min-h-6 items-start gap-1.5 text-sm text-destructive">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 whitespace-pre-wrap break-words">{label}</span>
      </div>
    );
  }
  const expandable = hasStepDetail(step);
  const line = (
    <>
      <Icon aria-hidden className={cn("size-4 shrink-0 opacity-70", failed && "text-destructive opacity-60")} />
      <span className={cn("min-w-0 truncate", live && step.state !== "done" && "agent-os-reasoning__label--active")}>{label}</span>
      {failed && <X aria-label={t("Failed")} className="size-3 shrink-0 text-destructive/80" />}
      {expandable && <ChevronRight aria-hidden className={cn("size-3 shrink-0 opacity-60 transition-transform motion-reduce:transition-none", open && "rotate-90")} />}
    </>
  );
  if (!expandable) return <div className="flex min-h-6 min-w-0 items-center gap-1.5 text-sm text-muted-foreground">{line}</div>;
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-6 max-w-full items-center gap-1.5 rounded text-start text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {line}
      </button>
      {open && (
        <div className="ms-[22px] mt-0.5">
          <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md bg-muted/50 px-2 py-1.5 font-mono text-xs leading-relaxed text-foreground/90">{step.value}</pre>
          {Boolean(step.exitCode) && <p className="mt-1 font-mono text-xs text-destructive">{t("exit {code}", { code: step.exitCode! })}</p>}
        </div>
      )}
    </div>
  );
}

/** Several steps in a row: one line that says what they were, opening into the list. */
function StepGroup({ steps, live, t }: { steps: CodingStep[]; live: boolean; t: Translate }) {
  const [open, setOpen] = React.useState(false);
  const current = live ? liveStep(steps) : undefined;
  const summed = current ? steps.filter((step) => step !== current) : steps;
  if (steps.length === 1) return <StepLine step={steps[0]!} live={live} t={t} />;
  return (
    <div className="min-w-0">
      {summed.length === 1 ? (
        <StepLine step={summed[0]!} t={t} />
      ) : (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-6 max-w-full items-center gap-1.5 rounded text-start text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronRight aria-hidden className={cn("size-4 shrink-0 p-0.5 opacity-70 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
          <span className="min-w-0 truncate">{summaryOf(countsForSummary(summed), t)}</span>
        </button>
      )}
      {open && summed.length > 1 && (
        <ol className="ms-[7px] space-y-0.5 border-s border-border/70 py-0.5 ps-[14px]">
          {summed.map((step) => <li key={step.id}><StepLine step={step} t={t} /></li>)}
        </ol>
      )}
      {current && <StepLine step={current} live t={t} />}
    </div>
  );
}

export function CodingActivityCard({ sessionId, id, cli, completion }: {
  sessionId: string;
  id: string;
  /** Which CLI the tool said it is watching: known before the first snapshot arrives. */
  cli?: CodingCli;
  completion?: ClaudeRunCompletion;
}) {
  const { locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const [view, setView] = React.useState<ActivityView | null>(null);
  const [connection, setConnection] = React.useState<"live" | "retrying" | "expired" | "denied">("live");
  /** Null until the person folds or unfolds it themselves. */
  const [chosen, setChosen] = React.useState<boolean | null>(null);

  const hasCompletion = Boolean(completion);
  // The run-finished note carries the CLI's last message whole (agent computer 0.347.0):
  // once the live steps are gone it is what the card shows, as the answer it is.
  const receipt = React.useMemo(() => (completion ? splitLastMessage(completion.details) : null), [completion]);
  React.useEffect(() => {
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    let delay = 1000;
    async function connect() {
      const url = `/api/chat/sessions/${encodeURIComponent(sessionId)}/claude-activity/${encodeURIComponent(id)}`;
      try {
        const res = await apiFetch(url, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if ([401, 403, 404, 410].includes(res.status)) {
          setView(null);
          setConnection(res.status === 401 || res.status === 403 ? "denied" : "expired");
          return;
        }
        if (!res.ok || !res.body) throw new Error("Activity stream unavailable");
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        try {
          while (!controller.signal.aborted) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += chunk.value;
            const lines = buffer.split("\n");
            buffer = lines.pop()!;
            for (const line of lines) {
              if (!line.trim()) continue;
              const next = activityViewOf(JSON.parse(line));
              if (!next) continue;
              setView(next);
              setConnection("live");
              delay = 1000;
              if (hasCompletion || next.status !== "running") return;
            }
          }
        } finally { await reader.cancel(); }
      } catch {
        if (controller.signal.aborted) return;
        if (hasCompletion) return;
        setConnection("retrying");
        delay = Math.min(delay * 2, 30_000);
      }
      if (!controller.signal.aborted) retry = setTimeout(connect, delay);
    }
    void connect();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [apiFetch, sessionId, id, hasCompletion]);

  const state = completion?.status ?? view?.status ?? "running";
  const running = state === "running";
  const now = useNow(running);
  const contentId = React.useId();
  if (!completion && (connection === "denied" || connection === "expired")) return null;

  const runCli = completion?.cli ?? view?.cli ?? cli ?? "claude";
  const tool = CLI[runCli];
  const lang = cardLangForLocale(locale);
  const entries = view?.entries ?? [];
  const rows = rowsOf(entries, running);
  const lastRow = rows.at(-1);
  const current = running && lastRow?.type === "steps" ? liveStep(lastRow.steps) : undefined;

  const ranMs = completion?.durationMs ?? (view?.startedAt && view.endedAt ? Math.max(0, view.endedAt - view.startedAt) : null);
  const duration = ranMs != null ? formatCardDuration(ranMs, lang) : null;
  let status: string;
  switch (state) {
    case "finished": status = duration ? t("Worked for {duration}", { duration }) : t("Completed"); break;
    case "failed": status = duration ? t("Failed after {duration}", { duration }) : t("Failed"); break;
    case "stopped": status = t("Stopped"); break;
    default:
      status = connection === "retrying" ? t("Reconnecting…")
        : view?.startedAt ? t("Working for {duration}", { duration: formatCardDuration(Math.max(0, now - view.startedAt), lang) })
        : t("Working…");
  }

  // Open while it works and when it failed; folded once it is done. The person's own choice wins.
  const expanded = chosen ?? (state === "running" || state === "failed");
  const counts = view && Object.keys(view.counts).length ? view.counts : completion?.counts ?? {};
  // Folded, the header still says the one thing worth knowing: the step it is on, or what the run came to.
  const aside = expanded ? "" : running ? (current ? stepLabel(current, t) : "") : summaryOf(counts, t);

  const answer = rows.length ? null : receipt?.lastMessage?.trim();
  const diagnostics = receipt && (
    <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] py-1 text-xs text-muted-foreground">{receipt.rest}</pre>
  );
  return (
    <div className={cn(
      "my-1 min-w-0 max-w-2xl",
      runCli === "claude" && "rounded-xl border border-[#d97757]/25 bg-[#d97757]/10 px-2 py-1 dark:border-[#d97757]/30 dark:bg-[#d97757]/15",
    )}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={() => setChosen(!expanded)}
        className="flex min-h-8 w-fit max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-start text-xs text-muted-foreground hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Image src={tool.logo} alt="" width={16} height={16} className="size-4 shrink-0 object-contain" />
        <span className="shrink-0 font-medium text-foreground">{tool.name}</span>
        <span aria-hidden className="opacity-50">·</span>
        <span className={cn("shrink-0 tabular-nums", state === "failed" && "text-destructive")}>{status}</span>
        {aside && (
          <>
            <span aria-hidden className="opacity-50">·</span>
            <span className={cn("min-w-0 truncate", running && "agent-os-reasoning__label--active")}>{aside}</span>
          </>
        )}
        <ChevronRight aria-hidden className={cn("size-3 shrink-0 transition-transform motion-reduce:transition-none", expanded && "rotate-90")} />
      </button>
      <div id={contentId} hidden={!expanded} className="ms-[13px] border-s border-border py-1 ps-4">
        {rows.length > 0 && (
          <ol
            aria-label={t("{tool} activity", { tool: tool.name })}
            className="space-y-1.5 py-1"
          >
            {Boolean(view?.earlier) && (
              <li className="text-xs text-muted-foreground">{t("{count} earlier steps are no longer shown", { count: view!.earlier })}</li>
            )}
            {rows.map((row) => (
              <li key={row.id} className="min-w-0">
                {row.type === "text"
                  ? <CodingActivityMarkdown text={row.text} />
                  : <StepGroup steps={row.steps} live={row.live} t={t} />}
              </li>
            ))}
          </ol>
        )}
        {!rows.length && running && <p className="text-xs text-muted-foreground">{t("Waiting for the first step")}</p>}
        {answer && <CodingActivityMarkdown text={answer} className="py-1" />}
        {diagnostics && (rows.length > 0 || answer) ? (
          <details className="group/receipt text-xs text-muted-foreground">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded py-1 hover:text-foreground focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden className="size-3 group-open/receipt:rotate-90" />{t("Run details")}
            </summary>
            {diagnostics}
          </details>
        ) : diagnostics}
      </div>
    </div>
  );
}
