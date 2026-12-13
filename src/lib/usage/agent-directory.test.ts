import assert from "node:assert/strict";
import test from "node:test";
import { usageAgentDirectory } from "./agent-directory";

const agent = { name: "Assistant", slug: "assistant-a", model: "codex/example", owner_user_id: "owner-a" };

test("namesakes resolve to separate slugs, owners, and model lanes", () => {
  const directory = usageAgentDirectory([
    agent,
    { ...agent, slug: "assistant-b", model: "openai/example", owner_user_id: "owner-b" },
  ]);
  assert.equal(directory.size, 2);
  assert.deepEqual(directory.get("assistant-a"), { name: "Assistant", ownerUserId: "owner-a", model: "codex/example", isCodex: true });
  assert.deepEqual(directory.get("assistant-b"), { name: "Assistant", ownerUserId: "owner-b", model: "openai/example", isCodex: false });
  assert.equal(directory.get("Assistant"), undefined);
});

test("renamed agents keep their identity and deleted IDs never resolve by name", () => {
  const directory = usageAgentDirectory([{ ...agent, name: "Renamed" }]);
  assert.equal(directory.get("assistant-a")?.name, "Renamed");
  assert.equal(directory.get("deleted-slug"), undefined);
  assert.equal(directory.get("Renamed"), undefined);
});

test("known unowned agents are distinguishable from missing agents", () => {
  const directory = usageAgentDirectory([{ ...agent, owner_user_id: null }]);
  assert.equal(directory.get("assistant-a")?.ownerUserId, null);
  assert.equal(directory.has("assistant-a"), true);
  assert.equal(directory.has("deleted-slug"), false);
});
