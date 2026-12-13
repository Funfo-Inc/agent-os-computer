import assert from "node:assert/strict";
import { test } from "node:test";

import { filterWorkspaces } from "@/components/workspace-switcher-search";

const computers = [
  { name: "Oak Agents", slug: "oak-agents" },
  { name: "Luna Agent HQ", slug: "luna-agent-hq" },
  { name: "ABC Group", slug: "abc-group" },
  { name: "Sakura.cafeエージェントHQ", slug: "sakura-cafe-agent-hq" },
];

const names = (list: { name: string }[]) => list.map((w) => w.name);

test("an empty or blank query keeps every agent computer, in order", () => {
  assert.deepEqual(names(filterWorkspaces(computers, "")), names(computers));
  assert.deepEqual(names(filterWorkspaces(computers, "   ")), names(computers));
});

test("matches the name or the slug, ignoring case", () => {
  assert.deepEqual(names(filterWorkspaces(computers, "oak")), ["Oak Agents"]);
  assert.deepEqual(names(filterWorkspaces(computers, "ABC-GROUP")), ["ABC Group"]);
  assert.deepEqual(names(filterWorkspaces(computers, "エージェント")), ["Sakura.cafeエージェントHQ"]);
});

test("every term must match, in any order", () => {
  assert.deepEqual(names(filterWorkspaces(computers, "hq luna")), ["Luna Agent HQ"]);
  assert.deepEqual(names(filterWorkspaces(computers, "luna oak")), []);
});

test("full-width input from a Japanese IME matches ASCII names", () => {
  assert.deepEqual(names(filterWorkspaces(computers, "ａｂｃ")), ["ABC Group"]);
});
