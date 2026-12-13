import assert from "node:assert/strict";
import { test } from "node:test";

import { projectIdFromWorkspacelessPath } from "./project-link";

const id = "9c66e6ea-7b65-41c1-87b9-a6312f4cfd7e";

test("a workspace-less project link names its project", () => {
  assert.equal(projectIdFromWorkspacelessPath(["projects", id, "pages", "pages", "deck.md"]), id);
  assert.equal(projectIdFromWorkspacelessPath(["projects", id.toUpperCase()]), id);
});

test("other module links and malformed ids name no project", () => {
  assert.equal(projectIdFromWorkspacelessPath(["projects"]), null);
  assert.equal(projectIdFromWorkspacelessPath(["projects", "all"]), null);
  assert.equal(projectIdFromWorkspacelessPath(["hq", id]), null);
  assert.equal(projectIdFromWorkspacelessPath([]), null);
});
