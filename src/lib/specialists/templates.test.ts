import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  SPECIALIST_EMBLEM,
  SPECIALIST_HUE,
  SPECIALIST_LETTER,
  specialistMarkSvg,
} from "@/components/agent-art/blob";

import { DEFAULT_LOCALE } from "@/lib/i18n/locales";

import { autoApplyPlan } from "./auto-update-logic";
import {
  SPECIALIST_TEMPLATES,
  buildSpecialistBaseline,
  computeSpecialistDiff,
  isMemberSpecialistSlug,
} from "./templates";

// A specialist's identity (hub cards, profile-card hero marks) comes from the
// blob registries keyed by slug, and none of them are derived from the
// template list — so adding a template without them fails in different,
// unhelpful ways: `specialistMarkSvg` throws at module init for a missing
// hue, while a missing emblem/letter silently renders a blank-faced blob
// that no test or type would ever notice.

const SLUGS = SPECIALIST_TEMPLATES.map((t) => t.slug);

test("every specialist template has a pinned hue", () => {
  for (const slug of SLUGS) {
    assert.ok(SPECIALIST_HUE[slug] != null, `no SPECIALIST_HUE for "${slug}"`);
  }
});

test("every specialist template states its job — an emblem or a letter", () => {
  for (const slug of SLUGS) {
    assert.ok(
      SPECIALIST_EMBLEM[slug] || SPECIALIST_LETTER[slug],
      `no emblem or letter for "${slug}" — its mark would be a blank blob`,
    );
  }
});

