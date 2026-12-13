import assert from "node:assert/strict";
import { test } from "node:test";

import { isVisibleTeamAgent } from "./display-order";

// `isVisibleTeamAgent` decides which agents appear in a user's personal
// "Agent Members" sidebar list. Pure predicate — unit-test the rule directly.

test("my own agents are always visible", () => {
  assert.equal(
    isVisibleTeamAgent({ isOwner: true, ownerUserId: "me", runVisibility: "private", canRun: true }),
    true,
  );
});

test("unowned/legacy agents are shared with everyone", () => {
  assert.equal(isVisibleTeamAgent({ ownerUserId: null }), true);
  // not-yet-hydrated rows (no fields) default to visible rather than flashing away
  assert.equal(isVisibleTeamAgent({}), true);
});

test("public agents owned by others are visible", () => {
  assert.equal(
    isVisibleTeamAgent({ isOwner: false, ownerUserId: "someone-else", runVisibility: "public", canRun: true }),
    true,
  );
});

test("private agents owned by others are hidden unless granted", () => {
  // no grant → canRun false → hidden
  assert.equal(
    isVisibleTeamAgent({ isOwner: false, ownerUserId: "someone-else", runVisibility: "private", canRun: false }),
    false,
  );
  // explicit grant → canRun true → visible
  assert.equal(
    isVisibleTeamAgent({ isOwner: false, ownerUserId: "someone-else", runVisibility: "private", canRun: true }),
    true,
  );
});

test("admins-tier agents owned by others never leak in (even when canRun is role-broadened)", () => {
  assert.equal(
    isVisibleTeamAgent({ isOwner: false, ownerUserId: "someone-else", runVisibility: "admins", canRun: true }),
    false,
  );
});
