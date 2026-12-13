import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { isMembersChannel } from "./visibility";

/**
 * Two places decide who may read a group: the feed itself
 * (`resolveFeedChannelView`) and the transcript of an agent run a mention in
 * that group started (`resolveSurfaceSessionAccess`, added in #657). They ran
 * on separate copies of the same one-line rule.
 *
 * Today both copies agree, and every group in the fleet is public, so nothing
 * was exposed. The failure mode is a LATER schema change: whoever adds a third
 * visibility value updates the feed's copy, the feed hides the group — and the
 * forgotten copy still reads "not members, therefore world-readable" and serves
 * that group's agent transcripts to the whole workspace.
 */

test("a members group is restricted, a public group is not", () => {
  assert.equal(isMembersChannel({ visibility: "members" }), true);
  assert.equal(isMembersChannel({ visibility: "public" }), false);
});

test("an unrecognized visibility is not treated as members-only", () => {
  // Pinning the CURRENT semantics, so the follow-on question is unavoidable
  // when a value is added: `=== "members"` means anything new reads as public
  // here, and its own gate has to be written deliberately in this one place —
  // which is the whole reason the rule is shared rather than copied.
  assert.equal(isMembersChannel({ visibility: "private" }), false);
  assert.equal(isMembersChannel({ visibility: null }), false);
});

test("the run-transcript reader uses the shared rule, not its own copy", () => {
  const source = readFileSync("src/lib/chat/surface-session-access.ts", "utf8");
  assert.ok(
    source.includes('from "@/lib/feed/visibility"'),
    "surface-session-access.ts must import the shared audience rule",
  );
  assert.ok(
    !/visibility\s*[!=]==?\s*["']/.test(source),
    "surface-session-access.ts compares `visibility` directly — that is a second " +
      "copy of the group audience rule, and the two drifting means a private " +
      "group's agent transcript is served to the agent computer. Use isMembersChannel().",
  );
});
