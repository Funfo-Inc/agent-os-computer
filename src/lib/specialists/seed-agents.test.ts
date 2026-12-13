import assert from "node:assert/strict";
import { test } from "node:test";

import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { DEFAULT_SPECIALIST_MODEL, memberAgents } from "@/lib/mastra/default-agents";

import { autoApplyPlan, baselineAfterModelMigration } from "./auto-update-logic";
import {
  seedProvenanceColumns,
  seededSpecialistAgent,
  seededSpecialistTemplates,
  specialistUserSlug,
} from "./seed-agents";
import {
  BROWSER_AGENT_COPY,
  BROWSER_AGENT_TOOL_NAMES,
} from "./browser-copy";
import { computeSpecialistDiff, specialistTemplateForAgentSlug } from "./templates";

const USER = "11111111-1111-4111-8111-111111111111";
const LOCALES = SUPPORTED_LOCALES as readonly Locale[];

function ben() {
  const template = seededSpecialistTemplates().find((t) => t.slug === "browser");
  assert.ok(template, "Browser Ben must be a seeded specialist");
  return template;
}

test("Browser Ben is seeded with the template's own identity in each language", () => {
  for (const locale of LOCALES) {
    const agent = seededSpecialistAgent(ben(), USER, locale);
    assert.equal(agent.name, BROWSER_AGENT_COPY[locale].name);
    assert.equal(agent.instructions, BROWSER_AGENT_COPY[locale].instructions);
    assert.equal(agent.profile_html, BROWSER_AGENT_COPY[locale].profileHtml);
    assert.equal(agent.model, DEFAULT_SPECIALIST_MODEL);
    for (const tool of BROWSER_AGENT_TOOL_NAMES) {
      assert.ok(agent.tool_names.includes(tool), `${locale}: missing ${tool}`);
    }
  }
});

test("a seeded Ben uses the same per-member slug as an add from the Talent pool", () => {
  const { slug } = seededSpecialistAgent(ben(), USER);
  assert.equal(slug, specialistUserSlug(ben(), USER));
  assert.equal(specialistTemplateForAgentSlug(slug)?.slug, "browser");
});

test("Ben stays out of memberAgents, whose re-sync and onboarding checks are for managers", () => {
  const { slug } = seededSpecialistAgent(ben(), USER);
  assert.ok(!memberAgents(USER, "en").some((agent) => agent.slug === slug));
});

test("every provisioning row sets the provenance columns, since a bulk insert would NULL them", () => {
  assert.deepEqual(seedProvenanceColumns(undefined, "en", "openai/x"), {
    template_id: null,
    template_version: null,
    template_baseline: {},
  });
  const stamped = seedProvenanceColumns(ben(), "ja", "codex/x");
  assert.equal(stamped.template_id, "browser");
  assert.equal(stamped.template_version, ben().version);
  assert.equal((stamped.template_baseline as { model: string }).model, "codex/x");
});

test("a freshly seeded Ben reads as an uncustomized install on the current version", () => {
  for (const locale of LOCALES) {
    const agent = seededSpecialistAgent(ben(), USER, locale);
    const { template_baseline: baseline, template_version: version } = seedProvenanceColumns(
      ben(),
      locale,
      agent.model,
    );
    const diff = computeSpecialistDiff(ben(), agent, version, baseline, locale);
    assert.equal(diff.updateAvailable, false, locale);
    assert.deepEqual(diff.userCustomized, [], locale);
    assert.equal(diff.promptChanged, false, locale);
    assert.equal(diff.modelChanged, false, locale);
    assert.deepEqual(diff.toolsAdded, [], locale);
  }
});

test("connecting ChatGPT doesn't make a seeded Ben read as customized", () => {
  const seeded = seededSpecialistAgent(ben(), USER, "en");
  const { template_baseline: baseline } = seedProvenanceColumns(ben(), "en", seeded.model);
  const codex = "codex/gpt-6.1-terra";
  const moved = baselineAfterModelMigration(baseline, seeded.model, codex);
  assert.equal(moved?.model, codex);

  // A later bump that moves the template's model must still auto-apply.
  const diff = computeSpecialistDiff(
    ben(),
    { ...seeded, model: codex },
    "0.0.1",
    moved!,
    "en",
    "codex/some-newer-model",
  );
  assert.deepEqual(diff.userCustomized, []);
  assert.equal(diff.modelChanged, true);
  assert.ok(autoApplyPlan(diff)?.adoptModel);

  // Without the move, the same bump is parked on the manual flow.
  const stale = computeSpecialistDiff(
    ben(),
    { ...seeded, model: codex },
    "0.0.1",
    baseline,
    "en",
    "codex/some-newer-model",
  );
  assert.equal(autoApplyPlan(stale), null);
});

test("a model someone picked on purpose keeps reading as customized after the move", () => {
  const seeded = seededSpecialistAgent(ben(), USER, "en");
  const { template_baseline: baseline } = seedProvenanceColumns(ben(), "en", seeded.model);
  assert.equal(baselineAfterModelMigration(baseline, "openai/picked-by-hand", "codex/x"), null);
  assert.equal(baselineAfterModelMigration({}, seeded.model, "codex/x"), null);
});
