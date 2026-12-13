import assert from "node:assert/strict";
import { test } from "node:test";

import { agentRefFilter } from "./agent-ref";

test("a slug or an id becomes its own filter", () => {
  assert.equal(agentRefFilter("sana"), "slug.eq.sana");
  assert.equal(agentRefFilter("line-c639fcc9"), "slug.eq.line-c639fcc9");
  const id = "0b9f6d1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f";
  assert.equal(agentRefFilter(id), `slug.eq.${id},id.eq.${id}`);
});

test("anything that could carry filter syntax matches nothing", () => {
  for (const value of [
    "x,and(slug.eq.victim,instructions.like.*needle*)",
    "x,id.not.is.null",
    "a(b)",
    "a b",
    'a"b',
    "",
    "x".repeat(200),
  ]) {
    const filter = agentRefFilter(value);
    assert.equal(filter, "id.eq.00000000-0000-0000-0000-000000000000", value);
  }
});
