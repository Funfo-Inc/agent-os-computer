/**
 * Proposed customer prices, in USD per month, agreed in PR #1079 (§2).
 * Client-safe data for the landing page and future billing surfaces.
 * This catalog does not activate billing or enforce plan entitlements.
 * Provider costs in runtime/plans.ts are deliberately separate.
 */
export const BILLING_PLAN_IDS = ["starter", "team", "scale"] as const;
export type BillingPlanId = (typeof BILLING_PLAN_IDS)[number];

export type BillingPlan = {
  id: BillingPlanId;
  monthlyUsd: number;
  includedComputePlanId: ComputerPlanId;
  includedLocalGb: number;
  includedCloudGb: number;
  includedSeats: number;
  alwaysOnIncluded: boolean;
  /** Daily working-hours window, not a usage quota; null means always on. */
  maxAwakeHoursPerDay: number | null;
  stripeLookupKey: string;
};

// Customer computer sizes; tests keep their specifications aligned with runtime/plans.ts.
export const BILLING_COMPUTERS = [
  { id: "nf-compute-200", vcpu: 2, memoryGb: 4 },
  { id: "nf-compute-200-8", vcpu: 2, memoryGb: 8 },
  { id: "nf-compute-400", vcpu: 4, memoryGb: 8 },
  { id: "nf-compute-400-16", vcpu: 4, memoryGb: 16 },
] as const;
export type ComputerPlanId = (typeof BILLING_COMPUTERS)[number]["id"];

/** An upgrade costs the difference from the plan's included computer. */
export const COMPUTER_LIST_USD: Record<ComputerPlanId, number> = {
  "nf-compute-200": 100,
  "nf-compute-200-8": 150,
  "nf-compute-400": 200,
  "nf-compute-400-16": 300,
};

export const BILLING_PLANS: Record<BillingPlanId, BillingPlan> = {
  starter: {
    id: "starter", monthlyUsd: 50, includedComputePlanId: "nf-compute-200",
    includedLocalGb: 10, includedCloudGb: 50, includedSeats: 3,
    alwaysOnIncluded: false, maxAwakeHoursPerDay: 12,
    stripeLookupKey: "aos_starter_monthly",
  },
  team: {
    id: "team", monthlyUsd: 150, includedComputePlanId: "nf-compute-200-8",
    includedLocalGb: 20, includedCloudGb: 200, includedSeats: 5,
    alwaysOnIncluded: false, maxAwakeHoursPerDay: 14,
    stripeLookupKey: "aos_team_monthly",
  },
  scale: {
    id: "scale", monthlyUsd: 300, includedComputePlanId: "nf-compute-400",
    includedLocalGb: 50, includedCloudGb: 500, includedSeats: 10,
    alwaysOnIncluded: true, maxAwakeHoursPerDay: null,
    stripeLookupKey: "aos_scale_monthly",
  },
};

export const ADD_ONS = {
  seat: { monthlyUsd: 5, stripeLookupKey: "aos_seat_monthly" },
  localBlock: { gb: 10, monthlyUsd: 6, stripeLookupKey: "aos_local_10gb_monthly" },
  cloudBlock: { gb: 50, monthlyUsd: 3, stripeLookupKey: "aos_cloud_50gb_monthly" },
  alwaysOn: {
    monthlyUsd: 50, plans: ["starter", "team"],
    stripeLookupKey: "aos_always_on_monthly",
  },
} as const;

export function alwaysOnMonthlyUsd(planId: BillingPlanId): number {
  const plan = BILLING_PLANS[planId];
  return plan.monthlyUsd + (plan.alwaysOnIncluded ? 0 : ADD_ONS.alwaysOn.monthlyUsd);
}

/** null prevents offering a computer below the plan's included size. */
export function computeUpgradeMonthlyUsd(planId: BillingPlanId, targetId: ComputerPlanId): number | null {
  const included = BILLING_PLANS[planId].includedComputePlanId;
  const difference = COMPUTER_LIST_USD[targetId] - COMPUTER_LIST_USD[included];
  return difference < 0 ? null : difference;
}
