import assert from "node:assert/strict";
import { test } from "node:test";

import type { Agent } from "@/components/shell/types";

import { laneAgentsForMember, orgChartAgentsForViewer } from "./lane-agents";

// Lane membership is pure data — unit-test it directly (no React/DOM).

const ALICE = "user-alice";
const BOB = "user-bob";
const KNOWN = new Set([ALICE, BOB]);

function agent(id: string, owner: string | null, over: Partial<Agent> = {}): Agent {
  return {
    id,
    name: id,
    handle: id,
    status: "running",
    ownerUserId: owner,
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

test("a member's own agents fill their lane and are never marked shared", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("mine-b", ALICE), agent("mine-a", ALICE), agent("theirs", BOB)],
    recentUsersBySlug: {},
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [
      ["mine-a", false],
      ["mine-b", false],
    ],
  );
});

test("an agent owned by a teammate and recently run shows up as a shared card", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("mine", ALICE), agent("theirs", BOB)],
    recentUsersBySlug: { theirs: [BOB, ALICE] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [
      ["mine", false],
      ["theirs", true],
    ],
    "owned cards sort ahead of borrowed ones",
  );
});

test("a grant borrows a card immediately — before the member has ever run it", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("secret", BOB, { runVisibility: "private" })],
    recentUsersBySlug: { secret: [BOB] },
    grantedUsersBySlug: { secret: [ALICE] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [["secret", true]],
  );
});

test("an agent computer-wide agent only borrows where it is actually used", () => {
  const agents = [agent("everyones", BOB, { runVisibility: "public", canRun: true })];
  const unused = laneAgentsForMember({
    memberUserId: ALICE,
    agents,
    recentUsersBySlug: { everyones: [BOB] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(unused, [], "access-for-all must not clone into every lane");

  const used = laneAgentsForMember({
    memberUserId: ALICE,
    agents,
    recentUsersBySlug: { everyones: [BOB, ALICE] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    used.map((a) => [a.id, a.shared]),
    [["everyones", true]],
  );
});

test("a grant to the owner themselves never duplicates their own card", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("mine", ALICE)],
    grantedUsersBySlug: { mine: [ALICE] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [["mine", false]],
  );
});

test("running your own agent never duplicates it as a shared card", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("mine", ALICE)],
    recentUsersBySlug: { mine: [ALICE] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [["mine", false]],
  );
});

test("the unassigned lane takes owner-less agents and orphans, and borrows nothing", () => {
  const orphan = agent("orphan", "user-departed");
  const lane = laneAgentsForMember({
    memberUserId: null,
    agents: [agent("nobody", null), orphan, agent("mine", ALICE)],
    recentUsersBySlug: { mine: [ALICE, BOB] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [
      ["nobody", false],
      ["orphan", false],
    ],
  );
});

test("an agent whose owner left the agent computer is not borrowed (no owner to attribute it to)", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("orphan", "user-departed")],
    recentUsersBySlug: { orphan: [ALICE] },
    grantedUsersBySlug: { orphan: [ALICE] },
    knownOwners: KNOWN,
  });
  assert.deepEqual(lane, [], "it stays a single card in the unassigned lane");
});

test("missing sharing data (still loading) yields owned cards only", () => {
  const lane = laneAgentsForMember({
    memberUserId: ALICE,
    agents: [agent("mine", ALICE), agent("theirs", BOB)],
    knownOwners: KNOWN,
  });
  assert.deepEqual(
    lane.map((a) => [a.id, a.shared]),
    [["mine", false]],
  );
});

test("the 管理者 is left off the chart for a viewer who can't run it, under either slug", () => {
  const chart = orgChartAgentsForViewer([
    agent("administrator", ALICE, { canRun: false }),
    agent("leader", ALICE, { canRun: false }),
    agent("mine", BOB),
  ]);
  assert.deepEqual(chart.map((a) => a.id), ["mine"]);
});

test("the 管理者 stays on the chart for a viewer who can run it", () => {
  const chart = orgChartAgentsForViewer([
    agent("administrator", ALICE, { canRun: true }),
    agent("leader", ALICE),
  ]);
  assert.deepEqual(chart.map((a) => a.id), ["administrator", "leader"]);
});

test("other agents the viewer can't run stay on the chart", () => {
  const chart = orgChartAgentsForViewer([
    agent("theirs-private", ALICE, { canRun: false, runVisibility: "private" }),
  ]);
  assert.deepEqual(chart.map((a) => a.id), ["theirs-private"]);
});
