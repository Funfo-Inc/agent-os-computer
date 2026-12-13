import assert from "node:assert/strict";
import { test } from "node:test";

import { browserUninstallPlanAction } from "./runtime-tools-browser-plan";

// Installing Browser can (opt-in) move the workspace to a bigger compute plan.
// Uninstalling must give back ONLY what the install took — a plan change is
// billed and restarts the container, so getting this wrong resizes someone's
// production runtime without being asked.

test("never touches the plan when this integration did not move it", () => {
  // The historical bug: uninstall unconditionally reset to the default plan, so
  // a workspace that had sized its own box and then removed Browser was
  // silently shrunk.
  assert.deepEqual(
    browserUninstallPlanAction({ deploymentPlan: "nf-compute-400" }),
    { action: "none" },
  );
  assert.deepEqual(
    browserUninstallPlanAction({ deploymentPlan: "nf-compute-400", browserPlanBump: null }),
    { action: "none" },
  );
});

test("restores the previous plan when ours is still in place", () => {
  assert.deepEqual(
    browserUninstallPlanAction({
      deploymentPlan: "nf-compute-400",
      browserPlanBump: { from: "nf-compute-200", to: "nf-compute-400" },
    }),
    { action: "restore", plan: "nf-compute-200" },
  );
});

test("defers to the owner when they have since chosen a different plan", () => {
  // Bumped 200 → 400, then the owner moved to 200-8 themselves. Their choice
  // wins; we only drop the stale claim, and without a resize.
  assert.deepEqual(
    browserUninstallPlanAction({
      deploymentPlan: "nf-compute-200-8",
      browserPlanBump: { from: "nf-compute-200", to: "nf-compute-400" },
    }),
    { action: "clear" },
  );
});

test("treats a malformed or half-written record as nothing owed", () => {
  // Rather than guess a plan to resize to. Every one of these must be inert.
  for (const bump of [
    { from: "nf-compute-200" },
    { to: "nf-compute-400" },
    { from: 200, to: 400 },
    {},
  ] as { from?: unknown; to?: unknown }[]) {
    assert.deepEqual(
      browserUninstallPlanAction({ deploymentPlan: "nf-compute-400", browserPlanBump: bump }),
      { action: "none" },
      `bump ${JSON.stringify(bump)} should be inert`,
    );
  }
});

test("an unknown current plan never triggers a resize", () => {
  // No recorded deploymentPlan means we cannot prove our bump is still in
  // place, so the safe move is to drop the claim, not to resize.
  assert.deepEqual(
    browserUninstallPlanAction({
      browserPlanBump: { from: "nf-compute-200", to: "nf-compute-400" },
    }),
    { action: "clear" },
  );
});
