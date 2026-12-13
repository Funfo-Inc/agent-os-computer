import assert from "node:assert/strict";
import { test } from "node:test";
import type { RuntimeAgentVersion } from "@/components/shell/types";
import {
  agentVersionChanges,
  instructionDiff,
  previousAgentVersion,
  versionEditorName,
} from "./version-diff";

const base: RuntimeAgentVersion = {
  id: "v1",
  agentId: "a",
  versionNumber: 1,
  name: "Assistant",
  instructions: "First\nKeep\nLast\n",
  model: "openai/example",
  tool_names: ["read", "write"],
  skill_names: [],
  mcp_client_ids: [],
  subagent_slugs: [],
  changedFields: [
    "name",
    "instructions",
    "model",
    "tools",
    "skills",
    "agents",
    "mcpClients",
    "skillsFormat",
  ],
  isActive: false,
  isPublished: false,
};

test("compares snapshots despite legacy changedFields marking every field", () => {
  const current = {
    ...base,
    tool_names: ["write", "search"],
    model: "openai/new",
  };
  const changes = agentVersionChanges(current, base);
  assert.deepEqual(
    changes.map((change) => change.field),
    ["model", "tool_names"],
  );
  assert.deepEqual(changes[1].added, ["search"]);
  assert.deepEqual(changes[1].removed, ["read"]);
  assert.equal(changes[0].before, "openai/example");
});

test("list ordering, duplicates and omitted defaults are not false changes", () => {
  assert.deepEqual(
    agentVersionChanges(
      {
        ...base,
        tool_names: ["write", "read", "read"],
        skillsFormat: "xml",
        description: "",
      },
      base,
    ),
    [],
  );
  assert.deepEqual(
    agentVersionChanges(
      { ...base, subagent_slugs: ["child"] },
      { ...base, subagent_slugs: undefined },
    ),
    [],
  );
});

test("uses immediate version number even after restore or out-of-order timestamps", () => {
  const restored = { ...base, id: "v8", versionNumber: 8 };
  const preceding = { ...base, id: "v7", versionNumber: 7 };
  assert.equal(
    previousAgentVersion([restored, base, preceding], restored),
    preceding,
  );
  assert.equal(previousAgentVersion([restored, base], restored), null);
});

test("line diff preserves unchanged context around separate Japanese and English edits", () => {
  const before = "Title\n前の指示\nKeep\nRemove\nEnd\n";
  const after = "Title\n新しい指示\nKeep\nAdd\nEnd\n";
  const diff = instructionDiff(before, after);
  assert.deepEqual(
    diff.filter((line) => line.kind === "removed").map((line) => line.text),
    ["前の指示\n", "Remove\n"],
  );
  assert.deepEqual(
    diff.filter((line) => line.kind === "added").map((line) => line.text),
    ["新しい指示\n", "Add\n"],
  );
  assert.equal(
    diff
      .filter((line) => line.kind !== "added")
      .map((line) => line.text)
      .join(""),
    before,
  );
  assert.equal(
    diff
      .filter((line) => line.kind !== "removed")
      .map((line) => line.text)
      .join(""),
    after,
  );
});

test("empty text, trailing newlines, and large replacements round-trip without data loss", () => {
  for (const [before, after] of [
    ["", "New\n"],
    ["Removed", ""],
    ["Same\n", "Same"],
    ["\n", "\n\n"],
    ["a\n".repeat(900), "b\n".repeat(900)],
  ]) {
    const diff = instructionDiff(before, after);
    assert.equal(
      diff
        .filter((line) => line.kind !== "added")
        .map((line) => line.text)
        .join(""),
      before,
    );
    assert.equal(
      diff
        .filter((line) => line.kind !== "removed")
        .map((line) => line.text)
        .join(""),
      after,
    );
  }
});

test("never attributes older versions to the current user or agent owner", () => {
  assert.equal(
    versionEditorName(base, (key) => key),
    "Editor not recorded",
  );
  assert.equal(
    versionEditorName(
      { ...base, editor: { kind: "user", name: "Wei", id: "user" } },
      (key) => key,
    ),
    "Wei",
  );
  assert.equal(
    versionEditorName(
      { ...base, editor: { kind: "agent", id: "manager" } },
      (key) => key,
    ),
    "manager",
  );
});
