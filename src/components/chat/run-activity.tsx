"use client";

import { AlertCircle, ArrowDown, Check, ChevronRight, CircleDashed, LoaderCircle, Square } from "lucide-react";
import * as React from "react";

import { activityLine, stepHasDetail, type ActivityStep } from "@/lib/feed/turns/activity-line";
import { REPLY_ACTIVITY_LIMIT } from "@/lib/feed/turns/card";
import { cardLangForLocale } from "@/lib/feed/turns/card-steps";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type DetailedStep = Exclude<ActivityStep, string>;

function StateIcon({ state }: { state: string }) {
  const Icon =
    state === "working" ? LoaderCircle
      : state === "done" ? Check
        : state === "failed" ? AlertCircle
          : state === "stopped" ? Square
            : state === "continued" ? ArrowDown : CircleDashed;
  return (
    <span className="mt-1 inline-flex size-3 shrink-0 items-center justify-center">
      <Icon
        aria-hidden
        className={cn(
          "size-3",
          state === "working" && "motion-safe:animate-spin",
          state === "done" && "text-emerald-600 dark:text-emerald-400",
          state === "failed" && "text-destructive",
          state === "stopped" && "size-2 fill-current opacity-70",
        )}
      />
    </span>
  );
}

function Detail({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-[11px] leading-4">{label}</p>
      <pre
        tabIndex={0}
        aria-label={label}
        className="max-h-48 overflow-auto overscroll-contain whitespace-pre-wrap rounded-md border border-border/60 bg-muted/40 px-2.5 py-2 font-mono text-[11px] leading-5 text-foreground/90 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring"
      >
        {text}
      </pre>
    </div>
  );
}

function StepDetail({ step }: { step: DetailedStep }) {
  const t = useT();
  return (
    <div className="space-y-2 pb-1.5 pt-1">
      {step.input && <Detail label={t("Input")} text={step.input} />}
      {step.result && <Detail label={t("Result")} text={step.result} />}
    </div>
  );
}

/** One step of the list. It opens only when it has an input or a result to show. */
function StepRow({ step, state }: { step: DetailedStep; state: string }) {
  const t = useT();
  // A step left "working" by a reply that is no longer running never finished.
  const stepState =
    step.status === "working" && state !== "working"
      ? state === "stopped" ? "stopped" : "interrupted"
      : step.status ?? "done";
  const row = (
    <>
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", stepState === "failed" && "text-destructive")}>
        {step.label}
        {/* How far a teammate this step handed work to has got. */}
        {stepState === "working" && step.detail && <span className="text-muted-foreground/80"> · {step.detail}</span>}
      </span>
      {stepState !== "done" && (
        <>
          <StateIcon state={stepState} />
          <span className="sr-only">
            {stepState === "failed" ? t("Failed")
              : stepState === "working" ? t("Working…")
                : stepState === "stopped" ? t("Stopped") : t("Interrupted")}
          </span>
        </>
      )}
    </>
  );
  if (!stepHasDetail(step)) return <div className="flex items-start gap-1.5">{row}</div>;
  return (
    <details className="group/step">
      <summary className="flex cursor-pointer list-none items-start gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:py-3">
        {row}
        <ChevronRight
          aria-hidden
          className="mt-1 size-3 shrink-0 transition-transform group-open/step:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <StepDetail step={step} />
    </details>
  );
}

/**
 * What an agent did for a reply, as one quiet line under it: "✓ 3 steps · 14s",
 * or the step's own name when there was only one, or the step it is on while
 * it works. The line opens onto the steps, and a step onto its input and
 * result, only where that shows more than the line already says.
 *
 * Shared by group and Project replies (the reply card's steps) and the DM
 * teammate exchange (step labels only).
 */
export function RunActivity({
  state,
  workingLabel,
  statusLine,
  steps,
  actions,
}: {
  state: string;
  workingLabel: string | null;
  statusLine: string | null;
  steps: readonly ActivityStep[];
  /** Stop / Retry. The line adds the "·" before them. */
  actions?: React.ReactNode;
}) {
  const { locale, t } = useLocale();
  // Opened per state: a reply that finishes folds its steps back.
  const [expanded, setExpanded] = React.useState<{ state: string; open: boolean } | null>(null);
  const listId = React.useId();
  const working = state === "working";
  const line = activityLine({
    working,
    workingLabel,
    statusLine,
    steps,
    lang: cardLangForLocale(locale),
    cap: REPLY_ACTIVITY_LIMIT,
  });
  const open = line.canOpen && expanded?.state === state && expanded.open;
  const hasLine = line.text !== null || line.canOpen;
  if (!hasLine && !actions) return null;

  const toggleWord = open ? t("Hide steps") : t("Show steps");
  // The footer of a stopped reply already says "Stopped".
  const stateWord =
    state === "done" ? t("Done")
      : state === "failed" ? t("Failed")
        : state === "stopped" ? (statusLine ? null : t("Stopped"))
          : state === "interrupted" ? t("Interrupted")
            : state === "ended" ? t("Ended") : null;
  const words = (
    <>
      <StateIcon state={state} />
      {stateWord && <span className="sr-only">{stateWord}</span>}
      <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{line.text ?? toggleWord}</span>
    </>
  );
  const only = steps.length === 1 ? steps[0] : null;

  return (
    <div className="min-w-0" data-run-activity={state}>
      {/* The step being worked on, announced as it changes (a ticking count is not). */}
      {working && workingLabel && <span role="status" className="sr-only">{workingLabel}</span>}
      <div className="flex flex-wrap items-start gap-x-2 gap-y-0.5 text-xs leading-5 text-muted-foreground">
        {hasLine && (line.canOpen ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setExpanded({ state, open: !open })}
            className="inline-flex min-w-0 items-start gap-1.5 rounded-sm py-0.5 text-left hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [@media(pointer:coarse)]:py-3"
          >
            {words}
            {line.text !== null && <span className="sr-only">{toggleWord}</span>}
            <ChevronRight
              aria-hidden
              className={cn("mt-1 size-3 shrink-0 motion-safe:transition-transform", open && "rotate-90")}
            />
          </button>
        ) : (
          <span className="inline-flex min-w-0 items-start gap-1.5 py-0.5">{words}</span>
        ))}
        {actions && (
          <span className="inline-flex flex-wrap items-center gap-x-2">
            {hasLine && <span aria-hidden>·</span>}
            {actions}
          </span>
        )}
      </div>
      {line.canOpen && (
        <ol
          id={listId}
          hidden={!open}
          className="ml-[5px] mt-1 space-y-0.5 border-l border-border/70 pl-3 text-xs leading-5 text-muted-foreground"
        >
          {line.namesOnlyStep && only !== null && typeof only !== "string" ? (
            <li className="min-w-0"><StepDetail step={only} /></li>
          ) : (
            steps.map((step, index) =>
              typeof step === "string" ? (
                <li key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{step}</li>
              ) : (
                <li key={`${step.id ?? ""}:${index}`} className="min-w-0"><StepRow step={step} state={state} /></li>
              ),
            )
          )}
        </ol>
      )}
    </div>
  );
}