test("every specialist mark renders self-contained SVG", () => {
  for (const slug of SLUGS) {
    const svg = specialistMarkSvg(slug);
    assert.ok(svg.startsWith("<svg"), `${slug}: mark must be inline SVG`);
    // Profile cards render under a no-network CSP and are checked for having
    // no http(s):// anywhere — the mark must not be what breaks that.
    assert.ok(!/https?:\/\//.test(svg), `${slug}: mark must carry no URLs`);
  }
});

test("specialist slugs are unique", () => {
  assert.equal(new Set(SLUGS).size, SLUGS.length, "duplicate specialist slug");
});

test("Talent pool introduction dates sort chronologically and can be displayed", () => {
  for (const { slug, introducedOn } of SPECIALIST_TEMPLATES) {
    assert.match(introducedOn, /^\d{4}-\d{2}-\d{2}$/, slug);
    assert.equal(new Date(introducedOn).toISOString().slice(0, 10), introducedOn, slug);
  }
});

test("legacy slugs are unique and never shadow a live template", () => {
  // `getSpecialistTemplate` resolves a retired slug to the template that
  // replaced it, so a legacy slug claimed twice — or reused as a live slug —
  // would silently route installed instances to the wrong specialist.
  const legacy = SPECIALIST_TEMPLATES.flatMap((t) => t.legacySlugs ?? []);
  assert.equal(new Set(legacy).size, legacy.length, "duplicate legacy slug");
  for (const slug of legacy) {
    assert.ok(
      !SLUGS.includes(slug),
      `"${slug}" is both a live template slug and a legacy alias`,
    );
  }
});


// --- naming -------------------------------------------------------------------
//
// A specialist's persona IS its name ("Zapier Zoe" / "Zapier ゆず"), and every
// member's install carries the template name verbatim — no owner prefix.
// Everything downstream compares names to decide whether the USER renamed
// their agent, so the bare template name has to be what the diff expects —
// otherwise every install reads as customized and is parked off the
// auto-update lane forever.

const TEMPLATE = SPECIALIST_TEMPLATES[0]!;

/** An installed instance exactly as `ensureSpecialistAgent` would write it. */
function installedRow(locale = DEFAULT_LOCALE) {
  const copy = TEMPLATE.copy[locale] ?? TEMPLATE.copy[DEFAULT_LOCALE]!;
  return {
    tool_names: TEMPLATE.toolNames,
    skill_names: TEMPLATE.skillNames ?? [],
    instructions: copy.instructions,
    name: copy.name,
    description: copy.description,
    model: TEMPLATE.model,
  };
}

test("an install carries the template's own name and is not mistaken for a rename", () => {
  const copy = TEMPLATE.copy[DEFAULT_LOCALE]!;
  const baseline = buildSpecialistBaseline(TEMPLATE, DEFAULT_LOCALE);
  assert.equal(baseline.name, copy.name, "the baseline is the bare template name");
  const diff = computeSpecialistDiff(
    TEMPLATE,
    installedRow(),
    TEMPLATE.version,
    baseline,
    DEFAULT_LOCALE,
  );
  assert.equal(diff.nameChanged, false);
  assert.deepEqual(diff.userCustomized, []);
});

test("an install still auto-updates", () => {
  // The regression this pair exists for: `autoApplyPlan` returns null for any
  // changed field the user customized, so a name that always reads as
  // customized would freeze the instance on the manual flow.
  const older = "0.0.1";
  const baseline = buildSpecialistBaseline(TEMPLATE, DEFAULT_LOCALE);
  const diff = computeSpecialistDiff(TEMPLATE, installedRow(), older, baseline, DEFAULT_LOCALE);
  assert.equal(diff.updateAvailable, true, "fixture should have an update pending");
  assert.ok(autoApplyPlan(diff), "a clean instance was refused auto-update");
});

test("a member who really renames their agent is still flagged", () => {
  const baseline = buildSpecialistBaseline(TEMPLATE, DEFAULT_LOCALE);
  const renamed = { ...installedRow(), name: "My accounting bot" };
  const diff = computeSpecialistDiff(TEMPLATE, renamed, TEMPLATE.version, baseline, DEFAULT_LOCALE);
  assert.equal(diff.nameChanged, true);
  assert.ok(diff.userCustomized.includes("name"), "a real rename must still be protected");
});

test("a persona rename ships to an instance that kept the shipped name", () => {
  // The 2026-09-03 bump: the row still carries the OLD shipped name (its
  // baseline agrees), so the diff reads it as a template change, not a
  // member's rename, and the sweep adopts the persona.
  const baseline = { ...buildSpecialistBaseline(TEMPLATE, DEFAULT_LOCALE), name: "Wei's freee Specialist" };
  const row = { ...installedRow(), name: "Wei's freee Specialist" };
  const diff = computeSpecialistDiff(TEMPLATE, row, "0.0.1", baseline, DEFAULT_LOCALE);
  assert.equal(diff.nameChanged, true);
  assert.ok(!diff.userCustomized.includes("name"));
  assert.equal(autoApplyPlan(diff)?.adoptName, true);
});

test("a shared agent computer instance is never treated as somebody's own copy", () => {
  // `stampSpecialistOwner` puts the workspace CREATOR in `owner_user_id` for a
  // legacy workspace-scoped install, so owner-column-only logic would name the
  // agent the whole workspace runs after one person. The slug is the real
  // signal: bare template slug (or a renamed-away-from one) = shared.
  const renamed = SPECIALIST_TEMPLATES.find((t) => (t.legacySlugs ?? []).length > 0);
  for (const template of SPECIALIST_TEMPLATES) {
    assert.equal(
      isMemberSpecialistSlug(template, template.slug),
      false,
      `${template.slug}: the bare slug is the shared install`,
    );
    assert.equal(
      isMemberSpecialistSlug(template, `${template.slug}-c639fcc9`),
      true,
      `${template.slug}: a hashed slug is a member's own copy`,
    );
  }
  assert.ok(renamed, "expected at least one renamed template to cover legacySlugs");
  for (const legacy of renamed.legacySlugs ?? []) {
    assert.equal(
      isMemberSpecialistSlug(renamed, legacy),
      false,
      `${legacy}: a shared install under the old slug is still shared`,
    );
    assert.equal(isMemberSpecialistSlug(renamed, `${legacy}-c639fcc9`), true);
  }
});

test("every specialist logo is a file under public/logo", () => {
  // The hub renders `logo` straight into an <img src>, so a typo here is a
  // broken image on the card for everyone, caught by nothing else.
  for (const template of SPECIALIST_TEMPLATES) {
    if (!template.logo) continue;
    assert.ok(template.logo.startsWith("/logo/"), `${template.slug}: logo must live under /logo/`);
    assert.ok(
      existsSync(path.join(process.cwd(), "public", template.logo)),
      `${template.slug}: ${template.logo} is missing from public/`,
    );
  }
});
