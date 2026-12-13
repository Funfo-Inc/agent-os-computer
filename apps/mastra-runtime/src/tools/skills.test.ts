import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AGENT_MANAGER_AUTO_SKILL_IDS,
  BASE_AUTO_SKILL_IDS,
  isAutoAttachedSkillId,
  MEMBERSHIP_AUTO_SKILL_IDS,
} from "../skill-editor";
import { unattachedSkillNextStep } from "./skills";

test("a skill no agent carries gets a next step naming both ways to attach it", () => {
  const note = unattachedSkillNextStep("invoice-parser", [], false);
  assert.ok(note, "expected a next step for an unattached skill");
  assert.match(note, /`invoice-parser`/);
  assert.match(note, /`self_update`/);
  assert.match(note, /`attach_skills`/);
  assert.match(note, /`agent_update`/);
  assert.match(note, /Skills tab/);
});

test("no next step once some agent carries the skill", () => {
  assert.equal(unattachedSkillNextStep("invoice-parser", ["sales-agent"], false), undefined);
});

test("no next step for a skill agents carry without skill_names", () => {
  assert.equal(unattachedSkillNextStep("agent-os-platform", [], true), undefined);
});

test("every base, Agent Manager and membership skill counts as auto-attached", () => {
  for (const id of [
    ...BASE_AUTO_SKILL_IDS,
    ...AGENT_MANAGER_AUTO_SKILL_IDS,
    ...MEMBERSHIP_AUTO_SKILL_IDS,
  ]) {
    assert.equal(isAutoAttachedSkillId(id), true, id);
  }
  // Legacy `skills/<id>` refs normalize to the same id.
  assert.equal(isAutoAttachedSkillId("skills/html-design"), true);
  assert.equal(isAutoAttachedSkillId("invoice-parser"), false);
  assert.equal(isAutoAttachedSkillId("skill-creator"), false);
});
