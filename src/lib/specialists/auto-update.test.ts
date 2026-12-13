import assert from "node:assert/strict";
import { test } from "node:test";

import {
  autoApplyPlan,
  baselineComplete,
  cliNeedsReinstall,
  imageRefSemver,
} from "./auto-update-logic";
import type { SpecialistDiff } from "./templates";

// The pure halves of the specialist auto-update sweep: eligibility (which
// instances are provably safe to auto-apply) and the image-version gate.
// The sweep's I/O half rides applySpecialistUpdate, which has its own tests.

function diff(overrides: Partial<SpecialistDiff> = {}): SpecialistDiff {
  return {
    slug: "freee",
    templateId: "freee",
    installedVersion: "1.0.0",
    latestVersion: "1.1.0",
    updateAvailable: true,
    provision: "instant",
    changelog: [],
    toolsAdded: [],
    toolsRemoved: [],
    skillsAdded: [],
    skillsRemoved: [],
    promptChanged: false,
    nameChanged: false,
    descriptionChanged: false,
    modelChanged: false,
    userCustomized: [],
    ...overrides,
  };
}

test("autoApplyPlan: clean instance with a prompt change adopts everything changed", () => {
  const plan = autoApplyPlan(
    diff({ promptChanged: true, modelChanged: true, toolsAdded: ["new_tool"] }),
  );
  assert.ok(plan);
  assert.equal(plan.adoptInstructions, true);
  assert.equal(plan.adoptModel, true);
  assert.equal(plan.adoptName, false);
  assert.deepEqual(plan.addTools, ["new_tool"]);
});

test("autoApplyPlan: customized changed field defers the WHOLE instance to manual", () => {
  // instructions changed by the template AND customized by the user — a
  // partial apply would clear the update badge while skipping the conflict.
  const plan = autoApplyPlan(
    diff({ promptChanged: true, toolsAdded: ["new_tool"], userCustomized: ["instructions"] }),
  );
  assert.equal(plan, null);
});

test("autoApplyPlan: customization on an UNCHANGED field does not block", () => {
  // The user renamed the agent, but this bump doesn't touch the name.
  const plan = autoApplyPlan(
    diff({ promptChanged: true, userCustomized: ["name"] }),
  );
  assert.ok(plan);
  assert.equal(plan.adoptInstructions, true);
  assert.equal(plan.adoptName, false);
});

test("autoApplyPlan: a CLI template takes copy-only bumps, never ones that add tools or skills", () => {
  // Name/prompt/description/model land through the same PATCH as an instant
  // template; a new tool or skill is install-stream work (reinstall).
  const copyOnly = autoApplyPlan(diff({ provision: "cli", nameChanged: true, promptChanged: true }));
  assert.ok(copyOnly);
  assert.equal(copyOnly.adoptName, true);
  assert.equal(copyOnly.adoptInstructions, true);
  assert.equal(autoApplyPlan(diff({ provision: "cli", toolsAdded: ["new_tool"] })), null);
  assert.equal(autoApplyPlan(diff({ provision: "cli", skillsAdded: ["new-skill"] })), null);
  assert.equal(cliNeedsReinstall(diff({ provision: "cli", skillsAdded: ["new-skill"] })), true);
  assert.equal(cliNeedsReinstall(diff({ provision: "instant", skillsAdded: ["new-skill"] })), false);
  // Its "retired" candidates are artifacts of the static template lists (the
  // install resolves extra ids live), so they are never removed automatically.
  const artifacts = autoApplyPlan(
    diff({ provision: "cli", nameChanged: true, skillsRemoved: ["lark-sheets"], toolsRemoved: ["x"] }),
  );
  assert.ok(artifacts);
  assert.deepEqual(artifacts.removeSkills, []);
  assert.deepEqual(artifacts.removeTools, []);
});

test("autoApplyPlan: an up-to-date instance is never auto-applied", () => {
  assert.equal(autoApplyPlan(diff({ updateAvailable: false })), null);
});

test("baselineComplete: legacy empty baselines read as unsafe", () => {
  assert.equal(baselineComplete({}), false);
  assert.equal(baselineComplete(null), false);
  assert.equal(baselineComplete({ instructions: "do the work", toolNames: [] }), true);
});

test("imageRefSemver: parses the tag's version prefix", () => {
  assert.equal(imageRefSemver("ghcr.io/o/mastra-runtime:0.6.11-15d2204"), "0.6.11");
  assert.equal(imageRefSemver("example/mastra-runtime:0.6.11"), "0.6.11");
  assert.equal(imageRefSemver("ghcr.io/o/r:latest"), null);
  assert.equal(imageRefSemver(null), null);
});
