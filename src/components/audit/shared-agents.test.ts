import assert from "node:assert/strict";
import { test } from "node:test";

import type { Agent } from "@/components/shell/types";

import { splitSharedAgents } from "./shared-agents";

// The Inbox's "shared with you" lanes are pure data — unit-test them directly
// (no React/DOM).

const ME = "user-me";
const TEAMMATE = "user-teammate";

function agent(id: string, over: Partial<Agent> = {}): Agent {
  return {
    id,
    name: id,
    handle: id,
    status: "running",
    ownerUserId: TEAMMATE,
    isOwner: false,
    canRun: true,
    runVisibility: "public",
    resumeLatencyMs: 0,
    storageUsedGb: 0,
    storageCapGb: 0,
    burnPerHour: 0,
    costPerRun: 0,
    llmProvider: "openai/gpt-5.5",
    channels: [],
    skills: 0,
    ...over,
  };
}

test("a teammate's public agent the caller may run is shared with them", () => {
  const lanes = splitSharedAgents([agent("published")]);
  assert.deepEqual(lanes.shared.map((a) => a.id), ["published"]);
  assert.deepEqual(lanes.introduced, []);
});

test("an agent the caller cannot run is never advertised as shared", () => {
  // The workspace 管理者: run_visibility 'admins' collapses to "public" on the
  // client, so `canRun` is the only field that still knows it is off-limits.
  const lanes = splitSharedAgents([agent("administrator", { canRun: false })]);
  assert.deepEqual(lanes.shared, []);
  assert.deepEqual(lanes.introduced, []);
});

test("an introduction stays listed even though the caller cannot run it", () => {
  // Not being able to chat with it is the POINT of a blueprint invitation —
  // gating this lane on canRun would empty the section it exists for.
  const lanes = splitSharedAgents([
    agent("blueprint", { runVisibility: "private", cloneable: true, canRun: false }),
  ]);
  assert.deepEqual(lanes.introduced.map((a) => a.id), ["blueprint"]);
  assert.deepEqual(lanes.shared, []);
});

test("a private agent without blueprint sharing is in neither lane", () => {
  const lanes = splitSharedAgents([
    agent("locked", { runVisibility: "private", cloneable: false, canRun: false }),
  ]);
  assert.deepEqual(lanes.shared, []);
  assert.deepEqual(lanes.introduced, []);
});

test("the caller's own agents and ownerless seeds are not gifts", () => {
  const lanes = splitSharedAgents([
    agent("mine", { isOwner: true, ownerUserId: ME }),
    agent("seeded", { ownerUserId: null }),
    agent("api-copy", { kind: "serverless" }),
  ]);
  assert.deepEqual(lanes.shared, []);
  assert.deepEqual(lanes.introduced, []);
});

test("an undecorated payload keeps its rows rather than emptying the section", () => {
  // `canRun` is optional; a row that predates the decoration must not vanish.
  const lanes = splitSharedAgents([agent("legacy", { canRun: undefined })]);
  assert.deepEqual(lanes.shared.map((a) => a.id), ["legacy"]);
});
