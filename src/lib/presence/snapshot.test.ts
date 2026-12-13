import assert from "node:assert/strict";
import { test } from "node:test";

import {
  departedMemberIds,
  memberPresenceStatus,
  parseMemberPresenceSnapshot,
  resolveMemberPresenceView,
  type MemberPresenceSnapshot,
} from "./snapshot";

const SNAPSHOT: MemberPresenceSnapshot = {
  enabled: true,
  members: [
    { userId: "a", online: true },
    { userId: "b", online: false },
  ],
};

const HEALTHY = {
  active: true,
  blocked: false,
  snapshot: SNAPSHOT,
  fresh: true,
  failing: false,
  offline: false,
};

test("a fresh successful read gives online and offline", () => {
  const view = resolveMemberPresenceView(HEALTHY);
  assert.equal(memberPresenceStatus(view, "a"), "online");
  assert.equal(memberPresenceStatus(view, "b"), "offline");
});

test("an empty successful snapshot is a real answer, not unavailable", () => {
  const view = resolveMemberPresenceView({ ...HEALTHY, snapshot: { enabled: true, members: [] } });
  assert.equal(view.kind, "ready");
});

test("loading, failures, offline and stale snapshots are unknown — never offline", () => {
  const cases = [
    { snapshot: undefined },
    { failing: true },
    { offline: true },
    { fresh: false },
  ];
  for (const patch of cases) {
    const view = resolveMemberPresenceView({ ...HEALTHY, ...patch });
    assert.equal(view.kind, "unknown", JSON.stringify(patch));
    assert.equal(memberPresenceStatus(view, "a"), "unknown");
    assert.equal(memberPresenceStatus(view, "b"), "unknown");
  }
});

test("disabled, inactive, or refused scopes render no presence at all", () => {
  for (const patch of [
    { active: false },
    { blocked: true },
    { snapshot: { enabled: false } as const },
  ]) {
    const view = resolveMemberPresenceView({ ...HEALTHY, ...patch });
    assert.equal(view.kind, "off", JSON.stringify(patch));
    assert.equal(memberPresenceStatus(view, "a"), null);
  }
});

test("the Unassigned lane and unlisted members get no status", () => {
  const view = resolveMemberPresenceView(HEALTHY);
  assert.equal(memberPresenceStatus(view, null), null);
  // Not listed = unknown eligibility (embed viewer, membership just changed):
  // never inferred offline.
  assert.equal(memberPresenceStatus(view, "embed-visitor"), null);
  // Even while unknown, the Unassigned lane stays label-free.
  assert.equal(memberPresenceStatus(resolveMemberPresenceView({ ...HEALTHY, fresh: false }), null), null);
});

test("the wire shape is validated; malformed bodies throw so they read as unknown", () => {
  assert.deepEqual(parseMemberPresenceSnapshot({ enabled: false }), { enabled: false });
  assert.deepEqual(
    parseMemberPresenceSnapshot({ enabled: true, members: [{ userId: "a", online: true }] }),
    { enabled: true, members: [{ userId: "a", online: true }] },
  );
  for (const bad of [
    null,
    "nope",
    { enabled: true },
    { members: [] },
    { enabled: true, members: [{ userId: "a", online: "yes" }] },
    { enabled: true, members: [{ online: true }] },
  ]) {
    assert.throws(() => parseMemberPresenceSnapshot(bad), JSON.stringify(bad));
  }
});

test("only members who DROP out of the snapshot count as departed", () => {
  assert.deepEqual(departedMemberIds(new Set(["a", "b"]), new Set(["a"])), ["b"]);
  assert.deepEqual(departedMemberIds(new Set(["a"]), new Set(["a", "c"])), []);
  assert.deepEqual(departedMemberIds(new Set(), new Set(["a"])), []);
});
