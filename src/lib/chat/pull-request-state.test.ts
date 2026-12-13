import assert from "node:assert/strict";
import test from "node:test";

import { isPullRequestState, pullRequestStateFromGithub } from "@/lib/chat/pull-request-state";

// The fields GitHub's REST answer for a pull request carries (and `gh api` prints).
test("GitHub's answer reads as the state the chat list shows", () => {
  assert.equal(pullRequestStateFromGithub({ state: "open", draft: false, merged: false, merged_at: null }), "open");
  assert.equal(pullRequestStateFromGithub({ state: "open", draft: true, merged: false, merged_at: null }), "draft");
  // A merged pull request is "closed" on GitHub too: merged decides first.
  assert.equal(pullRequestStateFromGithub({ state: "closed", draft: false, merged: true, merged_at: "2026-12-03T14:00:00Z" }), "merged");
  assert.equal(pullRequestStateFromGithub({ state: "closed", merged_at: "2026-12-03T14:00:00Z" }), "merged");
  assert.equal(pullRequestStateFromGithub({ state: "closed", draft: false, merged: false, merged_at: null }), "closed");
});

test("anything else is no state", () => {
  assert.equal(pullRequestStateFromGithub(null), null);
  assert.equal(pullRequestStateFromGithub("open"), null);
  assert.equal(pullRequestStateFromGithub({ message: "Not Found" }), null);
  assert.equal(pullRequestStateFromGithub({ state: "locked" }), null);
  assert.equal(isPullRequestState("merged"), true);
  assert.equal(isPullRequestState("MERGED"), false);
});
