import assert from "node:assert/strict";
import { test } from "node:test";

import { agentDeleteConfirmMatches, agentDeleteConfirmText } from "./delete-confirm";

test("the confirmation is the agent's name, or its handle when the name is blank", () => {
  assert.equal(agentDeleteConfirmText({ name: " 社内案件管理アシスタント ", handle: "@internal-deal-manager" }), "社内案件管理アシスタント");
  assert.equal(agentDeleteConfirmText({ name: "  ", handle: "@internal-deal-manager" }), "@internal-deal-manager");
});

test("only the agent's name unlocks the delete", () => {
  const name = "社内案件管理アシスタント";
  assert.equal(agentDeleteConfirmMatches(name, name), true);
  assert.equal(agentDeleteConfirmMatches(`  ${name} `, name), true);
  assert.equal(agentDeleteConfirmMatches("", name), false);
  assert.equal(agentDeleteConfirmMatches("社内案件管理", name), false);
  assert.equal(agentDeleteConfirmMatches("Sales Sam", "Sales Sam 2"), false);
});

test("full-width input from an IME still matches", () => {
  assert.equal(agentDeleteConfirmMatches("Ｓａｌｅｓ　Ｓａｍ", "Sales Sam"), true);
});

test("an empty expected text never matches", () => {
  assert.equal(agentDeleteConfirmMatches("", ""), false);
  assert.equal(agentDeleteConfirmMatches("  ", " "), false);
});
