/**
 * The runtime compute-plan ladder offered in Settings → Overview, shared by the
 * resize API route (validation) and the settings UI (display). Client-safe:
 * plain data, no server imports.
 *
 * These are the cloud host's deployment plans (see docs/runtime-scaling.md), but the
 * ids never surface to users — the UI shows only vCPU/RAM/price. Compute is
 * pay-as-you-go prorated to the second with scale-to-zero, so the monthly
 * figures are the 24/7 ceiling ($12/mo per vCPU + $6/mo per GB RAM); an
 * auto-sleep agent computer pays only for awake time. Storage bills continuously
 * (volumes persist through sleep).
 *
 * The concurrency caps (parallel commands / agent runs) auto-derive from the
 * box at boot — see apps/mastra-runtime/src/runtime-limits.ts. More RAM raises
 * command capacity; the measured 4-core / 16 GB tier also raises the run cap. Keep the
 * ladder in sync with the table in docs/runtime-scaling.md.
 */

export type RuntimePlan = {
  /** Provider plan id (internal; never shown to users). */
  id: string;
  vcpu: number;
  memoryGb: number;
  /** 24/7 ceiling in USD/month (pay-as-you-go, prorated while awake). */
  monthlyUsd: number;
};

// Keep this ladder to account-supported plans. The 4 vCPU / 16 GB tier was
// verified by a successful resize of a customer's agent computer on 2026-10-28.
export const RUNTIME_PLANS: RuntimePlan[] = [
  { id: "nf-compute-100-2", vcpu: 1, memoryGb: 2, monthlyUsd: 24 },
  { id: "nf-compute-200", vcpu: 2, memoryGb: 4, monthlyUsd: 48 },
  { id: "nf-compute-200-8", vcpu: 2, memoryGb: 8, monthlyUsd: 72 },
  { id: "nf-compute-400", vcpu: 4, memoryGb: 8, monthlyUsd: 96 },
  { id: "nf-compute-400-16", vcpu: 4, memoryGb: 16, monthlyUsd: 144 },
];

export function runtimePlanById(id: string | null | undefined): RuntimePlan | null {
  if (!id) return null;
  return RUNTIME_PLANS.find((plan) => plan.id === id) ?? null;
}

/**
 * Volume sizes offered for upgrade. Block storage can only GROW — the cloud
 * host's volumes cannot shrink — so the UI offers only sizes above the current one.
 * The largest option is also the resize API's upper bound; it tops out at the
 * same 500 GB as the cloud allowance below.
 */
export const RUNTIME_STORAGE_OPTIONS_GB = [10, 20, 50, 100, 200, 500];

/** Approximate SSD block-storage price (the cloud host's published rate). */
export const RUNTIME_STORAGE_USD_PER_GB_MONTH = 0.3;

/**
 * Drive (file storage / R2) quota. A SOFT cap — object storage is
 * pay-as-you-go, so unlike the runtime volume it can shrink as well as grow
 * (never below current usage). Shown next to the runtime-volume meter and
 * changed from the same resize dialog.
 */
export const DRIVE_STORAGE_DEFAULT_GB = 50;
export const DRIVE_STORAGE_OPTIONS_GB = [50, 100, 200, 500];
