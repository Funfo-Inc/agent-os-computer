import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isProjectManagerSlug,
  splitDockRoster,
} from "@/components/projects/discussion-dock-roster";
import {
  agentManagerSlug,
  cloneSlugHint,
  legacyAgentManagerSlug,
  projectManagerSlug,
} from "@/lib/mastra/agent-slugs";
import { LEGACY_SHARED_PROJECT_MANAGER_SLUG } from "@/lib/mastra/default-agents";

const ME = "11111111-2222-3333-4444-555555555555";
const THEM = "99999999-8888-7777-6666-555555555555";

test("the slug pattern still matches the slugs the seed actually mints", () => {
  // `discussion-dock-roster.ts` restates the shape because `agent-slugs.ts`
  // pulls in `node:crypto` and can't be imported client-side. This is the
  // crosscheck.
  assert.equal(isProjectManagerSlug(projectManagerSlug(ME)), true);
  assert.equal(isProjectManagerSlug(projectManagerSlug(THEM)), true);
  assert.equal(isProjectManagerSlug(LEGACY_SHARED_PROJECT_MANAGER_SLUG), true);
});

test("an Agent Manager, a specialist, or a look-alike is not a Project Manager", () => {
  for (const slug of [
    agentManagerSlug(ME),
    legacyAgentManagerSlug(ME),
    "administrator",
    "yara",
    "project-manager-assistant",
    "my-project-manager-0f11a15c",
    "project-manager-0f11a15",
  ]) {
    assert.equal(isProjectManagerSlug(slug), false, slug);
  }
});

test("a clone of the Project Manager stands with the managers", () => {
  // `cloneSlugHint` flattens to the family base plus the cloner's hash, so a
  // member's own copy of the manager wears the same shape as the seed.
  assert.equal(isProjectManagerSlug(cloneSlugHint(projectManagerSlug(THEM), ME)), true);
});

test("the roster splits into managers and the rest, each in roster order", () => {
  const mine = projectManagerSlug(ME);
  const theirs = projectManagerSlug(THEM);
  const roster = splitDockRoster([
    { slug: "yara", name: "Yara" },
    { slug: mine, name: "Project Manager" },
    { slug: agentManagerSlug(ME), name: "Agent Manager" },
    { slug: theirs, name: "Project Manager" },
    { slug: "hiro", name: "Hiro" },
  ]);
  assert.deepEqual(
    roster.managers.map((agent) => agent.slug),
    [mine, theirs],
  );
  assert.deepEqual(
    roster.others.map((agent) => agent.slug),
    ["yara", agentManagerSlug(ME), "hiro"],
  );
});

test("an empty roster splits into two empty groups", () => {
  assert.deepEqual(splitDockRoster([]), { managers: [], others: [] });
});
