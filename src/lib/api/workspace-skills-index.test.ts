import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_SKILL_IDS,
  RETIRED_SKILL_IDS,
  diffWorkspaceSkillIndex,
  inferredSkillSource,
  parseRuntimeSkillList,
  type WorkspaceSkillIndexRowLite,
} from "@/lib/api/workspace-skills-index";

const row = (
  skillId: string,
  overrides: Partial<WorkspaceSkillIndexRowLite> = {},
): WorkspaceSkillIndexRowLite => ({
  skill_id: skillId,
  name: skillId,
  description: null,
  source: "unknown",
  is_default: false,
  active_version_number: 1,
  version_count: 1,
  ...overrides,
});

test("parseRuntimeSkillList keeps valid entries and drops junk", () => {
  const parsed = parseRuntimeSkillList([
    { id: "sales-reconciliation", name: "sales-reconciliation", versionCount: 3 },
    { id: "", name: "empty id" },
    { name: "no id" },
    null,
    "not an object",
    { id: "minimal" },
  ]);
  assert.deepEqual(
    parsed.map((s) => s.id),
    ["sales-reconciliation", "minimal"],
  );
  assert.equal(parsed[0].versionCount, 3);
  assert.equal(parsed[1].name, null);
  assert.deepEqual(parseRuntimeSkillList(undefined), []);
  assert.deepEqual(parseRuntimeSkillList({ skills: [] }), []);
});

test("diff: fresh tenant — everything missing, nothing stale", () => {
  const runtime = parseRuntimeSkillList([{ id: "a" }, { id: "b" }]);
  const { missing, stale, drifted } = diffWorkspaceSkillIndex(runtime, []);
  assert.deepEqual(missing.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(stale, []);
  assert.deepEqual(drifted, []);
});

test("diff: deleted skill goes stale, matching rows stay quiet", () => {
  const runtime = parseRuntimeSkillList([
    { id: "keep", name: "keep", activeVersionNumber: 1, versionCount: 1 },
  ]);
  const { missing, stale, drifted } = diffWorkspaceSkillIndex(runtime, [
    row("keep"),
    row("gone"),
  ]);
  assert.deepEqual(missing, []);
  assert.deepEqual(stale, ["gone"]);
  assert.deepEqual(drifted, []);
});

test("diff: metadata drift is detected field by field", () => {
  const runtime = parseRuntimeSkillList([
    { id: "renamed", name: "new name", activeVersionNumber: 1, versionCount: 1 },
    { id: "versioned", name: "versioned", activeVersionNumber: 4, versionCount: 4 },
    { id: "same", name: "same", activeVersionNumber: 1, versionCount: 1 },
  ]);
  const { drifted } = diffWorkspaceSkillIndex(runtime, [
    row("renamed", { name: "old name" }),
    row("versioned", { name: "versioned" }),
    row("same", { name: "same" }),
  ]);
  assert.deepEqual(drifted.map((s) => s.id), ["renamed", "versioned"]);
});

test("diff: missing runtime fields compare as empty/null, not as drift", () => {
  const runtime = parseRuntimeSkillList([{ id: "bare" }]);
  const { drifted } = diffWorkspaceSkillIndex(runtime, [
    row("bare", { name: "", active_version_number: null, version_count: null }),
  ]);
  assert.deepEqual(drifted, []);
});

test("diff: a guessed row upgrades when its id later becomes explainable", () => {
  // The exact project-authoring case: the row was written as `unknown` while
  // the skill only existed in the runtime image, then the id joined
  // DEFAULT_SKILL_IDS — the next reconcile must heal the verdict, not keep
  // repeating the old guess.
  const runtime = parseRuntimeSkillList([
    { id: "project-authoring", name: "project-authoring", activeVersionNumber: 1, versionCount: 1 },
    { id: "lark-base", name: "lark-base", activeVersionNumber: 1, versionCount: 1 },
    { id: "still-mystery", name: "still-mystery", activeVersionNumber: 1, versionCount: 1 },
  ]);
  const { reclassified } = diffWorkspaceSkillIndex(runtime, [
    row("project-authoring"),
    row("lark-base"),
    row("still-mystery"),
  ]);
  assert.deepEqual(reclassified, [
    { skillId: "project-authoring", source: "default", isDefault: true },
    { skillId: "lark-base", source: "import", isDefault: false },
  ]);
});

test("diff: witnessed provenance is never reclassified", () => {
  const runtime = parseRuntimeSkillList([
    { id: "nyukin-report", name: "nyukin-report", activeVersionNumber: 1, versionCount: 1 },
  ]);
  const { reclassified } = diffWorkspaceSkillIndex(runtime, [
    row("nyukin-report", { source: "chat" }),
  ]);
  assert.deepEqual(reclassified, []);
});

test("diff: a deleted skill's row is not reclassified on its way out", () => {
  const { reclassified, stale } = diffWorkspaceSkillIndex([], [row("project-authoring")]);
  assert.deepEqual(stale, ["project-authoring"]);
  assert.deepEqual(reclassified, []);
});

test("default-skill ids include the seeded skill-creator", () => {
  // The reconciler stamps these as source='default'; skill-creator must be
  // in the set or the seeded playbook shows up as provenance-unknown.
  assert.equal(DEFAULT_SKILL_IDS.has("skill-creator"), true);
});

test("DEFAULT_SKILL_IDS matches the runtime's baked default-skills directory", () => {
  // This list is a control-plane copy of a runtime-image directory, so it goes
  // stale silently: a default skill ships, nobody updates the set, and every
  // tenant's copy renders as authorless instead of "Built-in skill". Reading
  // the directory is the only check that actually notices.
  const dir = fileURLToPath(
    new URL("../../../apps/mastra-runtime/default-skills", import.meta.url),
  );
  const onDisk = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual([...DEFAULT_SKILL_IDS].sort(), onDisk);
});

test("skill families a CLI tool installs are attributed to the tool, not to nobody", () => {
  assert.equal(inferredSkillSource("lark-base"), "import");
  assert.equal(inferredSkillSource("gws-gmail-triage"), "import");
  // Baked defaults outrank the prefix rule, and everything else stays unknown
  // until something reports real provenance.
  assert.equal(inferredSkillSource("skill-creator"), "default");
  assert.equal(inferredSkillSource("project-management"), "default");
  assert.equal(inferredSkillSource("nyukin-report"), "unknown");
});

test("RETIRED_SKILL_IDS matches the runtime's retired default skills", () => {
  // Same drift guard as the default list above: the runtime owns the list, and
  // a skill retired there without being added here would still be offered in
  // the composer's `$` menu and on the agent's profile.
  const source = readFileSync(
    fileURLToPath(
      new URL("../../../apps/mastra-runtime/src/skill-bootstrap.ts", import.meta.url),
    ),
    "utf8",
  );
  const list = /RETIRED_DEFAULT_SKILL_IDS: readonly string\[\] = \[([^\]]*)\]/.exec(source);
  assert.ok(list, "RETIRED_DEFAULT_SKILL_IDS not found in skill-bootstrap.ts");
  const retired = [...list[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
  assert.ok(retired.length > 0);
  assert.deepEqual([...RETIRED_SKILL_IDS].sort(), retired);
  // A retired id is never reused for a live default skill.
  assert.deepEqual(
    retired.filter((id) => DEFAULT_SKILL_IDS.has(id)),
    [],
  );
});
