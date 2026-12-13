"use client";
import * as React from "react";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import { MODEL_GROUPS } from "@/lib/models/model-catalog";
import {
  runPassRate,
  type EvalRun,
  type EvalRunDetail,
} from "@/lib/evals/types";

export const modelName = (id: string | null | undefined) =>
  MODEL_GROUPS.flatMap((g) => g.options).find((m) => m.id === id)?.label ??
  id ??
  "—";
export const duration = (ms: number | undefined) =>
  ms === undefined
    ? "—"
    : ms < 60_000
      ? `${Math.round(ms / 1000)}s`
      : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
export function ModelComparison({
  agentSlug,
  runs,
  onSelect,
}: {
  agentSlug: string;
  runs: EvalRun[];
  onSelect: (run: EvalRun) => void;
}) {
  const { t } = useLocale();
  const api = useWorkspaceApi();
  const [details, setDetails] = React.useState<EvalRunDetail[]>([]);
  const ids = runs.map((r) => r.run_id).join(",");
  const progress = runs.map((r) => `${r.status}:${r.trials_done}`).join(",");
  React.useEffect(() => {
    const controller = new AbortController();
    setDetails([]);
    if (ids)
      void Promise.all(
        ids.split(",").map(async (id) => {
          const response = await api(
            `/api/agents/${encodeURIComponent(agentSlug)}/evals/runs/${encodeURIComponent(id)}`,
            { signal: controller.signal },
          );
          if (!response.ok) throw new Error("Results unavailable");
          return (await response.json()).run as EvalRunDetail;
        }),
      )
        .then((rows) => {
          if (!controller.signal.aborted) setDetails(rows);
        })
        .catch(() => {});
    return () => controller.abort();
  }, [api, agentSlug, ids, progress]);
  if (!runs.length) return null;
  const tasks = [
    ...new Map(
      details
        .flatMap((d) => d.results ?? [])
        .map((r) => [r.test_id, r.test_name]),
    ).entries(),
  ];
  return (
    <section
      className="overflow-hidden rounded-2xl border bg-card"
      aria-label={t("Model comparison")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
        <div>
          <h3 className="text-sm font-semibold">{t("Model comparison")}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("Same saved tasks and agent version. One fixed judge.")}
          </p>
        </div>
        <span className="rounded-full border bg-muted/30 px-2.5 py-1 text-[11px] text-muted-foreground">
          {t("Judge")}: {modelName(runs[0].judge_model)}
        </span>
      </div>
      <div className="grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {runs.map((run) => {
          const rate = runPassRate(run);
          return (
            <button
              key={run.run_id}
              onClick={() => onSelect(run)}
              className="group min-w-0 p-5 text-left transition-colors hover:bg-muted/20"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="truncate text-sm font-medium">
                  {modelName(run.candidate_model)}
                </h4>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
              </div>
              <div className="mt-5 flex items-baseline gap-2">
                <strong className="text-3xl font-semibold tracking-tight tabular-nums">
                  {rate === null ? "—" : `${rate}%`}
                </strong>
                <span className="text-xs text-muted-foreground">
                  {t("Passed")}
                </span>
              </div>
              <div
                role="meter"
                aria-label={modelName(run.candidate_model)}
                aria-valuenow={rate ?? 0}
                aria-valuemin={0}
                aria-valuemax={100}
                className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${rate ?? 0}%` }}
                />
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                {run.status === "running" ? (
                  <>
                    <Loader2 className="size-3 animate-spin" />
                    {t("Running")}
                  </>
                ) : (
                  <>
                    <Check className="size-3" />
                    {run.passed_all_trials}/{run.tests} · {t("Saved tests")}
                  </>
                )}
              </p>
              <dl className="mt-5 flex gap-5 border-t pt-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">{t("Time")}</dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {duration(run.duration_ms)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("Tokens")}</dt>
                  <dd className="mt-1 font-medium tabular-nums">
                    {run.input_tokens == null || run.output_tokens == null
                      ? "—"
                      : (run.input_tokens + run.output_tokens).toLocaleString()}
                  </dd>
                </div>
              </dl>
            </button>
          );
        })}
      </div>
      {!!tasks.length && (
        <div className="overflow-x-auto border-t">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead className="bg-muted/25 text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">
                  {t("Task instruction")}
                </th>
                {runs.map((run) => (
                  <th key={run.run_id} className="px-4 py-3 font-medium">
                    {modelName(run.candidate_model)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {tasks.map(([id, name]) => (
                <tr key={id}>
                  <th scope="row" className="max-w-64 px-5 py-3 font-medium">
                    {name}
                  </th>
                  {runs.map((run) => {
                    const row = details
                      .find((d) => d.run_id === run.run_id)
                      ?.results?.find((r) => r.test_id === id);
                    const status = row?.outcomes.some(
                      (o) => o.verdict === "error",
                    )
                      ? "Run error"
                      : row?.outcomes.some((o) => o.verdict === "review")
                        ? "Needs review"
                        : row && row.trials_run === run.trials
                          ? row.passed_all_trials
                            ? "Passed"
                            : "Failed"
                          : "Running";
                    return (
                      <td key={run.run_id} className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onSelect(run)}
                          className={`rounded-full px-2 py-1 text-[11px] font-medium ${row?.passed_all_trials ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`}
                        >
                          {row
                            ? `${t(status)} · ${row.trials_passed}/${run.trials}`
                            : "—"}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function TestModelSelect({
  value,
  onChange,
  label,
  disabled,
  current,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  current?: string;
}) {
  const models = MODEL_GROUPS.flatMap((g) => g.options);
  return (
    <label className="block min-w-0 space-y-2 text-sm font-medium">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm font-normal text-foreground outline-none focus:ring-2 focus:ring-ring"
      >
        {!value && <option value="">—</option>}
        {current && !models.some((m) => m.id === current) && (
          <option value={current}>{current}</option>
        )}
        {MODEL_GROUPS.map((g) => (
          <optgroup key={g.provider} label={g.provider}>
            {g.options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
