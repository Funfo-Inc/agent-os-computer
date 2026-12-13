import assert from "node:assert/strict";
import { test } from "node:test";

import {
  agentManagerSlug,
  agentSlugFamilyBase,
  cloneSlugHint,
  isMemberManagerSlug,
  legacyAgentManagerSlug,
  projectManagerSlug,
  shortUserHash,
} from "./agent-slugs";

// Guards the clone-slug convention (src/lib/api/agent-clone.ts): fork slugs
// stay one `-<hash>` segment deep no matter how many generations back the
// family goes, because the hint is derived from the family base, not the
// immediate source slug.

test("agentSlugFamilyBase strips a single user-hash segment", () => {
  assert.equal(agentSlugFamilyBase("zengin-c639fcc9"), "zengin");
});

test("agentSlugFamilyBase strips chained user-hash segments", () => {
  assert.equal(agentSlugFamilyBase("zengin-c639fcc9-0f11a15c"), "zengin");
});

test("agentSlugFamilyBase strips a collision counter after a hash", () => {
  assert.equal(agentSlugFamilyBase("zengin-0f11a15c-2"), "zengin");
  assert.equal(agentSlugFamilyBase("zengin-c639fcc9-0f11a15c-12"), "zengin");
});

test("agentSlugFamilyBase leaves non-clone slugs alone", () => {
  assert.equal(agentSlugFamilyBase("zengin"), "zengin");
  // A bare numeric segment is NOT a counter unless it follows a hash segment —
  // a chosen name like `gpt-5` keeps its number.
  assert.equal(agentSlugFamilyBase("gpt-5"), "gpt-5");
  // Segments that aren't exactly 8 hex chars are part of the chosen name.
  assert.equal(agentSlugFamilyBase("sales-recon"), "sales-recon");
  assert.equal(agentSlugFamilyBase("agent-abc123"), "agent-abc123");
});

test("agentSlugFamilyBase never returns an empty base", () => {
  // A slug that is nothing but hash segments falls back to itself.
  assert.equal(agentSlugFamilyBase("c639fcc9"), "c639fcc9");
});

// Guards the delete exemption (src/app/api/agents/[agentId]/route.ts): the
// seeded Agent Manager / Project Manager pair has no schema flag, so this
// predicate is the only thing standing between them and a delete.

test("isMemberManagerSlug matches a member's seeded pair", () => {
  const userId = "0f11a15c-0000-4000-8000-000000000000";
  for (const slug of [
    agentManagerSlug(userId),
    legacyAgentManagerSlug(userId),
    projectManagerSlug(userId),
  ]) {
    assert.equal(isMemberManagerSlug(slug, userId), true, slug);
    // Recognized by shape too, for rows whose ownership was never stamped.
    assert.equal(isMemberManagerSlug(slug), true, slug);
  }
});

test("isMemberManagerSlug leaves ordinary agents alone", () => {
  const userId = "0f11a15c-0000-4000-8000-000000000000";
  for (const slug of ["zengin", "administrator", "leader", `zengin-${shortUserHash(userId)}`]) {
    assert.equal(isMemberManagerSlug(slug, userId), false, slug);
    assert.equal(isMemberManagerSlug(slug), false, slug);
  }
  // The retired workspace-wide Project Manager carries no user hash.
  assert.equal(isMemberManagerSlug("project-manager"), false);
});

test("isMemberManagerSlug with a known owner rejects another member's hash", () => {
  const mine = "0f11a15c-0000-4000-8000-000000000000";
  const theirs = "c639fcc9-0000-4000-8000-000000000000";
  // A clone of an agent named `assistant` lands on the legacy shape; checking
  // it against its own owner proves it isn't that owner's Agent Manager.
  assert.equal(isMemberManagerSlug(agentManagerSlug(theirs), mine), false);
  assert.equal(isMemberManagerSlug(cloneSlugHint("assistant", theirs), mine), false);
});

test("cloneSlugHint is flat and stable across fork generations", () => {
  const userId = "0f11a15c-0000-4000-8000-000000000000";
  const hash = shortUserHash(userId);
  const hint = cloneSlugHint("zengin", userId);
  assert.equal(hint, `zengin-${hash}`);
  // Forking a fork (even one carrying another user's hash) hints the same
  // family slug — no `-<hash>-<hash>` growth.
  assert.equal(cloneSlugHint("zengin-c639fcc9", userId), hint);
  assert.equal(cloneSlugHint(hint, userId), hint);
});
