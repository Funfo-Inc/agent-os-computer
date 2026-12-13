import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  agentGroupIds,
  parseGroupMembershipSync,
  replaceAllAgentGroupIds,
  setAgentGroupIds,
} from "./group-membership.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "group-membership-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("group membership copy", () => {
  it("starts empty — an agent nobody added has no groups", () => {
    assert.deepEqual(agentGroupIds(root, "planner"), []);
  });

  it("replaces each pushed agent's full list and leaves the others alone", () => {
    setAgentGroupIds(root, [
      { agentSlug: "planner", groupIds: ["g1", "g2"] },
      { agentSlug: "scribe", groupIds: ["g1"] },
    ]);
    setAgentGroupIds(root, [{ agentSlug: "planner", groupIds: ["g2"] }]);
    assert.deepEqual(agentGroupIds(root, "planner"), ["g2"]);
    assert.deepEqual(agentGroupIds(root, "scribe"), ["g1"]);
  });

  // A removal from the last group (or going private) arrives as an empty list
  // and has to actually take the tools away.
  it("an empty list drops the agent", () => {
    setAgentGroupIds(root, [{ agentSlug: "planner", groupIds: ["g1"] }]);
    setAgentGroupIds(root, [{ agentSlug: "planner", groupIds: [] }]);
    assert.deepEqual(agentGroupIds(root, "planner"), []);
  });

  it("fails closed on a corrupt file", () => {
    mkdirSync(join(root, ".funfo"), { recursive: true });
    writeFileSync(join(root, ".funfo", "group-membership.json"), "{not json", "utf8");
    assert.deepEqual(agentGroupIds(root, "planner"), []);
  });
});

describe("replaceAllAgentGroupIds (the boot pull)", () => {
  // The snapshot is the whole tenant, so an agent missing from it was removed
  // from every group while the push that said so never landed.
  it("replaces the whole copy, dropping agents the snapshot no longer lists", () => {
    setAgentGroupIds(root, [
      { agentSlug: "planner", groupIds: ["g1"] },
      { agentSlug: "gone", groupIds: ["g2"] },
    ]);
    const changed = replaceAllAgentGroupIds(root, [{ agentSlug: "planner", groupIds: ["g1", "g3"] }]);
    assert.equal(changed, true);
    assert.deepEqual(agentGroupIds(root, "planner"), ["g1", "g3"]);
    assert.deepEqual(agentGroupIds(root, "gone"), []);
  });

  // Every boot pulls; rebuilding every agent on every boot for nothing would
  // be the cost of the repair path, so an unchanged snapshot reports no change.
  it("reports no change when the snapshot matches, whatever the order", () => {
    setAgentGroupIds(root, [{ agentSlug: "planner", groupIds: ["g2", "g1"] }]);
    assert.equal(
      replaceAllAgentGroupIds(root, [
        { agentSlug: "planner", groupIds: ["g1", "g2"] },
        { agentSlug: "idle", groupIds: [] },
      ]),
      false,
    );
  });
});

describe("parseGroupMembershipSync", () => {
  it("keeps well-formed entries and drops the rest", () => {
    assert.deepEqual(
      parseGroupMembershipSync({
        agents: [
          { agent_slug: "planner", group_ids: ["g1", 7, ""] },
          { agent_slug: 3, group_ids: [] },
          { group_ids: ["g1"] },
          { agent_slug: "scribe", group_ids: [] },
        ],
      }),
      [
        { agentSlug: "planner", groupIds: ["g1"] },
        { agentSlug: "scribe", groupIds: [] },
      ],
    );
  });

  it("refuses a body without an agents array", () => {
    assert.equal(parseGroupMembershipSync({}), null);
    assert.equal(parseGroupMembershipSync(null), null);
  });
});
