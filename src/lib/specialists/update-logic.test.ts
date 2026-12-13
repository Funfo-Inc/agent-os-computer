import assert from "node:assert/strict";
import { test } from "node:test";

import { autoApplyPlan } from "./auto-update-logic";
import {
  buildSpecialistBaseline,
  compareSemver,
  computeSpecialistDiff,
  isSpecialistUpdateAvailable,
  specialistChangelogSince,
  specialistTemplateForAgentSlug,
} from "./templates";
import type { SpecialistTemplate } from "./types";

// A minimal template for diff tests. The diff is locale-aware via `copy`, so we
// give every locale the same content and drive assertions off `en`.
function makeTemplate(over: Partial<SpecialistTemplate> = {}): SpecialistTemplate {
  const copy = {
    name: "Payer",
    description: "Builds transfer files",
    instructions: "You build transfer files.",
  };
  return {
    slug: "zengin",
    version: "1.1.0",
    icon: "Landmark",
    category: "Payments",
    model: "openai/gpt-5.5",
    toolNames: ["zengin_ocr", "data_table"],
    copy: { en: copy, ja: copy, "zh-CN": copy },
    connections: [],
    provision: { kind: "instant" },
    ...over,
  } as SpecialistTemplate;
}

test("compareSemver is numeric, not lexical (1.10.0 > 1.9.0)", () => {
  assert.ok(compareSemver("1.10.0", "1.9.0") > 0);
  assert.ok(compareSemver("1.0.0", "1.0.1") < 0);
  assert.equal(compareSemver("2.1.0", "2.1.0"), 0);
  assert.ok(compareSemver("1.1", "1.0.5") > 0); // missing parts default to 0
});

test("isSpecialistUpdateAvailable: only when catalog is strictly newer", () => {
  assert.equal(isSpecialistUpdateAvailable("1.0.0", "1.1.0"), true);
  assert.equal(isSpecialistUpdateAvailable("1.1.0", "1.1.0"), false);
  assert.equal(isSpecialistUpdateAvailable("1.2.0", "1.1.0"), false); // ahead, no downgrade
  assert.equal(isSpecialistUpdateAvailable(null, "1.1.0"), false); // unstamped → backfill stamps it
  assert.equal(isSpecialistUpdateAvailable("1.0.0", null), false);
});

test("specialistChangelogSince: every entry newer than the install, newest first", () => {
  const changelog = [
    { version: "1.10.0", summary: "c" },
    { version: "1.9.0", summary: "b" },
    { version: "1.2.0", summary: "a" },
  ];
  // Two versions behind reads both lines, and 1.10.0 sorts above 1.9.0.
  assert.deepEqual(
    specialistChangelogSince({ changelog }, "1.2.0").map((e) => e.version),
    ["1.10.0", "1.9.0"],
  );
  assert.deepEqual(specialistChangelogSince({ changelog }, "1.10.0"), []);
  // An unstamped row has no version to compare with: the whole history.
  assert.equal(specialistChangelogSince({ changelog }, null).length, 3);
  assert.deepEqual(specialistChangelogSince({}, "1.0.0"), []);
});

// computeSpecialistDiff surfaces what an update WOULD change so the admin agent
// can present it in chat. There is NO baseline gating: the diff is informational.

test("diff: template's newly-shipped tool shows as toolsAdded", () => {
  const template = makeTemplate({ toolNames: ["zengin_ocr", "data_table"] });
  const diff = computeSpecialistDiff(
    template,
    { tool_names: ["zengin_ocr"], instructions: "You build transfer files." },
    "1.0.0",
    { toolNames: ["zengin_ocr"], skillNames: [] },
  );
  assert.deepEqual(diff.toolsAdded, ["data_table"]);
  assert.deepEqual(diff.toolsRemoved, []);
  assert.equal(diff.updateAvailable, true);
});

test("diff: template-retired tool the agent still has shows as toolsRemoved; user's own tool is not", () => {
  const template = makeTemplate({ toolNames: ["zengin_ocr"] });
  const diff = computeSpecialistDiff(
    template,
    { tool_names: ["zengin_ocr", "old_tool", "my_own_tool"] },
    "1.0.0",
    { toolNames: ["zengin_ocr", "old_tool"], skillNames: [] }, // old_tool was shipped, my_own_tool never
  );
  assert.deepEqual(diff.toolsRemoved, ["old_tool"]); // retired + still present
  assert.ok(!diff.toolsRemoved.includes("my_own_tool")); // user's own addition survives
});

test("diff: promptChanged + userCustomized flag when the agent edited a user-owned field", () => {
  const template = makeTemplate();
  const diff = computeSpecialistDiff(
    template,
    { tool_names: template.toolNames, instructions: "My own customized prompt." },
    "1.1.0",
    { instructions: "You build transfer files.", toolNames: template.toolNames, skillNames: [] },
  );
  assert.equal(diff.promptChanged, true); // differs from template's latest
  assert.ok(diff.userCustomized.includes("instructions")); // and differs from baseline → customized
  assert.equal(diff.updateAvailable, false); // same version
});

