import assert from "node:assert/strict";
import { test } from "node:test";

import { parseChatSurface } from "./chat-surface";

test("only known surfaces are stamped on a turn", () => {
  assert.equal(parseChatSurface("projects-dock"), "projects-dock");
  assert.equal(parseChatSurface("specialist-setup"), "specialist-setup");
  assert.equal(parseChatSurface("tasks-dock"), "tasks-dock");
  assert.equal(parseChatSurface("Projects-Dock"), null);
  assert.equal(parseChatSurface("chat"), null);
  assert.equal(parseChatSurface(undefined), null);
  assert.equal(parseChatSurface({ surface: "projects-dock" }), null);
});
