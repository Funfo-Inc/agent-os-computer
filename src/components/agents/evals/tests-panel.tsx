"use client";

import * as React from "react";
import {
  Check,
  ChevronRight,
  CircleAlert,
  Loader2,
  LockKeyhole,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { AuditIcon, TestsIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ModelComparison,
  TestModelSelect,
  modelName,
} from "./model-comparison";
import { OutcomeEvidence } from "./outcome-evidence";
import { TestEditor } from "./test-editor";
import { TestConversation } from "./test-conversation";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  runPassRate,
  type EvalRun,
  type EvalRunDetail,
  type EvalTest,
} from "@/lib/evals/types";

type Tab = "tests" | "runs";
export function AgentTestsPanel({
  agentSlug,
}: {
  agentSlug: string;
}) {
  const { t, locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const base = `/api/agents/${encodeURIComponent(agentSlug)}/evals`;
  const [tests, setTests] = React.useState<EvalTest[]>([]);
  const [runs, setRuns] = React.useState<EvalRun[]>([]);
  const [lastResults, setLastResults] = React.useState<
    EvalRunDetail["results"]
  >([]);
  const [canEdit, setCanEdit] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [outdated, setOutdated] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>("tests");
  const [search, setSearch] = React.useState("");
  const [editor, setEditor] = React.useState<EvalTest | "new" | null>(null);
  const [removing, setRemoving] = React.useState<EvalTest | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [runDialog, setRunDialog] = React.useState(false);
  const [trials, setTrials] = React.useState<1 | 3>(1);
  const [models, setModels] = React.useState<string[]>([]);
  const [judgeModel, setJudgeModel] = React.useState("");
  const [defaultModel, setDefaultModel] = React.useState("");
  const [realTasks, setRealTasks] = React.useState(false);
  const [label, setLabel] = React.useState("");
  const [starting, setStarting] = React.useState(false);
  const [selectedRun, setSelectedRun] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<EvalRunDetail | null>(null);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const [failureOnly, setFailureOnly] = React.useState(false);
  const detailId = React.useId();
  const runLabelId = React.useId();

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      try {
        const responses = await Promise.all([
          apiFetch(`${base}/tests`, { signal }),
          apiFetch(`${base}/runs`, { signal }),
        ]);
        const bodies = await Promise.all(responses.map((r) => r.json()));
        if (signal?.aborted) return;
        const bad = responses.findIndex((r) => !r.ok);
        if (bad !== -1) {
          setOutdated(bodies[bad].code === "UPDATE_REQUIRED");
          throw new Error(bodies[bad].error ?? t("Could not load tests."));
        }
        setTests(bodies[0].tests ?? []);
        setRealTasks(bodies[0].real_tasks === true);
        if (bodies[0].default_model) {
          setDefaultModel(bodies[0].default_model);
          setModels((current) =>
            current.length ? current : [bodies[0].default_model],
          );
          setJudgeModel((current) => current || bodies[0].default_model);
        }
        setCanEdit(bodies[0].can_edit === true);
        setRuns(bodies[1].runs ?? []);
        setError(null);
        setOutdated(false);
        const completed = (bodies[1].runs as EvalRun[] | undefined)?.find(
          (run) => run.status === "completed",
        );
        if (completed) {
          const response = await apiFetch(
            `${base}/runs/${encodeURIComponent(completed.run_id)}`,
            { signal },
          );
          const result = await response.json().catch(() => null);
          if (!signal?.aborted)
            setLastResults(
              response.ok && result?.run?.details_visible
                ? result.run.results
                : [],
            );
        } else setLastResults([]);
      } catch (err) {
        if (!signal?.aborted)
          setError(
            err instanceof Error ? err.message : t("Could not load tests."),
          );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [apiFetch, base, t],
  );
  React.useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);
  const running = runs.some((r) => r.status === "running");
  // Only an actively running evaluation polls. A parked Tests tab stays quiet.
  React.useEffect(() => {
    if (!running) return;
    const ctrl = new AbortController();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(ctrl.signal);
    }, 5000);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [running, load]);
  const selectedSummary = runs.find((r) => r.run_id === selectedRun);
  React.useEffect(() => {
    if (!selectedRun) {
      setDetail(null);
      return;
    }
    const ctrl = new AbortController();
    setDetail(null);
    setDetailError(null);
    void (async () => {
      try {
        const response = await apiFetch(
          `${base}/runs/${encodeURIComponent(selectedRun)}`,
          { signal: ctrl.signal },
        );
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error ?? t("Could not load results."));
        if (!ctrl.signal.aborted) setDetail(data.run);
      } catch (err) {
        if (!ctrl.signal.aborted)
          setDetailError(
            err instanceof Error ? err.message : t("Could not load results."),
          );
      }
    })();
    return () => ctrl.abort();
  }, [
    apiFetch,
    base,
    selectedRun,
    selectedSummary?.status,
    selectedSummary?.trials_done,
    t,
  ]);
  const latest = runs.find((r) => r.status === "completed");
  const passed = latest ? latest.passed_all_trials : null;
  const comparisonId = runs.find((r) => r.comparison_id)?.comparison_id;
  const comparisonRuns = runs.filter(
    (r) => r.comparison_id && r.comparison_id === comparisonId,
  );
  const filtered = tests.filter((test) =>
    `${test.name} ${test.prompt}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase()),
  );
  const date = (value: string | null) =>
    value
      ? new Date(value).toLocaleString(locale, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";
  const version = (value: string | null) =>
    value ? value.slice(0, 8) : t("Version unavailable");
  const statusText = (run: EvalRun) =>
    ({
      running: t("Running"),
      completed: t("Completed"),
      failed: t("Failed"),
      interrupted: t("Interrupted"),
      cancelled: t("Cancelled"),
    })[run.status];
  const openRun = (run: EvalRun) => {
    setSelectedRun(run.run_id);
    setFailureOnly(false);
    setTab("runs");
  };

  async function start() {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const response = await apiFetch(`${base}/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trials,
          label,
          locale,
          models,
          judge_model: judgeModel,
        }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? t("Could not start tests."));
      setRunDialog(false);
      setLabel("");
      setTab("runs");
      setSelectedRun(data.run_id);
      setFailureOnly(false);
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Could not start tests."),
      );
    } finally {
      setStarting(false);
    }
  }
  async function stopRun() {
    if (!selectedRun) return;
    try {
      const response = await apiFetch(
        `${base}/runs/${encodeURIComponent(selectedRun)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      if (!response.ok) throw new Error(t("Could not stop tests."));
      await load();
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : t("Could not stop tests."),
      );
    }
  }
  async function remove() {
    if (!removing || deleting) return;
    setDeleting(true);
    try {
      const response = await apiFetch(
        `${base}/tests/${encodeURIComponent(removing.id)}`,
        { method: "DELETE" },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? t("Could not remove test."));
      setRemoving(null);
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Could not remove test."),
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-w-0" data-testid="agent-tests-panel">
      <div className="mx-auto max-w-5xl space-y-7 py-2 sm:py-4">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
              <TestsIcon className="size-6 text-primary" />
              {t("Tests")}
            </h2>
            <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
              {t(
                "Run real tasks with your agent’s tools. Compare models before your next release.",
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("Refresh tests")}
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </Button>
            {canEdit && (
              <Button
                variant="outline"
                onClick={() => setEditor("new")}
                disabled={tests.length >= 100}
              >
                <Plus className="size-4" />
                {t("New test")}
              </Button>
            )}
            <Button
              onClick={() => setRunDialog(true)}
              disabled={
                loading ||
                !!error ||
                !tests.length ||
                running ||
                !realTasks ||
                tests.some((test) => !!test.tool_mocks?.length)
              }
            >
              <Play className="size-3.5" />
              {t("Run tests")}
            </Button>
          </div>
        </header>
        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div>
              <p>
                {outdated
                  ? t("Tests require agent computer version 0.206.0 or later.")
                  : t(error)}
              </p>
              {outdated && (
                <p className="mt-1 text-muted-foreground">
                  {t("Update your agent computer in Settings → Overview.")}
                </p>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="mt-2"
                onClick={() => void load()}
              >
                {t("Try again")}
              </Button>
            </div>
          </div>
        )}
        {loading ? (
          <div
            role="status"
            aria-label={t("Loading tests…")}
            className="space-y-6 animate-pulse"
          >
            <div className="grid grid-cols-3 gap-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-28 rounded-xl bg-muted/60" />
              ))}
            </div>
            <div className="h-64 rounded-xl bg-muted/40" />
          </div>
        ) : (
          !error && (
            <>
              {!realTasks && (
                <p className="rounded-xl border bg-muted/30 p-4 text-sm">
                  {t(
                    "Real task tests require agent computer version 0.207.0 or later.",
                  )}{" "}
                  {t("Update your agent computer in Settings → Overview.")}
                </p>
              )}
              {tests.some((test) => !!test.tool_mocks?.length) && (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
                  {t(
                    "Some saved tests use fake tool results. Edit these tests and remove the fake results to run real tasks.",
                  )}
                </p>
              )}
              {!tests.length && !runs.length ? (
                <section className="flex flex-col items-center rounded-2xl border border-dashed bg-muted/15 px-6 py-14 text-center">
                  <div className="mb-5 flex size-14 items-center justify-center rounded-2xl border bg-background shadow-xs">
                    <TestsIcon className="size-6 text-primary" />
                  </div>
                  <h2 className="text-lg font-semibold">
                    {t("Start with the work your agent should handle")}
                  </h2>
                  <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                    {t(
                      "Save a few typical tasks and describe a successful result. Run them with different models using the agent’s real tools.",
                    )}
                  </p>
                  {canEdit && (
                    <Button className="mt-6" onClick={() => setEditor("new")}>
                      <Plus className="size-4" />
                      {t("Create your first test")}
                    </Button>
                  )}
                  <p className="mt-4 text-xs text-muted-foreground">
                    {t(
                      "You can also choose the flask button (Add as test) under a user message.",
                    )}
                  </p>
                </section>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Metric
                      label={t("Saved tests")}
                      value={String(tests.length)}
                      hint={t("Typical tasks, clear success criteria")}
                    />
                    <Metric
                      label={t("Passing consistently")}
                      value={
                        passed === null ? "—" : `${passed}/${latest!.tests}`
                      }
                      hint={
                        latest
                          ? t("Passed every try · latest completed run")
                          : t("Run your tests to establish a baseline")
                      }
                      tone="success"
                    />
                    <Metric
                      label={t("Needs review")}
                      value={
                        passed === null ? "—" : String(latest!.tests - passed)
                      }
                      hint={t("Inspect the work and the judge’s evidence")}
                      tone={
                        latest && latest.tests > latest.passed_all_trials
                          ? "warning"
                          : undefined
                      }
                    />
                  </div>
                  {running && (
                    <div
                      role="status"
                      className="flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm"
                    >
                      <Loader2 className="size-4 animate-spin text-primary" />
                      <div>
                        <p className="font-medium">
                          {t("Tests are running in the background")}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {t(
                            "You can leave this tab. Results will be here when you return.",
                          )}
                        </p>
                      </div>
                    </div>
                  )}
                  <ModelComparison
                    agentSlug={agentSlug}
                    runs={comparisonRuns}
                    onSelect={openRun}
                  />
                  <section>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                      <div
                        role="tablist"
                        aria-label={t("Test views")}
                        className="inline-flex gap-1 rounded-lg bg-muted/60 p-1"
                      >
                        {(["tests", "runs"] as const).map((view) => (
                          <button
                            key={view}
                            role="tab"
                            type="button"
                            tabIndex={tab === view ? 0 : -1}
                            onKeyDown={(event) => {
                              if (
                                ![
                                  "ArrowLeft",
                                  "ArrowRight",
                                  "Home",
                                  "End",
                                ].includes(event.key)
                              )
                                return;
                              event.preventDefault();
                              const next =
                                event.key === "Home"
                                  ? "tests"
                                  : event.key === "End"
                                    ? "runs"
                                    : view === "tests"
                                      ? "runs"
                                      : "tests";
                              setTab(next);
                              document
                                .getElementById(`${detailId}-${next}`)
                                ?.focus();
                            }}
                            id={`${detailId}-${view}`}
                            aria-selected={tab === view}
                            aria-controls={`${detailId}-panel`}
                            className={cn(
                              "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
                              tab === view
                                ? "bg-background font-medium shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                            onClick={() => setTab(view)}
                          >
                            {view === "tests" ? (
                              <TestsIcon className="size-3.5" />
                            ) : (
                              <AuditIcon className="size-3.5" />
                            )}
                            {t(view === "tests" ? "Test set" : "Run history")}
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {view === "tests" ? tests.length : runs.length}
                            </span>
                          </button>
                        ))}
                      </div>
                      {tab === "tests" && (
                        <div className="relative w-full sm:w-56">
                          <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                          <Input
                            aria-label={t("Search tests")}
                            placeholder={t("Search tests")}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                      )}
                    </div>
                    <div
                      role="tabpanel"
                      id={`${detailId}-panel`}
                      aria-labelledby={`${detailId}-${tab}`}
                    >
                      {tab === "tests" ? (
                        <div className="space-y-2">
                          {!filtered.length && (
                            <p className="py-8 text-center text-sm text-muted-foreground">
                              {t("No matching tests")}
                            </p>
                          )}
                          {filtered.map((test) => (
                            <div
                              key={test.id}
                              className="flex items-start gap-2 rounded-xl border bg-card p-4"
                            >
                              <details className="group min-w-0 flex-1">
                                <summary className="flex cursor-pointer list-none items-start gap-3">
                                  <ChevronRight className="mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <h3 className="text-sm font-medium">
                                        {test.name}
                                      </h3>
                                      {lastResults?.find(
                                        (result) => result.test_id === test.id,
                                      ) && (
                                        <span
                                          className={cn(
                                            "rounded-full px-2 py-0.5 text-[10px] font-medium",
                                            lastResults.find(
                                              (result) =>
                                                result.test_id === test.id,
                                            )?.passed_all_trials
                                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                              : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                                          )}
                                        >
                                          {t(
                                            lastResults.find(
                                              (result) =>
                                                result.test_id === test.id,
                                            )?.passed_all_trials
                                              ? "Last run: passed"
                                              : "Last run: needs review",
                                          )}
                                        </span>
                                      )}
                                    </div>
                                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                                      {test.prompt}
                                    </p>
                                    <span className="mt-2 inline-block text-[10px] text-muted-foreground">
                                      {t("Checks: {count}", {
                                        count:
                                          test.must.length +
                                          test.must_not.length +
                                          test.tools_called.length +
                                          test.tools_not_called.length,
                                      })}
                                      {test.source === "conversation" &&
                                        ` · ${t("From a conversation")}`}
                                    </span>
                                  </div>
                                </summary>
                                <div className="ml-6 mt-4 space-y-3 border-t pt-4">
                                  <p className="whitespace-pre-wrap text-sm leading-6">
                                    {test.prompt}
                                  </p>
                                  <CheckList
                                    label={t("Must do")}
                                    items={test.must}
                                  />
                                  <CheckList
                                    label={t("Must not do")}
                                    items={test.must_not}
                                    negative
                                  />
                                  <CheckList
                                    label={t("Required tools")}
                                    items={test.tools_called}
                                  />
                                  <CheckList
                                    label={t("Forbidden tools")}
                                    items={test.tools_not_called}
                                    negative
                                  />
                                  {!!test.tool_mocks?.length && (
                                    <p className="text-xs text-muted-foreground">
                                      {t("Fake results")}:{" "}
                                      {test.tool_mocks
                                        .map((mock) => mock.tool)
                                        .join(", ")}
                                    </p>
                                  )}
                                </div>
                              </details>
                              {canEdit && (
                                <div className="flex shrink-0 gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t("Edit test")}
                                    onClick={() => setEditor(test)}
                                  >
                                    <Pencil className="size-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t("Remove test")}
                                    onClick={() => setRemoving(test)}
                                  >
                                    <Trash2 className="size-3.5 text-muted-foreground" />
                                  </Button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {!runs.length && (
                            <p className="py-10 text-center text-sm text-muted-foreground">
                              {t(
                                "No runs yet. Run your tests to see how this agent performs.",
                              )}
                            </p>
                          )}
                          {runs.length > 0 && (
                            <div className="overflow-x-auto rounded-xl border">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-muted/40 text-muted-foreground">
                                  <tr>
                                    {[
                                      "Run",
                                      "Agent version",
                                      "Tries",
                                      "Pass rate",
                                    ].map((title) => (
                                      <th
                                        key={title}
                                        className="px-4 py-3 font-medium"
                                      >
                                        {t(title)}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y">
                                  {runs.map((run) => (
                                    <tr
                                      key={run.run_id}
                                      className={cn(
                                        "transition-colors hover:bg-muted/30",
                                        selectedRun === run.run_id &&
                                          "bg-primary/5",
                                      )}
                                    >
                                      <td className="px-4 py-3">
                                        <button
                                          type="button"
                                          onClick={() => openRun(run)}
                                          className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                                        >
                                          <span className="block">
                                            {run.candidate_model
                                              ? modelName(run.candidate_model)
                                              : run.label ||
                                                date(run.started_at)}
                                            {run.candidate_model && (
                                              <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                                                {run.label ||
                                                  date(run.started_at)}
                                              </span>
                                            )}
                                          </span>
                                          <span
                                            className={cn(
                                              "mt-1 block text-[10px]",
                                              run.status === "running"
                                                ? "text-primary"
                                                : "text-muted-foreground",
                                            )}
                                          >
                                            {statusText(run)}
                                          </span>
                                        </button>
                                      </td>
                                      <td className="px-4 py-3 font-mono text-muted-foreground">
                                        {version(run.agent_version)}
                                      </td>
                                      <td className="px-4 py-3 tabular-nums">
                                        {run.trials}
                                      </td>
                                      <td className="px-4 py-3 font-medium tabular-nums">
                                        {runPassRate(run) === null
                                          ? "—"
                                          : `${runPassRate(run)}%`}
                                        <span className="ml-1.5 font-normal text-muted-foreground">
                                          {run.status === "completed"
                                            ? `${run.passed_all_trials}/${run.tests}`
                                            : ""}
                                        </span>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {selectedRun && (
                            <section className="rounded-xl border bg-card">
                              <div className="flex items-center justify-between gap-2 border-b p-4">
                                <h3 className="text-sm font-semibold">
                                  {t("Run results")}
                                </h3>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t("Close results")}
                                  onClick={() => setSelectedRun(null)}
                                >
                                  <X className="size-4" />
                                </Button>
                              </div>
                              {detailError ? (
                                <p
                                  role="alert"
                                  className="p-4 text-sm text-destructive"
                                >
                                  {detailError}
                                </p>
                              ) : !detail ? (
                                <div
                                  role="status"
                                  className="flex items-center gap-2 p-5 text-sm text-muted-foreground"
                                >
                                  <Loader2 className="size-4 animate-spin" />
                                  {t("Loading results…")}
                                </div>
                              ) : (
                                <>
                                  <div className="flex flex-wrap gap-x-5 gap-y-2 border-b bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
                                    <span>{date(detail.started_at)}</span>
                                    <span>
                                      {t("Agent version")}:{" "}
                                      <span className="font-mono">
                                        {version(detail.agent_version)}
                                      </span>
                                    </span>
                                    <span>
                                      {t("Model")}:{" "}
                                      {modelName(detail.candidate_model)} ·{" "}
                                      {t("Judge")}:{" "}
                                      {modelName(detail.judge_model)}
                                    </span>
                                  </div>
                                  {detail.details_visible &&
                                    detail.status === "running" &&
                                    detail.execution_mode === "real" && (
                                      <div className="px-4 py-3">
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => void stopRun()}
                                        >
                                          <X className="size-3.5" />
                                          {t("Stop comparison")}
                                        </Button>
                                        <p className="mt-2 text-xs text-muted-foreground">
                                          {t(
                                            "Stops remaining work. Changes already made are kept.",
                                          )}
                                        </p>
                                      </div>
                                    )}
                                  {!detail.details_visible ? (
                                    <p className="flex items-start gap-2 p-5 text-sm leading-6 text-muted-foreground">
                                      <LockKeyhole className="mt-1 size-4 shrink-0" />
                                      {t(
                                        "Only the person who started this run can see its replies. Start your own run to review each result.",
                                      )}
                                    </p>
                                  ) : (
                                    <>
                                      <div className="flex items-center justify-between px-4 py-3">
                                        <p className="text-xs text-muted-foreground">
                                          {t(
                                            "Review the work, tool results, and the judge’s reasoning together.",
                                          )}
                                        </p>
                                        <label className="flex shrink-0 items-center gap-2 text-xs">
                                          <input
                                            type="checkbox"
                                            checked={failureOnly}
                                            onChange={(e) =>
                                              setFailureOnly(e.target.checked)
                                            }
                                            className="accent-primary"
                                          />
                                          {t("Failures only")}
                                        </label>
                                      </div>
                                      <div className="divide-y">
                                        {failureOnly &&
                                          !!detail.results?.length &&
                                          detail.results.every(
                                            (row) => row.passed_all_trials,
                                          ) && (
                                            <p className="p-5 text-sm text-muted-foreground">
                                              {t("No failures in this run.")}
                                            </p>
                                          )}
                                        {(detail.results ?? [])
                                          .filter(
                                            (row) =>
                                              !failureOnly ||
                                              !row.passed_all_trials,
                                          )
                                          .map((row) => (
                                            <details
                                              key={row.test_id}
                                              className="group px-4 py-3"
                                            >
                                              <summary className="flex cursor-pointer list-none items-center gap-3">
                                                {row.passed_all_trials ? (
                                                  <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                                ) : (
                                                  <CircleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                                                )}
                                                <span className="flex-1 text-sm font-medium">
                                                  {row.test_name}
                                                </span>
                                                <span className="text-xs tabular-nums text-muted-foreground">
                                                  {row.trials_passed}/
                                                  {detail.trials}
                                                </span>
                                                <ChevronRight className="size-3.5 text-muted-foreground group-open:rotate-90" />
                                              </summary>
                                              <div className="my-3 space-y-3">
                                                {row.outcomes.map(
                                                  (outcome, i) => (
                                                    <article
                                                      key={i}
                                                      className="rounded-lg border bg-muted/15 p-4"
                                                    >
                                                      <p className="mb-3 text-xs font-medium">
                                                        {t("Try {number}", {
                                                          number: i + 1,
                                                        })}{" "}
                                                        ·{" "}
                                                        <span
                                                          className={
                                                            outcome.passed
                                                              ? "text-emerald-600 dark:text-emerald-400"
                                                              : "text-amber-600 dark:text-amber-400"
                                                          }
                                                        >
                                                          {t(
                                                            outcome.verdict ===
                                                              "error"
                                                              ? "Run error"
                                                              : outcome.verdict ===
                                                                  "review"
                                                                ? "Needs review"
                                                                : outcome.passed
                                                                  ? "Passed"
                                                                  : "Failed",
                                                          )}
                                                        </span>
                                                      </p>
                                                      <div className="grid gap-4 lg:grid-cols-2">
                                                        <div>
                                                          <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                                            {t("Reply excerpt")}
                                                          </h4>
                                                          <p className="whitespace-pre-wrap break-words text-sm leading-6">
                                                            {outcome.reply_excerpt ||
                                                              t(
                                                                "No reply was produced.",
                                                              )}
                                                          </p>
                                                        </div>
                                                        <div>
                                                          <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                                            {t(
                                                              "Why this result",
                                                            )}
                                                          </h4>
                                                          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                                                            {outcome.reason}
                                                          </p>
                                                        </div>
                                                      </div>
                                                      {outcome.tools_called
                                                        .length > 0 && (
                                                        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
                                                          {t("Tools called")}:{" "}
                                                          {outcome.tools_called.join(
                                                            ", ",
                                                          )}
                                                        </p>
                                                      )}
                                                      <OutcomeEvidence
                                                        outcome={outcome}
                                                      />
                                                      {outcome.thread_id && (
                                                        <TestConversation
                                                          agentSlug={agentSlug}
                                                          runId={detail.run_id}
                                                          threadId={
                                                            outcome.thread_id
                                                          }
                                                        />
                                                      )}
                                                    </article>
                                                  ),
                                                )}
                                              </div>
                                            </details>
                                          ))}
                                      </div>
                                      {!(detail.results ?? []).length && (
                                        <p className="p-5 text-sm text-muted-foreground">
                                          {t(
                                            "Results appear after each try finishes.",
                                          )}
                                        </p>
                                      )}
                                    </>
                                  )}
                                </>
                              )}
                            </section>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                </>
              )}
              <footer className="flex items-start gap-2.5 border-t pt-4 text-xs leading-5 text-muted-foreground">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                <p>
                  {t(
                    "Tests use real tools with your access. Each attempt starts a fresh conversation and output folder. Changes to connected services are real and are not reset between attempts.",
                  )}
                </p>
              </footer>
            </>
          )
        )}
      </div>
      {editor && (
        <TestEditor
          agentSlug={agentSlug}
          test={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            void load();
          }}
        />
      )}
      <Dialog
        open={runDialog}
        onOpenChange={(open) => {
          if (!starting) setRunDialog(open);
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="shrink-0 border-b px-6 py-5">
            <DialogTitle>{t("Run tasks and compare models")}</DialogTitle>
            <DialogDescription>
              {t(
                "Every model runs the same saved tasks with this agent’s instructions, skills, and real tools.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-6 overflow-y-auto px-6 py-5">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{t("Models to test")}</h3>
                <span className="text-xs text-muted-foreground">
                  {models.length}/3
                </span>
              </div>
              {models.map((model, i) => (
                <div key={i} className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <TestModelSelect
                      value={model}
                      current={defaultModel}
                      onChange={(value) =>
                        setModels((values) =>
                          values.map((v, index) => (index === i ? value : v)),
                        )
                      }
                      label={t("Model {number}", { number: i + 1 })}
                      disabled={starting}
                    />
                  </div>
                  {models.length > 1 && (
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={starting}
                      aria-label={t("Remove model")}
                      onClick={() =>
                        setModels((values) =>
                          values.filter((_, index) => index !== i),
                        )
                      }
                    >
                      <X className="size-4" />
                    </Button>
                  )}
                </div>
              ))}
              {models.length < 3 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={starting}
                  onClick={() => setModels((values) => [...values, ""])}
                >
                  <Plus className="size-3.5" />
                  {t("Add model")}
                </Button>
              )}
              <p className="text-xs leading-5 text-muted-foreground">
                {t(
                  "Your agent’s saved model stays unchanged. Models use your connected accounts; unavailable models report a run error.",
                )}
              </p>
            </section>
            <section className="rounded-xl border bg-muted/20 p-4">
              <TestModelSelect
                value={judgeModel}
                current={defaultModel}
                onChange={setJudgeModel}
                label={t("Judge model")}
                disabled={starting}
              />
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {t(
                  "One judge checks every model against your success criteria using replies, tool results, and saved output files.",
                )}
              </p>
            </section>
            <div className="grid grid-cols-2 gap-3">
              {([1, 3] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={starting}
                  aria-pressed={trials === n}
                  onClick={() => setTrials(n)}
                  className={cn(
                    "rounded-xl border p-4 text-left transition-colors",
                    trials === n
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "hover:bg-muted/40",
                  )}
                >
                  <span className="block text-sm font-semibold">
                    {t(n === 1 ? "Quick check" : "Consistency check")}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {t("Tries per test: {count}", { count: n })}
                  </span>
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <label htmlFor={runLabelId} className="text-sm font-medium">
                {t("Run note (optional)")}
              </label>
              <Input
                id={runLabelId}
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={t("For example: release candidate")}
                disabled={starting}
              />
            </div>
            <p className="flex gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-5">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
              {t(
                "These runs can create records, send messages, and change data. Name the intended destinations in each task. External changes are not undone or reset.",
              )}
            </p>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {t(error)}
              </p>
            )}
          </div>
          <DialogFooter className="shrink-0 flex-row items-center border-t bg-muted/10 px-6 py-4">
            <p className="mr-auto text-xs text-muted-foreground">
              {t("{count} agent runs + judging", {
                count: tests.length * models.length * trials,
              })}
            </p>
            <Button
              variant="outline"
              disabled={starting}
              onClick={() => setRunDialog(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              disabled={
                starting ||
                !models.length ||
                models.some((m) => !m) ||
                new Set(models).size !== models.length ||
                !judgeModel
              }
              onClick={() => void start()}
            >
              {starting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              {t("Start run")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open && !deleting) setRemoving(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Remove test")}</DialogTitle>
            <DialogDescription>
              {t("Remove “{name}” from future runs? Past results are kept.", {
                name: removing?.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(error)}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => setRemoving(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t("Remove test")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function Metric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "success" | "warning";
}) {
  return (
    <div className="rounded-xl border bg-card px-5 py-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-2 text-3xl font-semibold tracking-tight tabular-nums",
          tone === "success" && "text-emerald-600 dark:text-emerald-400",
          tone === "warning" && "text-amber-600 dark:text-amber-400",
        )}
      >
        {value}
      </p>
      <p className="mt-2 text-[11px] leading-5 text-muted-foreground">{hint}</p>
    </div>
  );
}
function CheckList({
  label,
  items,
  negative = false,
}: {
  label: string;
  items: string[];
  negative?: boolean;
}) {
  return items.length ? (
    <div>
      <h4 className="mb-1 text-xs font-medium text-muted-foreground">
        {label}
      </h4>
      <ul className="space-y-1">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2 text-xs leading-5">
            {negative ? (
              <X className="mt-1 size-3 shrink-0 text-amber-500" />
            ) : (
              <Check className="mt-1 size-3 shrink-0 text-emerald-500" />
            )}
            {item}
          </li>
        ))}
      </ul>
    </div>
  ) : null;
}
