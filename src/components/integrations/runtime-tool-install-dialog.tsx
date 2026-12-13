"use client";

import { Check, CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import * as React from "react";

import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import {
  INSTALL_STAGES,
  INSTALL_STAGE_INDEX,
  INSTALL_STAGE_LABEL,
  RuntimeToolMark,
  type InstallProgress,
  type InstallStage,
  type RuntimeTool,
} from "@/components/integrations/runtime-tool-card";

/**
 * The specialist a gallery-launched install is adding: its template slug (the
 * avatar is generated from it) and localized display name.
 */
export type InstallSpecialist = { slug: string; name: string };

/**
 * Modal that surfaces install progress, the install result, and any error —
 * moved off the card so the grid stays calm and the result gets real estate.
 *
 * Driven by the shared `installProgress` from `useRuntimeToolsInstall`. The
 * parent owns `open` (it flips it true on an Install click) and passes the
 * tool the dialog is acting on so we can render its label. Closing the dialog
 * does NOT cancel the install — the SSE stream keeps running in the hook; we
 * just hide the UI.
 */
export function RuntimeToolInstallDialog({
  open,
  onOpenChange,
  tool,
  progress,
  specialist = null,
  configuring = false,
  upgradePlan = false,
  onUpgradePlanChange,
  onStart,
  onRetry,
  update = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tool: RuntimeTool | null;
  progress: InstallProgress;
  // Set when the install was launched from the specialist gallery ("Hire"):
  // the specialist being added. The dialog then frames the whole flow as
  // adding that specialist — its avatar in place of the CLI's tool mark, its
  // name in the titles; the CLI is an implementation detail — instead of as a
  // tool install (the Settings → CLI tools framing).
  specialist?: InstallSpecialist | null;
  // Pre-install confirm step: when true, the dialog asks before anything runs
  // and waits for `onStart` instead of rendering progress.
  configuring?: boolean;
  // Owner's answer to the optional compute-plan upgrade (Browser). Opt-in:
  // starts false, and the install proceeds on the current plan unless ticked.
  upgradePlan?: boolean;
  onUpgradePlanChange?: (next: boolean) => void;
  onStart?: () => void;
  onRetry?: () => void;
  // Settings → CLI's Update: the same install stream, reinstalling the latest
  // release of a CLI that is already there. Only the copy changes.
  update?: boolean;
}) {
  const t = useT();

  if (!tool) return null;

  const label = t(tool.label);
  const specialistName = specialist?.name ?? null;

  // The confirm/progress/result titles: specialist adds are framed by the
  // specialist's name ("Adding X to your team"); Settings installs by the
  // tool's.
  const confirmTitle = specialistName
    ? t('Add "{name}" to your team', { name: specialistName })
    : t('Install "{tool}"', { tool: label });

  // Only offer the upgrade when the server sent both sides of the comparison —
  // without real numbers the choice is a warning, not a decision.
  const planUpgrade =
    tool.planUpgrade?.current && tool.planUpgrade.recommended
      ? { current: tool.planUpgrade.current, recommended: tool.planUpgrade.recommended }
      : null;

  // Pre-install confirm step — nothing runs until the user clicks Install.
  if (configuring) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[460px]">
          <DialogHeader>
            <div className="flex items-center gap-2">
              {specialist ? (
                <span className="size-7 shrink-0">
                  <SpecialistAvatar slug={specialist.slug} title={specialist.name} px={28} tight />
                </span>
              ) : (
                <RuntimeToolMark toolKey={tool.key} size="sm" />
              )}
              <DialogTitle>{confirmTitle}</DialogTitle>
            </div>
          </DialogHeader>

          <div className="space-y-3 px-5 py-3">
            <p className="text-sm leading-6 text-muted-foreground">
              {t(tool.description)}
            </p>
            <p className="rounded-lg border bg-muted/40 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
              {t(
                "One-time setup for this agent computer — once installed, every member can add this specialist.",
              )}
            </p>
            {planUpgrade ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5">
                <input
                  type="checkbox"
                  className="mt-0.5 size-3.5 shrink-0 accent-primary"
                  checked={upgradePlan}
                  onChange={(e) => onUpgradePlanChange?.(e.target.checked)}
                />
                <span className="space-y-1">
                  <span className="block text-xs font-medium">
                    {t("Also upgrade this agent computer to {plan}", {
                      plan: `${planUpgrade.recommended.vcpu} vCPU / ${planUpgrade.recommended.memoryGb} GB`,
                    })}
                  </span>
                  <span className="block text-[11px] leading-5 text-muted-foreground">
                    {t(
                      "A browser needs more memory than most work. You can install without this and stay on {current} (${currentUsd}/mo) — the browser still works, it just shares a smaller box with your agents. Upgrading costs ${nextUsd}/mo and restarts the runtime. You can change this any time in Settings → Runtime.",
                      {
                        current: `${planUpgrade.current.vcpu} vCPU / ${planUpgrade.current.memoryGb} GB`,
                        currentUsd: planUpgrade.current.monthlyUsd,
                        nextUsd: planUpgrade.recommended.monthlyUsd,
                      },
                    )}
                  </span>
                </span>
              </label>
            ) : null}
          </div>

          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button size="sm" onClick={() => onStart?.()}>
              {t("Install")}
            </Button>
          </DialogFooter>
          <DialogDescription className="sr-only">
            {confirmTitle}
          </DialogDescription>
        </DialogContent>
      </Dialog>
    );
  }
  // Only trust the shared progress when it actually refers to this tool. On
  // the first render after an Install click there can be a one-tick gap
  // before `installProgress.toolKey` catches up; treat that as "starting".
  const relevant =
    progress.state !== "idle" &&
    "toolKey" in progress &&
    progress.toolKey === tool.key;
  const state = relevant ? progress.state : "running";

  const stage: InstallStage =
    relevant && progress.state === "running" ? progress.stage : "detect";
  const stageIndex = INSTALL_STAGE_INDEX[stage];
  const stageTotal = INSTALL_STAGES.length;
  const pct = Math.max(8, Math.round((stageIndex / stageTotal) * 100));

  const alreadyInstalled =
    relevant && progress.state === "success" ? progress.alreadyInstalled : false;
  const errorMessage =
    relevant && progress.state === "error" ? progress.error : null;

  // In specialist mode `alreadyInstalled` only means the CLI was present —
  // the specialist was still added, so success always reads "added".
  const title = specialistName
    ? state === "success"
      ? t('"{name}" added to your team', { name: specialistName })
      : state === "error"
        ? t('Couldn\'t add "{name}"', { name: specialistName })
        : t('Adding "{name}" to your team…', { name: specialistName })
    : update
      ? state === "success"
        ? t('"{tool}" updated', { tool: label })
        : state === "error"
          ? t('Couldn\'t update "{tool}"', { tool: label })
          : t('Updating "{tool}"', { tool: label })
      : state === "success"
        ? alreadyInstalled
          ? t('"{tool}" is already installed', { tool: label })
          : t('"{tool}" installed', { tool: label })
        : state === "error"
          ? t('Couldn\'t install "{tool}"', { tool: label })
          : t('Installing "{tool}"', { tool: label });

  const headerTone =
    state === "success"
      ? "text-emerald-600 dark:text-emerald-400"
      : state === "error"
        ? "text-amber-600 dark:text-amber-400"
        : "text-sky-600 dark:text-sky-400";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* No top-right X: the footer button ("Run in background" / "Done" /
          "Close") is the single, clearer dismiss affordance, and the X was
          overlapping the wrapped title. */}
      <DialogContent className="max-w-[460px]" showCloseButton={false}>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <span className={headerTone}>
              {state === "success" ? (
                <CheckCircle2 className="size-4" />
              ) : state === "error" ? (
                <TriangleAlert className="size-4" />
              ) : (
                <Loader2 className="size-4 animate-spin" />
              )}
            </span>
            <DialogTitle>{title}</DialogTitle>
          </div>
        </DialogHeader>

        <div className="px-5 py-3">
          {state === "running" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {t(INSTALL_STAGE_LABEL[stage])}
                </span>
                <span className="shrink-0 font-mono text-[10px] opacity-70">
                  {stageIndex}/{stageTotal}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="agent-os-progress-fill h-full rounded-full transition-all duration-500"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {update
                  ? t(
                      "This can take a minute or two. You can close this window — the update keeps running.",
                    )
                  : t(
                      "This can take a minute or two. You can close this window — the install keeps running.",
                    )}
              </p>
            </div>
          ) : state === "error" ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                {errorMessage}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("Nothing was changed. You can try again or close this window.")}
              </p>
            </div>
          ) : (
            // success
            <div className="flex flex-col items-center gap-4 py-1 text-center">
              <div className="relative motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:fade-in motion-safe:duration-300">
                {/* The success panel shows what arrived: for a recruit, the
                    specialist's own avatar (who joined); for a Settings
                    install, the tool's brand mark (what got set up). */}
                {specialist ? (
                  <div className="size-14">
                    <SpecialistAvatar slug={specialist.slug} title={specialist.name} px={56} tight="glow" />
                  </div>
                ) : (
                  <RuntimeToolMark toolKey={tool.key} size="lg" />
                )}
                <span className="absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full bg-emerald-500 text-white ring-2 ring-background">
                  <Check className="size-3.5" strokeWidth={3} />
                </span>
              </div>
              <p className="text-sm font-medium text-foreground">
                {specialistName
                  ? t("Added to your team — find it under Agents.")
                  : update
                    ? t("Updated to the latest version")
                    : alreadyInstalled
                    ? t("Already set up in this agent computer")
                    : t("Ready to use in this agent computer")}
              </p>
              {specialistName ? null : (
                <div className="w-full rounded-lg border bg-muted/40 px-3 py-2.5 text-left">
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t(tool.description)}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          {state === "error" && onRetry ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onRetry();
              }}
            >
              {t("Try again")}
            </Button>
          ) : null}
          <Button
            variant={state === "success" ? "outline" : "ghost"}
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {state === "running"
              ? t("Run in background")
              : state === "success"
                ? t("Done")
                : t("Close")}
          </Button>
        </DialogFooter>

        <DialogDescription className="sr-only">
          {title}
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}
