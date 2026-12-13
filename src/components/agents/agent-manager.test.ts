import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent } from "@/components/shell/types";
import { findOwnAgentManager } from "./agent-manager";

function agent(id: string, overrides: Partial<Agent> = {}): Agent {
  return { id, isOwner: true, canRun: true, publishStatus: "published", ...overrides } as Agent;
}

test("creation goes to the caller's manager even when other skill creators come first", () => {
  const own = agent("agent-manager-1234abcd");
  const roster = [
    agent("admin", { skillNames: ["skill-creator"] }),
    agent("skill-expert", { skillNames: ["skill-creator"] }),
    agent("agent-manager-abcdef12", { isOwner: false }),
    agent("agent-manager-12345678", { clonedFromAgentId: "another-manager" }),
    own,
  ];
  assert.equal(findOwnAgentManager(roster), own);
});

test("legacy personal managers work; missing, archived, and non-runnable managers never fall back to a random agent", () => {
  const legacy = agent("assistant-deadbeef");
  assert.equal(findOwnAgentManager([legacy]), legacy);
  assert.equal(findOwnAgentManager([
    agent("admin"),
    agent("agent-manager-1234abcd", { canRun: false }),
    agent("agent-manager-abcdef12", { publishStatus: "archived" }),
  ]), undefined);
});
