import assert from "node:assert/strict";
import { test } from "node:test";

import { GITHUB_SCOPE_SETS, isGithubScopeSet, isSelectedRepositoriesPreset } from "./github-scope";

// The preset ids are the `scope` the connect POST carries and the names the
// lane handler accepts — pin them so a rename on one side fails here.

test("the three presets are the only recognised scope sets", () => {
  assert.deepEqual([...GITHUB_SCOPE_SETS], ["repo", "read", "write"]);
  assert.ok(isGithubScopeSet("repo"));
  assert.ok(isGithubScopeSet("read"));
  assert.ok(isGithubScopeSet("write"));
  assert.equal(isGithubScopeSet("admin"), false);
  assert.equal(isGithubScopeSet(undefined), false);
});

test("only the GitHub App presets are limited to the repositories picked on GitHub", () => {
  assert.equal(isSelectedRepositoriesPreset("repo"), false);
  assert.equal(isSelectedRepositoriesPreset("read"), true);
  assert.equal(isSelectedRepositoriesPreset("write"), true);
});
