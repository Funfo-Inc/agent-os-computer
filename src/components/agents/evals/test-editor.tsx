"use client";

import * as React from "react";
import { Ban, Check, Info, Loader2, Plus, Trash2, Users } from "lucide-react";
import { TestsIcon } from "@/components/icons/emblems";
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
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { EvalTest, EvalTestDraft } from "@/lib/evals/types";

export type ConversationTestDraft = {
  prompt: string;
  threadId: string;
};
export const AddAsTestContext = React.createContext<
  ((draft: Omit<ConversationTestDraft, "threadId">) => void) | null
>(null);

export function TestEditor({
  agentSlug,
  test,
  source,
  onClose,
  onSaved,
}: {
  agentSlug: string;
  test?: EvalTest;
  source?: ConversationTestDraft;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const id = React.useId();
  const [name, setName] = React.useState(
    test?.name ?? source?.prompt.trim().split("\n")[0].slice(0, 80) ?? "",
  );
  const [prompt, setPrompt] = React.useState(
    test?.prompt ?? source?.prompt.slice(0, 8000) ?? "",
  );
  const [must, setMust] = React.useState(test?.must.length ? test.must : [""]);
  const [mustNot, setMustNot] = React.useState(test?.must_not ?? []);
  const [removeMocks, setRemoveMocks] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const valid =
    name.trim() &&
    prompt.trim() &&
    ([...must, ...mustNot].some((s) => s.trim()) ||
      (test?.tools_called.length ?? 0) + (test?.tools_not_called.length ?? 0) >
        0);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    const draft: EvalTestDraft = {
      name: name.trim(),
      prompt: prompt.trim(),
      must: must.map((s) => s.trim()).filter(Boolean),
      must_not: mustNot.map((s) => s.trim()).filter(Boolean),
      ...(removeMocks ? { tool_mocks: [] } : {}),
      ...(!test
        ? {
            source: source ? ("conversation" as const) : ("manual" as const),
            source_thread_id: source?.threadId ?? null,
          }
        : {}),
    };
    try {
      const response = await apiFetch(
        `/api/agents/${encodeURIComponent(agentSlug)}/evals/tests${test ? `/${encodeURIComponent(test.id)}` : ""}`,
        {
          method: test ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ test: draft }),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? t("Could not save test."));
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save test."));
    } finally {
      setBusy(false);
    }
  }
  function criteria(
    label: string,
    values: string[],
    set: React.Dispatch<React.SetStateAction<string[]>>,
    negative: boolean,
  ) {
    const Icon = negative ? Ban : Check;
    return (
      <fieldset className="min-w-0 space-y-3 rounded-xl border p-3.5 sm:p-4">
        <legend className="sr-only">{label}</legend>
        <div
          className="flex items-center gap-2 text-sm font-medium"
          aria-hidden
        >
          <Icon
            className={`size-4 ${negative ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}
          />
          {label}
          {negative && (
            <span className="ml-auto text-xs font-normal text-muted-foreground">
              {t("Optional")}
            </span>
          )}
        </div>
        {values.map((value, index) => (
          <div key={index} className="flex items-start gap-2">
            <textarea
              aria-label={`${label} ${index + 1}`}
              value={value}
              maxLength={600}
              rows={2}
              placeholder={
                negative
                  ? t("For example: change the source sales records")
                  : t(
                      "For example: the saved summary shows the top three products with correct totals",
                    )
              }
              className="min-h-20 min-w-0 flex-1 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm leading-6 outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
              onChange={(e) =>
                set(values.map((v, i) => (i === index ? e.target.value : v)))
              }
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="mt-1 shrink-0 text-muted-foreground hover:text-destructive"
              aria-label={t("Remove check")}
              onClick={() => set(values.filter((_, i) => i !== index))}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-ml-1 h-8 text-xs text-muted-foreground"
          disabled={values.length >= 12}
          onClick={() => set([...values, ""])}
        >
          <Plus className="size-3.5" />
          {t("Add check")}
        </Button>
      </fieldset>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="flex max-h-[min(880px,calc(100dvh-2rem))] flex-col overflow-hidden sm:max-w-[720px]">
        <form
          onSubmit={save}
          className="flex min-h-0 flex-1 flex-col"
          aria-busy={busy}
        >
          <DialogHeader className="shrink-0 border-b px-5 py-5 pr-12 sm:px-6 sm:pr-12">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/40">
                <TestsIcon aria-hidden className="size-5 text-primary" />
              </div>
              <div className="min-w-0 space-y-1">
                <DialogTitle className="text-lg font-semibold">
                  {t(test ? "Edit test" : "New test")}
                </DialogTitle>
                <DialogDescription className="text-xs leading-5">
                  {t(
                    "Describe a typical task and the result that would count as success.",
                  )}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
            <fieldset disabled={busy} className="min-w-0 space-y-6">
              <div className="space-y-2">
                <label
                  htmlFor={`${id}-name`}
                  className="block text-sm font-medium"
                >
                  {t("Test name")}
                </label>
                <Input
                  id={`${id}-name`}
                  autoFocus={!source}
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("For example: answer in the requested format")}
                  className="h-10 rounded-lg"
                />
              </div>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor={`${id}-prompt`}
                    className="text-sm font-medium"
                  >
                    {t("Task instruction")}
                  </label>
                  {source && (
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {t("From a conversation")}
                    </span>
                  )}
                </div>
                <textarea
                  id={`${id}-prompt`}
                  autoFocus={Boolean(source)}
                  aria-describedby={`${id}-context`}
                  required
                  maxLength={8000}
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={t(
                    "For example: analyze last month’s sales and save a summary in the Agent Testing project…",
                  )}
                  className="block min-h-28 w-full resize-y rounded-lg border border-input bg-background px-3.5 py-3 text-sm leading-6 outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                />
                <div
                  id={`${id}-context`}
                  className="flex items-start gap-2 rounded-lg bg-muted/40 p-3 text-xs leading-5 text-muted-foreground"
                >
                  <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  <p>
                    {t(
                      "Include the inputs, links, and destination the agent needs. Every attempt starts a fresh conversation; earlier messages and attachments are not included.",
                    )}
                  </p>
                </div>
              </div>
              <section
                aria-labelledby={`${id}-expectations`}
                className="space-y-3"
              >
                <div>
                  <h3 id={`${id}-expectations`} className="text-sm font-medium">
                    {t("Success criteria")}
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {t(
                      "Add at least one specific check. Every check must pass for the test to pass.",
                    )}
                  </p>
                </div>
                {criteria(t("Must do"), must, setMust, false)}
                {criteria(t("Must not do"), mustNot, setMustNot, true)}
              </section>
              {test &&
                test.tools_called.length +
                  test.tools_not_called.length +
                  (test.tool_mocks?.length ?? 0) >
                  0 && (
                  <p className="rounded-lg bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                    {test.tool_mocks?.length ? (
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={removeMocks}
                          onChange={(e) => setRemoveMocks(e.target.checked)}
                          className="mt-1 accent-primary"
                        />
                        <span>
                          {t(
                            "Remove fake tool results so this task can use real tools.",
                          )}
                        </span>
                      </label>
                    ) : (
                      t("Saved tool checks are preserved.")
                    )}
                  </p>
                )}
              {error && (
                <p
                  role="alert"
                  className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
                >
                  {error}
                </p>
              )}
            </fieldset>
          </div>
          <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-3 bg-muted/20 px-5 py-3.5 sm:px-6">
            <p className="flex w-full items-start gap-2 text-xs leading-5 text-muted-foreground sm:w-auto sm:max-w-64 sm:flex-1">
              <Users aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>{t("Shared with everyone who can run this agent.")}</span>
            </p>
            <div className="ml-auto flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={busy}
              >
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={!valid || busy}>
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                {t("Save test")}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
