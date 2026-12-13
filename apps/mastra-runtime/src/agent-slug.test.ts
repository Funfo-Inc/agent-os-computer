import assert from "node:assert/strict";
import { test } from "node:test";

import { newAgentSlugProblem } from "./agent-slug.js";
import { normalizeSecretKeySegment } from "./secrets.js";

test("a new slug with two hyphens in a row is refused", () => {
  assert.match(String(newAgentSlugProblem("browser--1a2b")), /two hyphens in a row/);
  assert.match(String(newAgentSlugProblem("a---b")), /two hyphens in a row/);
  assert.equal(newAgentSlugProblem("browser-1a2b"), null);
  assert.equal(newAgentSlugProblem("sana"), null);
});

test("slugs that pass never share a key name", () => {
  // The reason for the rule: these two fold to the same name.
  assert.equal(normalizeSecretKeySegment("browser-1a2b"), normalizeSecretKeySegment("browser--1a2b"));
  // Among slugs that pass, the folding is one to one.
  const slugs = ["a-b", "ab", "a-b-c", "a-bc", "ab-c", "a1-b", "a-1b"];
  for (const slug of slugs) assert.equal(newAgentSlugProblem(slug), null, slug);
  assert.equal(new Set(slugs.map(normalizeSecretKeySegment)).size, slugs.length);
});
