import assert from "node:assert/strict";
import { test } from "node:test";

import { filterSpecialistRecipes, type SpecialistRecipe } from "./specialist-recipes.js";

const recipe = (over: Partial<SpecialistRecipe>): SpecialistRecipe => ({
  id: "x",
  name: "X",
  category: "Other",
  summary: "",
  tools: [],
  skills: [],
  lanes: [],
  mcp: [],
  integration: null,
  secrets: [],
  ...over,
});

const RECIPES = [
  recipe({
    id: "gws",
    name: "Workspace Wendy",
    category: "Productivity",
    summary: "Works across Gmail, Calendar and Drive.",
    tools: ["gws_pull_token"],
    skills: ["gws-gmail", "gws-calendar"],
    lanes: [{ lane: "gws" }],
    integration: { key: "gws-cli", label: "Google Workspace CLI", binary: "gws" },
  }),
  recipe({ id: "github", name: "GitHub Gus", summary: "Issues and pull requests.", lanes: [{ lane: "github" }] }),
];

test("a need matches by summary, skills, lanes or integration", () => {
  assert.deepEqual(filterSpecialistRecipes(RECIPES, "gmail").map((r) => r.id), ["gws"]);
  assert.deepEqual(filterSpecialistRecipes(RECIPES, "GitHub").map((r) => r.id), ["github"]);
  assert.deepEqual(filterSpecialistRecipes(RECIPES, "workspace cli").map((r) => r.id), ["gws"]);
});

test("a need in another language matches the localized names", () => {
  const withAliases = [recipe({ id: "receptionist", name: "Receptionist Rosa", aliases: ["受付 Rosa"] })];
  assert.deepEqual(filterSpecialistRecipes(withAliases, "受付").map((r) => r.id), ["receptionist"]);
});

test("every word must match, and no need returns everything", () => {
  assert.deepEqual(filterSpecialistRecipes(RECIPES, "gmail github"), []);
  assert.equal(filterSpecialistRecipes(RECIPES, undefined).length, 2);
  assert.equal(filterSpecialistRecipes(RECIPES, "   ").length, 2);
});

test("a service with no specialist matches nothing (the lanes cover it)", () => {
  assert.deepEqual(filterSpecialistRecipes(RECIPES, "slack"), []);
});
