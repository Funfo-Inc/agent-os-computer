"use client";

import { useMemo } from "react";
import { Check, ChevronDown, CircleAlert, Minus } from "lucide-react";

import { readProcessFollowUp } from "@/lib/chat/process-follow-up-prompt";
import { cardLangForLocale, formatCardDuration } from "@/lib/feed/turns/card-steps";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function BackgroundRunEvent({ body, messageId }: { body: string; messageId: string }) {
  const { t, locale } = useLocale();
  const run = useMemo(() => readProcessFollowUp(body), [body]);
  const failed = run.status === "failed";
  const finished = run.status === "finished";
  const Icon = failed ? CircleAlert : finished ? Check : Minus;
  const title = failed
    ? t("Background run failed")
    : finished ? t("Background run completed") : t("Background run ended");
  const duration = run.durationMs != null
    ? formatCardDuration(run.durationMs, cardLangForLocale(locale))
    : run.duration && new Intl.NumberFormat(locale, {
      style: "unit",
      unit: run.duration.unit,
      unitDisplay: locale === "en" ? "narrow" : "short",
    }).format(run.duration.value);
  const logs = [
    [t("Command"), run.command],
    [run.stdoutTruncated ? t("Latest output") : t("Output"), run.stdout],
    [t("Last message, in full"), run.lastMessage],
    [t("Error output"), run.stderr],
  ];

  return (
    <details data-thread-row="" data-message-id={messageId} className="group/run my-1 min-w-0">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className={cn("grid size-5 shrink-0 place-items-center rounded-full", failed ? "bg-destructive/10 text-destructive" : finished ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted")}>
          <Icon aria-hidden className="size-3.5" />
        </span>
        <span className="font-medium text-foreground">{title}</span>
        {duration && <span className="shrink-0 tabular-nums">{duration}</span>}
        <span aria-hidden className="mx-1 h-px min-w-2 flex-1 bg-border/70" />
        <span className="shrink-0 group-hover/run:text-foreground">{t("Details")}</span>
        <ChevronDown aria-hidden className="me-1 size-3 shrink-0 transition-transform group-open/run:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="ms-2.5 mt-1 mb-2 min-w-0 border-s border-border ps-4 text-xs">
        {run.rawDetails === undefined ? (
          <>
            <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
              <span>{t("Exit code")} <code className="text-foreground">{run.exitCode ?? t("Unknown")}</code></span>
              <span>PID <code>{run.pid}</code></span>
            </div>
            {logs.map(([label, value]) =>
              value ? <div key={label} className="mt-2">
                <div className="mb-1 font-medium text-muted-foreground">{label}</div>
                <pre className="chat-scrollbar max-h-52 overflow-auto rounded-md bg-muted/55 px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</pre>
              </div> : null,
            )}
          </>
        ) : <pre className="chat-scrollbar max-h-52 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{run.rawDetails}</pre>}
      </div>
    </details>
  );
}
