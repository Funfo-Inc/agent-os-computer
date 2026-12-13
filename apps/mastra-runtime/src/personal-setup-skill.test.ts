import assert from "node:assert/strict";
import { bannedWords } from "./hosting-names.js";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { autoSkillIdsForAgent } from "./skill-editor.js";

const here = dirname(fileURLToPath(import.meta.url));
const skillPath = resolve(here, "../default-skills/personal-setup/SKILL.md");

test("every Agent Manager, and only an Agent Manager, carries personal-setup", () => {
  assert.ok(autoSkillIdsForAgent("agent-manager-1a2b3c4d").includes("personal-setup"));
  // Members seeded before the rename keep their `assistant-<hash>` slug.
  assert.ok(autoSkillIdsForAgent("assistant-1a2b3c4d").includes("personal-setup"));
  for (const slug of ["administrator", "leader", "project-manager-1a2b3c4d", "sales"]) {
    assert.ok(!autoSkillIdsForAgent(slug).includes("personal-setup"), slug);
  }
});

test("the baked personal-setup skill is named for its id and keeps implementation names out", () => {
  const text = readFileSync(skillPath, "utf8");
  const frontmatter = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(frontmatter, "SKILL.md needs frontmatter");
  assert.match(frontmatter[1]!, /^name: personal-setup$/m);
  assert.match(frontmatter[1]!, /^description: ".+"$/m);
  assert.match(frontmatter[1]!, /^ {2}version: "\d+\.\d+\.\d+"$/m);
  // Agents read this: product names only (AGENTS.md → naming). "Workspace"
  // survives only as a vendor's name.
  const prose = text.replace(/Google\s+Workspace/g, "");
  assert.doesNotMatch(prose, bannedWords("mastra", "funfo", "\\bworkspace\\b", "\\bruntime\\b"));
});

// Both came from a live test: the model offered a restaurant owner's sample
// answer to someone who isn't one, and wrote a plan file. The sample-answer rule
// held in the retest. The plan-file rule alone did not: the seeded line that
// caused it had to come out of the prompt (retired-seed-lines.ts).
test("the setup chat asks without a sample answer and writes no plan file", () => {
  const text = readFileSync(skillPath, "utf8").replace(/\s+/g, " ");
  assert.match(text, /with no sample answer/);
  assert.match(text, /Don't write a plan, notes or summary file for it, even if your other instructions say to draft plans/);
});

// From the same retest: the Agent Manager proposed 「受信箱＆PRブリーフ」, a job
// with no name. `new-agent` is what every creation path follows.
test("new-agent tells the builder to give an agent a given name, not only a job", () => {
  const text = readFileSync(resolve(here, "../default-skills/new-agent/SKILL.md"), "utf8");
  assert.match(text, /^## Give it a name$/m);
  assert.match(text, /a job word plus one given name/);
});
