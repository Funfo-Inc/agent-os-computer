"use client";

import { AlertTriangle, Cpu, Loader2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { CapacityPressure } from "@/lib/runtime/capacity";
import type { RuntimePlan } from "@/lib/runtime/plans";
import { minimumCloudStorageCapGb, type CloudStorageSummary } from "@/lib/storage/cloud-usage-core";
import { cn } from "@/lib/utils";

export type SizeState = {
  supported: boolean;
  planId?: string;
  plan?: RuntimePlan | null;
  volumeGb?: number;
  plans: RuntimePlan[];
  storageOptionsGb: number[];
  storageUsdPerGbMonth: number;
  drive?: CloudStorageSummary & { capGb: number; optionsGb: number[] };
  pressure?: CapacityPressure | null;
};

export type ResizeSection = "compute" | "local" | "cloud";

/** One passive sizing read supplies compute, both storage meters, and their editors. */
export function useRuntimeSize(tenantId: string | null, refreshToken: number) {
  const apiFetch = useWorkspaceApi();
  const [state, setState] = React.useState<SizeState | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const request = React.useRef(0);
  const load = React.useCallback(async (signal?: AbortSignal) => {
    const current = ++request.current;
    if (!tenantId) { setState(null); setError(null); return; }
    setError(null);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/runtime/size`, { cache: "no-store", signal });
      const body = await res.json() as SizeState & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      if (!signal?.aborted && current === request.current) setState(body);
    } catch (err) {
      if (!signal?.aborted && current === request.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, [apiFetch, tenantId]);
  React.useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshToken]);
  return { state, error, loading: Boolean(tenantId) && state === null && error === null, refresh: load };
}

export function RuntimeSizeCard({ state, error, loading, canResize, onResize }: {
  state: SizeState | null;
  error: string | null;
  loading: boolean;
  canResize: boolean;
  onResize: () => void;
}) {
  const t = useT();
  const plan = state?.plan ?? null;
  return (
    <section className="min-w-0 rounded-xl border bg-card p-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium"><Cpu className="size-4 text-muted-foreground" />{t("Compute")}</h2>
        <Button size="xs" variant="ghost" disabled={!state?.supported || !canResize} onClick={onResize}
          title={canResize ? undefined : t("Only the owner can change the agent computer size.")}>{t("Change size")}</Button>
      </div>
      {loading ? <Skeleton className="h-7 w-40" /> : <p className="text-xl font-medium tracking-tight tabular-nums">
        {plan ? t("{vcpu} vCPU · {ram} GB RAM", { vcpu: plan.vcpu, ram: plan.memoryGb }) : t(state?.supported ? "Custom plan" : "Unknown")}
      </p>}
      <p className="mt-1.5 text-xs text-muted-foreground">{t("Processor and memory")}</p>
      {/* Shown only on real evidence of queuing (see @/lib/runtime/capacity).
          Everyone sees it, not just the owner — a member who notices agents
          waiting should be able to find out why. Acting on it stays owner-only
          through the "Change size" button above, which already says so. */}
      {state?.pressure ? (
        <div className="mt-3 flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[11px] leading-5 text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <span>
            {state.pressure.recommendedPlan
              ? t(
                  "Agents have been waiting for a free slot: {count} runs waited over a minute in the last {days} days while this agent computer was already running its limit of {cap} at once. A {vcpu} vCPU · {ram} GB agent computer runs {next} at once.",
                  {
                    count: state.pressure.delayedRuns,
                    days: state.pressure.windowDays,
                    cap: state.pressure.runCap,
                    vcpu: state.pressure.recommendedPlan.vcpu,
                    ram: state.pressure.recommendedPlan.memoryGb,
                    next: state.pressure.recommendedRunCap ?? 0,
                  },
                )
              : t(
                  "Agents have been waiting for a free slot: {count} runs waited over a minute in the last {days} days while this agent computer was already running its limit of {cap} at once. No available size increases this concurrent-run limit.",
                  {
                    count: state.pressure.delayedRuns,
                    days: state.pressure.windowDays,
                    cap: state.pressure.runCap,
                  },
                )}
          </span>
        </div>
      ) : null}

      {error && <p role="alert" className="mt-3 text-xs text-destructive">{t(error)}</p>}
    </section>
  );
}

export function RuntimeResizeDialog({
  tenantId,
  state,
  onClose,
  onResized,
  section,
}: {
  tenantId: string;
  state: SizeState;
  section: ResizeSection;
  onClose: () => void;
  onResized: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const currentPlanId = state.planId ?? null;
  const currentVolumeGb = state.volumeGb ?? null;
  const currentDriveCapGb = state.drive?.capGb ?? null;
  const [planId, setPlanId] = React.useState<string | null>(currentPlanId);
  const [volumeGb, setVolumeGb] = React.useState<number | null>(currentVolumeGb);
  const [driveCapGb, setDriveCapGb] = React.useState<number | null>(currentDriveCapGb);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const planChanged = planId !== null && planId !== currentPlanId;
  const volumeChanged =
    volumeGb !== null && currentVolumeGb !== null && volumeGb > currentVolumeGb;
  const driveChanged =
    driveCapGb !== null && currentDriveCapGb !== null && driveCapGb !== currentDriveCapGb;
  const nothingChanged = !planChanged && !volumeChanged && !driveChanged;

  // Storage can only grow — offer only sizes above the current one (plus the
  // current size itself as the "keep" choice).
  const storageChoices = state.storageOptionsGb.filter(
    (gb) => currentVolumeGb === null || gb >= currentVolumeGb,
  );
  // The cloud allowance is soft: any option is selectable except below current
  // usage. Include an out-of-ladder current cap so it still renders selected.
  const driveUsedGb = minimumCloudStorageCapGb(state.drive?.usedBytes ?? null);
  const driveChoices = state.drive
    ? Array.from(
        new Set([...state.drive.optionsGb, ...(currentDriveCapGb != null ? [currentDriveCapGb] : [])]),
      ).sort((a, b) => a - b)
    : [];

  const selectedPlan = state.plans.find((p) => p.id === planId) ?? null;
  const monthlyCeiling =
    (selectedPlan?.monthlyUsd ?? 0) +
    (volumeGb ?? 0) * state.storageUsdPerGbMonth;

  const apply = async () => {
    if (nothingChanged) return;
    setApplying(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/runtime/size`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(planChanged ? { planId } : {}),
          ...(volumeChanged ? { volumeGb } : {}),
          ...(driveChanged ? { driveCapGb } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      onResized();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !applying) onClose(); }}>
      <DialogContent className="max-w-lg" showCloseButton={!applying}>
        <DialogHeader>
          <DialogTitle>{t(section === "compute" ? "Compute" : section === "local" ? "Local storage" : "Cloud storage (Drive)")}</DialogTitle>
          <DialogDescription>{t("Adjust capacity for this agent computer.")}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="flex flex-col gap-4">
            {section === "compute" && <div>
              <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                {t("Compute")}
              </div>
              <div
                role="radiogroup"
                aria-label={t("Compute")}
                className="flex flex-col gap-1.5"
              >
                {state.plans.map((p) => {
                  const selected = p.id === planId;
                  const isCurrent = p.id === currentPlanId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={applying}
                      onClick={() => setPlanId(p.id)}
                      className={cn(
                        "flex items-baseline justify-between gap-3 rounded-md border p-2.5 text-left text-xs disabled:opacity-50",
                        selected
                          ? "border-sidebar-primary bg-sidebar-primary/5"
                          : "hover:bg-muted/40",
                      )}
                    >
                      <span className="font-medium">
                        {t("{vcpu} vCPU · {ram} GB RAM", { vcpu: p.vcpu, ram: p.memoryGb })}
                        {isCurrent ? (
                          <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                            {t("Current")}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("up to ${price}/mo", { price: p.monthlyUsd })}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[10px] text-muted-foreground">
                {t("Compute is billed per second only while the agent computer is awake — the monthly figure is the ceiling for an agent computer that never sleeps.")}
              </p>
            </div>}

            {section === "local" && <div>
              <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                {t("Local storage")}
              </div>
              <div role="radiogroup" aria-label={t("Local storage")} className="flex flex-wrap gap-1.5">
                {storageChoices.map((gb) => {
                  const selected = gb === volumeGb;
                  const isCurrent = gb === currentVolumeGb;
                  return (
                    <button
                      key={gb}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={applying}
                      onClick={() => setVolumeGb(gb)}
                      className={cn(
                        "rounded-md border px-3 py-1.5 text-xs disabled:opacity-50",
                        selected
                          ? "border-sidebar-primary bg-sidebar-primary/5 font-medium"
                          : "hover:bg-muted/40",
                      )}
                    >
                      {gb} GB
                      {isCurrent ? (
                        <span className="ml-1.5 text-[10px] text-muted-foreground">
                          {t("(current)")}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[10px] text-muted-foreground">
                {t("Local storage can only grow — it can't be reduced later. About ${price}/GB per month, billed continuously.", {
                  price: state.storageUsdPerGbMonth.toFixed(2),
                })}
              </p>
            </div>}

            {section === "cloud" && state.drive ? (
              <div>
                <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                  {t("Cloud storage")}
                </div>
                <div
                  role="radiogroup"
                  aria-label={t("Cloud storage")}
                  className="flex flex-wrap gap-1.5"
                >
                  {driveChoices.map((gb) => {
                    const selected = gb === driveCapGb;
                    const isCurrent = gb === currentDriveCapGb;
                    const belowUsage = driveUsedGb === null || gb < driveUsedGb;
                    return (
                      <button
                        key={gb}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={applying || belowUsage}
                        title={
                          belowUsage
                            ? t("Cloud storage usage is unavailable or exceeds this allowance.")
                            : undefined
                        }
                        onClick={() => setDriveCapGb(gb)}
                        className={cn(
                          "rounded-md border px-3 py-1.5 text-xs disabled:opacity-50",
                          selected
                            ? "border-sidebar-primary bg-sidebar-primary/5 font-medium"
                            : "hover:bg-muted/40",
                        )}
                      >
                        {gb} GB
                        {isCurrent ? (
                          <span className="ml-1.5 text-[10px] text-muted-foreground">
                            {t("(current)")}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  {t("An allowance for all cloud files, including backups and traces. You're billed for what you actually store, not the quota — it can be raised or lowered anytime, never below current usage.")}
                </p>
              </div>
            ) : null}

            {planChanged ? (
              <div className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                <AlertTriangle className="mt-px size-3 shrink-0" />
                <span>
                  {t("Changing compute restarts the agent computer: agents are briefly unavailable and active chats may fail. Files, memory, and settings are preserved.")}
                </span>
              </div>
            ) : null}

            {error ? (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-2.5 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            ) : null}
            {applying && <p role="status" className="text-xs text-muted-foreground">{t("Applying… this can take a few minutes.")}</p>}
          </div>
        </div>

        <DialogFooter className="flex-wrap sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {nothingChanged
              ? t("No changes")
              : t("New ceiling: up to ${price}/mo", { price: monthlyCeiling.toFixed(0) })}
          </span>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={applying}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => void apply()}
              disabled={applying || nothingChanged}
              className="gap-1.5"
            >
              {applying ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {applying ? t("Applying…") : t("Apply changes")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