test("diff: changelog is trimmed to entries newer than the installed version", () => {
  const template = makeTemplate({
    version: "1.1.0",
    changelog: [
      { version: "1.1.0", summary: "consolidation" },
      { version: "1.0.0", summary: "initial" },
    ],
  });
  const diff = computeSpecialistDiff(template, { tool_names: template.toolNames }, "1.0.0", {});
  assert.deepEqual(
    diff.changelog.map((c) => c.version),
    ["1.1.0"],
  );
});

test("specialistTemplateForAgentSlug matches bare + per-member slugs", () => {
  assert.equal(specialistTemplateForAgentSlug("zengin")?.slug, "zengin");
  assert.equal(specialistTemplateForAgentSlug("zengin-503e9056")?.slug, "zengin");
  assert.equal(specialistTemplateForAgentSlug("leader")?.slug, undefined);
  assert.equal(specialistTemplateForAgentSlug("some-random-agent")?.slug, undefined);
});

// --- the baseline records what was INSTALLED, not the raw template id --------
//
// A workspace with a ChatGPT subscription seeds the `codex/*` twin of the
// template's `openai/*` model (`preferredSeedModel`). If the baseline keeps the
// unmapped id, the instance reads as model-customized from the moment it is
// installed — and because `autoApplyPlan` refuses a PARTIAL apply, that one
// wrong field blocks every future update to the whole agent, silently. Same
// reasoning the `name` field already encodes for per-member installs.

test("a codex-mapped install is not mistaken for a user-chosen model", () => {
  const template = makeTemplate({ model: "openai/gpt-5.5" });
  // What the install actually wrote, and what it must baseline.
  const baseline = { ...buildSpecialistBaseline(template, "en"), model: "codex/gpt-5.5" };
  const diff = computeSpecialistDiff(
    template,
    { model: "codex/gpt-5.5", tool_names: template.toolNames, instructions: template.copy.en.instructions,
      name: template.copy.en.name, description: template.copy.en.description },
    "1.0.0",
    baseline,
  );
  assert.ok(!diff.userCustomized.includes("model"), "mapped model must not read as customized");
  // ...so a new release can still be applied without a human in the loop.
  assert.notEqual(autoApplyPlan(diff), null);
});

test("a model the user actually changed still blocks the auto-apply", () => {
  const template = makeTemplate({ model: "openai/gpt-5.5" });
  const baseline = { ...buildSpecialistBaseline(template, "en"), model: "codex/gpt-5.5" };
  const diff = computeSpecialistDiff(
    template,
    { model: "codex/gpt-5.6-terra", tool_names: template.toolNames, instructions: template.copy.en.instructions,
      name: template.copy.en.name, description: template.copy.en.description },
    "1.0.0",
    baseline,
  );
  assert.ok(diff.userCustomized.includes("model"));
  // The flag is doing its job here: adopting the template model would throw
  // away a choice someone made deliberately.
  assert.equal(autoApplyPlan(diff), null);
});

// --- adopting a model must not move an agent off its subscription -----------
//
// The near-miss this guards: fixing the baseline (so `model` stops reading as
// user-customized) unblocked `autoApplyPlan` — and the plan it returned said
// `adoptModel: true`, because the diff compared the running `codex/*` model
// against the template's raw `openai/*` id. Applying that would have written
// the unmapped id and moved the agent onto the API key, on an update that only
// meant to ship a new prompt. The two fixes are a pair: the baseline records
// what was installed, and the diff compares against what the template SEEDS.

test("the seeded codex twin is not reported as a model change", () => {
  const template = makeTemplate({ model: "openai/gpt-5.6-terra" });
  const seeded = "codex/gpt-5.6-terra"; // what preferredSeedModel writes here
  const baseline = { ...buildSpecialistBaseline(template, "en"), model: seeded };
  const diff = computeSpecialistDiff(
    template,
    { model: seeded, tool_names: template.toolNames, instructions: template.copy.en.instructions,
      name: template.copy.en.name, description: template.copy.en.description },
    "1.0.0",
    baseline,
    "en",
    seeded,
  );
  assert.equal(diff.modelChanged, false, "an agent on the seeded twin has not changed its model");
  // Nothing to adopt — so an apply cannot rewrite the model at all.
  assert.equal(autoApplyPlan(diff)?.adoptModel, false);
});

test("without the seeded model the diff still reads the raw template id", () => {
  // The client-side preview has no tenant, so it omits `expectedModel` and
  // keeps the pre-existing (unmapped) reading — correct on a workspace with no
  // subscription, where the template model IS what runs.
  const template = makeTemplate({ model: "openai/gpt-5.6-terra" });
  const baseline = buildSpecialistBaseline(template, "en");
  const diff = computeSpecialistDiff(
    template,
    { model: "openai/gpt-5.6-terra", tool_names: template.toolNames,
      instructions: template.copy.en.instructions, name: template.copy.en.name,
      description: template.copy.en.description },
    "1.0.0",
    baseline,
  );
  assert.equal(diff.modelChanged, false);
});
