import {
  CARD_COPY,
  cardFooter,
  compactSteps,
  formatCardDuration,
  stepLabel,
  type CardLang,
} from "@/lib/feed/turns/card-steps";

/** Wire shape shared by live snapshots and the saved agent_run result. */
export type DispatchProgress = {
  started_at: number;
  finished_at: number | null;
  step_count: number;
  steps: { tool: string; error: boolean }[];
};

export function parseDispatchProgress(value: unknown): DispatchProgress | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  const validTime = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (
    !validTime(p.started_at) ||
    (p.finished_at !== null && !validTime(p.finished_at))
  )
    return null;
  if (
    typeof p.step_count !== "number" ||
    !Number.isSafeInteger(p.step_count) ||
    p.step_count < 0 ||
    !Array.isArray(p.steps)
  )
    return null;
  if (p.finished_at !== null && p.finished_at < p.started_at) return null;
  const steps: DispatchProgress["steps"] = [];
  for (const value of p.steps.slice(-100)) {
    if (!value || typeof value !== "object") continue;
    const step = value as Record<string, unknown>;
    if (typeof step.tool !== "string" || !step.tool || step.tool.length > 200)
      continue;
    steps.push({ tool: step.tool, error: step.error === true });
  }
  return {
    started_at: p.started_at,
    finished_at: p.finished_at,
    step_count: Math.max(p.step_count, steps.length),
    steps,
  };
}

export function dispatchActivity(
  progress: DispatchProgress,
  state: "working" | "done" | "stopped" | "failed",
  lang: CardLang,
  now: number,
) {
  const labels = progress.steps.flatMap((step) => {
    const label = stepLabel(step.tool, lang);
    return label ? [{ label, error: step.error }] : [];
  });
  const steps = compactSteps(labels, lang);
  const omitted = progress.step_count - labels.length;
  if (omitted > 0) steps.unshift(CARD_COPY[lang].more(omitted));
  const durationMs =
    progress.finished_at !== null
      ? progress.finished_at - progress.started_at
      : state === "working"
        ? Math.max(0, now - progress.started_at)
        : null;
  const statusLine =
    state === "working"
      ? [
          // Before the first step (still queued) there is no count to give.
          progress.step_count > 0 ? CARD_COPY[lang].steps(progress.step_count) : null,
          durationMs === null ? null : formatCardDuration(durationMs, lang),
        ]
          .filter(Boolean)
          .join(" · ")
      : cardFooter(
          { outcome: state, steps: progress.step_count, durationMs },
          lang,
        );
  return { steps, statusLine };
}
