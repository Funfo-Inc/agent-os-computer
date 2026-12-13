import assert from "node:assert/strict";
import { test } from "node:test";

import {
  memberProjectIds,
  ownProjectRole,
  visibleProjects,
  type ProjectMembershipRow,
} from "./project-visibility";

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";

function row(over: Partial<ProjectMembershipRow>): ProjectMembershipRow {
  return { project_id: "p1", member_kind: "user", user_id: ALICE, ...over };
}

// --- memberProjectIds ------------------------------------------------------

test("memberProjectIds collects the caller's own memberships", () => {
  const ids = memberProjectIds(
    [row({ project_id: "p1" }), row({ project_id: "p2" }), row({ project_id: "p1" })],
    ALICE,
  );
  assert.deepEqual([...ids].sort(), ["p1", "p2"]);
});

test("memberProjectIds ignores other users' rows", () => {
  const ids = memberProjectIds(
    [row({ project_id: "p1", user_id: BOB }), row({ project_id: "p2" })],
    ALICE,
  );
  assert.deepEqual([...ids], ["p2"]);
});

test("memberProjectIds ignores agent rows, even the caller's own agents", () => {
  // An agent membership is not a grant to the human who owns the agent — this
  // is the row kind that would otherwise leak a teammate's Project.
  const ids = memberProjectIds(
    [
      { project_id: "p1", member_kind: "agent", user_id: null },
      { project_id: "p2", member_kind: "agent", user_id: ALICE },
    ],
    ALICE,
  );
  assert.equal(ids.size, 0);
});

test("memberProjectIds tolerates null ids", () => {
  const ids = memberProjectIds(
    [row({ project_id: null }), row({ user_id: null }), row({ project_id: "p3" })],
    ALICE,
  );
  assert.deepEqual([...ids], ["p3"]);
});

// --- visibleProjects -------------------------------------------------------

const PROJECTS = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];

test("visibleProjects gives a user only their own projects, in order", () => {
  const visible = visibleProjects(PROJECTS, {
    memberProjectIds: new Set(["p3", "p1"]),
  });
  assert.deepEqual(visible.map((p) => p.id), ["p1", "p3"]);
});

test("visibleProjects hides everything from a member of no project", () => {
  // This includes workspace owners/admins — membership is the only grant (§5),
  // so there is no role that sees the whole tenant's Projects.
  const visible = visibleProjects(PROJECTS, { memberProjectIds: new Set() });
  assert.deepEqual(visible, []);
});

test("visibleProjects never mutates the input", () => {
  const input = [...PROJECTS];
  visibleProjects(input, { memberProjectIds: new Set(["p1", "p2", "p3"]) });
  assert.deepEqual(input.map((p) => p.id), ["p1", "p2", "p3"]);
});

// --- ownProjectRole --------------------------------------------------------
// What `GET /api/projects` runs each Project's joined membership rows through.

test("ownProjectRole returns the caller's role on a project they belong to", () => {
  assert.equal(ownProjectRole([{ ...row({}), role: "contributor" }], ALICE), "contributor");
});

test("ownProjectRole is null when only other people are members", () => {
  assert.equal(ownProjectRole([{ ...row({ user_id: BOB }), role: "owner" }], ALICE), null);
  assert.equal(ownProjectRole([], ALICE), null);
});

test("ownProjectRole is null for an agent row, even one carrying the caller's id", () => {
  assert.equal(
    ownProjectRole(
      [
        { project_id: "p1", member_kind: "agent", user_id: null, role: "contributor" },
        { project_id: "p1", member_kind: "agent", user_id: ALICE, role: "owner" },
      ],
      ALICE,
    ),
    null,
  );
});

test("ownProjectRole reads the caller's row, not the first row", () => {
  // What the list query returns if its filter on the caller is ever dropped:
  // the whole roster. The caller must still get their own role, and a
  // project they are not on must still be refused.
  const roster = [
    { ...row({ user_id: BOB }), role: "owner" },
    { project_id: "p1", member_kind: "agent", user_id: null, role: "contributor" },
    { ...row({}), role: "viewer" },
  ];
  assert.equal(ownProjectRole(roster, ALICE), "viewer");
  assert.equal(ownProjectRole(roster.slice(0, 2), ALICE), null);
});

test("ownProjectRole refuses a role it doesn't know", () => {
  assert.equal(ownProjectRole([{ ...row({}), role: "admin" }], ALICE), null);
  assert.equal(ownProjectRole([{ ...row({}), role: null }], ALICE), null);
});
