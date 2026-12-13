import assert from "node:assert/strict";
import { bannedWords } from "./hosting-names.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { EDITION_ENV, LOCAL_EDITION_NOTE, editionContext, editionFromEnv } from "./edition.js";

const here = dirname(fileURLToPath(import.meta.url));
const skill = readFileSync(join(here, "..", "default-skills", "agent-os-platform", "SKILL.md"), "utf8");

test("only AGENT_OS_EDITION=local is a local edition", () => {
  assert.equal(EDITION_ENV, "AGENT_OS_EDITION");
  assert.equal(editionFromEnv("local"), "local");
  assert.equal(editionFromEnv(" Local "), "local");
  // A cloud computer sets nothing, and an unknown value is not a reason to
  // tell agents they are on someone's own computer.
  assert.equal(editionFromEnv(undefined), "cloud");
  assert.equal(editionFromEnv(""), "cloud");
  assert.equal(editionFromEnv("cloud"), "cloud");
  assert.equal(editionFromEnv("mac"), "cloud");
});

test("a cloud computer's agents get no edition line", () => {
  assert.equal(editionContext("cloud"), null);
});

test("a local edition's agents are told where they are and what that changes", () => {
  const context = editionContext("local");
  assert.ok(context);
  assert.match(context, /^Agent computer context:\n- edition: /);
  assert.match(context, /not Agent OS Cloud/);
  // The two things an ordinary reply gets wrong without it.
  assert.match(context, /call it Drive, never the cloud or cloud storage/);
  assert.match(context, /no other members/);
  // Surfaced text names neither the framework nor a provider, and says
  // "agent computer", never "runtime" or "workspace".
  assert.doesNotMatch(LOCAL_EDITION_NOTE, bannedWords("mastra", "runtime", "workspace", "funfo"));
});

test("the edition line points at a section the skill really has", () => {
  const named = /read "([^"]+)" in the `agent-os-platform` skill/.exec(LOCAL_EDITION_NOTE)?.[1];
  assert.equal(named, "On the person's own computer");
  assert.ok(skill.includes(`\n## ${named}\n`), "the skill has that heading");
  // And the section tells a cloud agent it does not apply to it.
  assert.match(skill, /With no such line, you are in\s+Agent OS Cloud/);
});
