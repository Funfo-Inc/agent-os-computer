import assert from "node:assert/strict";
import { test } from "node:test";
import type { RuntimeAgentRow } from "@/components/shell/types";
import { projectCreationAgent } from "./project-creation-agent";

const mine: RuntimeAgentRow = {
  id: "mine", slug: "project-manager-1234abcd", name: "My manager",
  status: "active", editor_status: "published", is_owner: true, can_run: true,
};

test("project creation chooses the caller's manager even when others are runnable", () => {
  const theirs = { ...mine, id: "theirs", slug: "project-manager-abcd1234", is_owner: false };
  assert.equal(projectCreationAgent([theirs, mine]), mine);
  assert.equal(projectCreationAgent([theirs]), null);
});

test("project creation does not route to clones, inaccessible, or unpublished managers", () => {
  for (const patch of [
    { cloned_from_agent_id: "original" }, { can_run: false }, { can_run: undefined },
    { is_owner: undefined }, { editor_status: "draft" }, { editor_status: "archived" },
    { slug: "agent-manager-1234abcd" },
  ]) assert.equal(projectCreationAgent([{ ...mine, ...patch }]), null);
  assert.equal(projectCreationAgent([]), null);
});
