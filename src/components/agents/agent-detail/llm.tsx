"use client";

import { AlertTriangle, ArrowRight, Check, ChevronRight, KeyRound, Loader2 } from "lucide-react";
import { isLocalEdition } from "@/lib/local-edition";
import { ModelIcon } from "@/components/icons/emblems";
import * as React from "react";
import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { settingsItemForKey } from "@/components/settings/keychain-providers";
import { openKeySettings } from "@/components/settings/open-key-settings";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import {
  KNOWN_MODEL_OPTIONS as knownModelOptions,
  MODEL_GROUPS as modelGroups,
} from "@/lib/models/model-catalog";
import { modelKeyStatus, type ModelKeyStatus } from "@/lib/models/provider-keys";
import { cn } from "@/lib/utils";
import { useCodexSubscriptionConnected, useOpenAiApiFold } from "../agent-model-picker";
import type { AgentEditorSave } from "../types";
import { AgentEditorError } from "./editor-error";

export function AgentLlm({ agent, onSave }: { agent: Agent; onSave: AgentEditorSave }) {
  const t = useT();
  const [model, setModel] = React.useState(agent.llmProvider);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // null = unknown (don't block); true/false once the status read resolves.
  // Shared with the compact picker in the chat panel / organization list so
  // both gate the codex lane on the same answer.
  const codexConnected = useCodexSubscriptionConnected();
  // Keyed on the saved model, so typing a custom string never opens or shuts it.
  const fold = useOpenAiApiFold(agent.llmProvider, codexConnected);
  // Read with the page rather than when the dialog opens, so the dialog has its
  // answer on first paint instead of swapping its note a moment later.
  const { keys: secretKeys, ready: secretsReady } = useRuntimeSecretStatus();
  const workspaceSlug = useWorkspaceSlug();

  React.useEffect(() => {
    setModel(agent.llmProvider);
  }, [agent]);

  // Picking a model from the gallery asks for confirmation and saves right
  // away — the picker list is long, so a top-of-card Save button alone means
  // scrolling back up after every choice. The custom-string input keeps the
  // explicit Save button (typing shouldn't pop a dialog per keystroke).
  const [pendingModel, setPendingModel] = React.useState<string | null>(null);
  const [confirmError, setConfirmError] = React.useState<string | null>(null);

  // Model only — see the note on `AgentEditorSave`. The compact picker in the
  // chat panel and the organization list saves the same way.
  const saveModel = React.useCallback(
    async (value: string) => {
      await onSave({ model: value.trim() });
    },
    [onSave],
  );

  const save = React.useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await saveModel(model);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [model, saveModel]);

  const confirmPending = React.useCallback(async () => {
    if (!pendingModel) return;
    setSaving(true);
    setConfirmError(null);
    try {
      await saveModel(pendingModel);
      setModel(pendingModel);
      setPendingModel(null);
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [pendingModel, saveModel]);

  const closePending = React.useCallback(() => {
    if (saving) return; // don't dismiss mid-save
    setPendingModel(null);
    setConfirmError(null);
  }, [saving]);

  // Providers for a model key, Keychain for another (a typed `google/…` id).
  const openKeyPage = React.useCallback((key: string) => {
    if (saving) return;
    closePending();
    openKeySettings(workspaceSlug, key);
  }, [closePending, saving, workspaceSlug]);

  const trimmed = model.trim();
  const dirty = trimmed !== agent.llmProvider;
  const matched = knownModelOptions.find((option) => option.id === trimmed);
  const envKey = matched?.envKey;

  return (
    <SectionCard title={t("Model")}>
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          {t("Pick the LLM this agent uses for every run. Stored as")}
          <span className="mx-1 font-mono">provider/model-name</span>.
        </p>

        <div className="space-y-4">
          {modelGroups.map((group) => {
            const isCodex = group.options.some((o) => o.id.startsWith("codex/"));
            const codexLocked = isCodex && codexConnected === false;
            const open = fold.isOpen(group);
            return (
            <div key={group.provider} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                {fold.folds(group) ? (
                  <h3 className="text-sm font-medium">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => fold.toggle(group)}
                      className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <ChevronRight
                        className={cn(
                          "size-3.5 text-muted-foreground transition-transform",
                          open && "rotate-90",
                        )}
                      />
                      {t(group.provider)}
                      <span className="text-[11px] font-normal text-muted-foreground">
                        {t("{count} models", { count: group.options.length })}
                      </span>
                    </button>
                  </h3>
                ) : (
                  <h3 className="text-sm font-medium">{t(group.provider)}</h3>
                )}
                <span className="text-[11px] text-muted-foreground">
                  {/* A key's name is shown as it is; a phrase ("your ChatGPT subscription") is translated. */}
                  {t("Uses")}{" "}
                  {group.envKey.includes(" ") ? (
                    t(group.envKey)
                  ) : (
                    <span className="font-mono">{group.envKey}</span>
                  )}
                </span>
              </div>
              {codexLocked ? (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  {t(
                    isLocalEdition()
                      ? "Turn on your ChatGPT plan in Settings → Providers to use these."
                      : "Connect a ChatGPT subscription in Settings → Providers to use these.",
                  )}
                </p>
              ) : null}
              {open ? (
              <div className="grid gap-2 @md:grid-cols-2 @4xl:grid-cols-3">
                {group.options.map((option) => {
                  const active = trimmed === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        if (codexLocked) return;
                        // Re-picking the saved model just resets any custom
                        // edit; a different model confirms + saves via dialog.
                        if (option.id === agent.llmProvider) {
                          setModel(option.id);
                          return;
                        }
                        setPendingModel(option.id);
                      }}
                      aria-pressed={active}
                      disabled={codexLocked}
                      className={cn(
                        "group relative rounded-lg border p-3 text-left transition-colors",
                        active
                          ? "border-foreground bg-muted/50"
                          : "hover:bg-muted/40",
                        codexLocked && "cursor-not-allowed opacity-50 hover:bg-transparent",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <ModelIcon className="size-4 shrink-0 text-muted-foreground" />
                          {option.label}
                        </div>
                        {active ? (
                          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                            <Check className="mr-1 size-3" /> {t("Selected")}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                        {option.id}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                        {t(option.hint)}
                      </p>
                    </button>
                  );
                })}
              </div>
              ) : null}
            </div>
            );
          })}
        </div>

        <details className="rounded-md border bg-muted/10">
          <summary className="cursor-pointer list-none px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
            {t("Use a custom model string")}
          </summary>
          <div className="space-y-2 px-3 pb-3">
            <Input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="provider/model-name"
            />
            <p className="text-xs text-muted-foreground">
              {t("Any supported provider/model. Examples:")}{" "}
              <span className="font-mono">openai/gpt-5</span>,{" "}
              <span className="font-mono">anthropic/claude-sonnet-5-5</span>.
            </p>
            <AgentEditorError error={error} />
            {/* Gallery picks confirm-and-save via the dialog; this explicit
                save exists only for hand-typed model strings. */}
            <div className="flex items-center justify-end gap-2 pt-1">
              {dirty ? (
                <span className="text-xs text-muted-foreground">{t("Unsaved changes")}</span>
              ) : null}
              <Button size="sm" onClick={save} disabled={saving || !trimmed || !dirty}>
                {saving ? t("Saving...") : t("Save model")}
              </Button>
            </div>
          </div>
        </details>

        <div className="rounded-md border bg-muted/10 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-medium">{t("Current selection")}</div>
              <div className="mt-0.5 font-mono text-[12px]">
                {trimmed || t("(empty)")}
              </div>
            </div>
            {matched ? (
              <Badge variant="outline" className="gap-1.5">
                <ModelIcon className="size-3" />
                {matched.label}
              </Badge>
            ) : trimmed ? (
              <Badge
                variant="outline"
                className="gap-1.5 text-amber-700 dark:text-amber-400"
              >
                <AlertTriangle className="size-3" />
                {t("Custom")}
              </Badge>
            ) : null}
          </div>
          {envKey ? (
            <div className="mt-2 text-muted-foreground">
              {t("Requires")} <span className="font-mono">{envKey}</span>{" "}
              {t("on the agent computer.")}
            </div>
          ) : null}
        </div>
      </div>

      {/* Confirm-and-save for gallery picks, so the change never depends on
          the (scrolled-away) Save button at the top of the card. */}
      <Dialog open={pendingModel !== null} onOpenChange={(open) => !open && closePending()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Change model?")}</DialogTitle>
            <DialogDescription>
              {t("The change is saved immediately and applies from the next run.")}
            </DialogDescription>
          </DialogHeader>
          {pendingModel ? (
            <div className="space-y-3 px-5 pb-4 pt-2 text-sm">
              <div className="space-y-2.5 rounded-md border bg-muted/10 p-3 text-xs">
                <ModelChangeRow label={t("Current model")} model={agent.llmProvider} />
                <ModelChangeRow label={t("New model")} model={pendingModel} emphasize />
              </div>
              <ModelKeyNote
                status={modelKeyStatus(pendingModel, secretKeys, secretsReady)}
                onOpenKeyPage={openKeyPage}
              />
              {confirmError ? (
                <p className="text-xs text-destructive">{confirmError}</p>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={closePending} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button onClick={confirmPending} disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {saving ? t("Saving...") : t("Change model")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

/**
 * One side of the change: the model's name, with its id underneath, because the
 * id is what tells `openai/…` and `codex/…` apart when the names match. A stored
 * id the catalog no longer lists shows as the id alone.
 */
function ModelChangeRow({
  label,
  model,
  emphasize = false,
}: {
  label: string;
  model: string;
  emphasize?: boolean;
}) {
  const t = useT();
  const option = knownModelOptions.find((candidate) => candidate.id === model);
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right">
        {option ? (
          <span className={cn("block text-sm", emphasize && "font-medium")}>{option.label}</span>
        ) : null}
        <span
          className={cn(
            "block break-all font-mono",
            option ? "text-[11px] text-muted-foreground" : emphasize && "font-medium",
          )}
        >
          {model || t("(empty)")}
        </span>
      </span>
    </div>
  );
}

/**
 * Whether the picked model's API key is set. Missing doesn't block the change:
 * the key can be added afterwards, and the warning says what happens until then.
 */
function ModelKeyNote({
  status,
  onOpenKeyPage,
}: {
  status: ModelKeyStatus | null;
  onOpenKeyPage: (key: string) => void;
}) {
  const t = useT();
  if (!status) return null;
  const vars = { provider: status.usage.provider, key: status.usage.key };
  const onProviders = settingsItemForKey(status.usage.key) === "Providers";
  if (status.state === "set") {
    return (
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="min-w-0">
          {onProviders
            ? t("Uses {key} from Settings → Providers.", vars)
            : t("Uses {key} from this agent computer's Keychain.", vars)}
        </span>
      </p>
    );
  }
  if (status.state === "unknown") {
    return (
      <p className="text-xs text-muted-foreground">
        {onProviders ? t("Needs {key} in Settings → Providers.", vars) : t("Needs {key} in Settings → Keychain.", vars)}
      </p>
    );
  }
  return (
    <div className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      <KeyRound className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
          {t("Add a {provider} API key to use this model", vars)}
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          {t("{key} isn't set on this agent computer, so this agent can't respond until it's added.", vars)}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 border-amber-500/40"
            onClick={() => onOpenKeyPage(status.usage.key)}
          >
            {t("Add keys")}
            <ArrowRight className="size-3.5" />
          </Button>
          <a
            href={status.usage.consoleUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {t("Get a key")}
          </a>
        </div>
      </div>
    </div>
  );
}
