import assert from "node:assert/strict";
import { test } from "node:test";

import type { RuntimeAgentVersion } from "@/components/shell/types";
import {
  agentEditChanges,
  editedVersionPair,
  formatAgentEditChanges,
  parseAgentEditChanges,
} from "./edit-notification-changes";

const NOW = Date.parse("2026-10-28T09:00:00Z");

function version(n: number, overrides: Partial<RuntimeAgentVersion> = {}): RuntimeAgentVersion {
  return {
    id: `v${n}`,
    agentId: "a",
    versionNumber: n,
    name: "Project Manager",
    instructions: "Plan\nTrack\n",
    model: "codex/gpt-5.6-terra",
    tool_names: ["project_read"],
    skill_names: [],
    mcp_client_ids: [],
    subagent_slugs: [],
    changedFields: [],
    createdAt: new Date(NOW - 30_000).toISOString(),
    isActive: false,
    isPublished: false,
    ...overrides,
  };
}

test("the stored list keeps scalar before/after, list deltas, and only line counts for instructions", () => {
  const before = version(1, { createdAt: "2026-10-01T00:00:00Z" });
  const after = version(2, {
    model: "codex/gpt-6.1-sol",
    tool_names: ["project_read", "web_search"],
    instructions: "Plan\nTrack\nReport weekly\n",
    description: "x".repeat(1000),
  });
  const changes = agentEditChanges(after, before);
  assert.deepEqual(
    changes.map((change) => change.field),
    ["instructions", "model", "description", "tool_names"],
  );
  assert.deepEqual(changes[0], { field: "instructions", linesAdded: 1, linesRemoved: 0 });
  assert.deepEqual(changes[1], {
    field: "model",
    before: "codex/gpt-5.6-terra",
    after: "codex/gpt-6.1-sol",
  });
  assert.ok(changes[2].after!.length <= 300);
  assert.deepEqual(changes[3], { field: "tool_names", added: ["web_search"], removed: [] });
  // The prompt text itself never rides along.
  assert.ok(!JSON.stringify(changes).includes("Report weekly"));
});

test("compares the newest save with the one before it", () => {
  const versions = [version(3), version(1), version(2)];
  const pair = editedVersionPair(versions, { actorUserId: "admin", now: NOW });
  assert.equal(pair?.current.versionNumber, 3);
  assert.equal(pair?.previous.versionNumber, 2);
});

test("a later save in the same sitting is compared with where the notification started", () => {
  const versions = [version(1), version(2), version(3), version(4)];
  const pair = editedVersionPair(versions, {
    actorUserId: "admin",
    baseVersionNumber: 2,
    now: NOW,
  });
  assert.equal(pair?.current.versionNumber, 4);
  assert.equal(pair?.previous.versionNumber, 2);
});

test("won't describe a save that can't be this editor's", () => {
  // Another member recorded the newest version.
  assert.equal(
    editedVersionPair([version(1), version(2, { editor: { kind: "user", id: "owner" } })], {
      actorUserId: "admin",
      now: NOW,
    }),
    null,
  );
  // The edit cut no version (visibility/profile only): the newest is old.
  assert.equal(
    editedVersionPair([version(1), version(2, { createdAt: "2026-10-27T00:00:00Z" })], {
      actorUserId: "admin",
      now: NOW,
    }),
    null,
  );
  // First version: nothing to compare with.
  assert.equal(editedVersionPair([version(1)], { actorUserId: "admin", now: NOW }), null);
  // Chat saves record the assistant agent, which doesn't rule the person out.
  assert.ok(
    editedVersionPair(
      [version(1), version(2, { editor: { kind: "agent", id: "agent-manager" } })],
      { actorUserId: "admin", now: NOW },
    ),
  );
  // The matching user editor is fine too.
  assert.ok(
    editedVersionPair([version(1), version(2, { editor: { kind: "user", id: "admin" } })], {
      actorUserId: "admin",
      now: NOW,
    }),
  );
});

test("reading the payload back drops malformed entries", () => {
  assert.deepEqual(parseAgentEditChanges(null), []);
  assert.deepEqual(
    parseAgentEditChanges([
      { field: "model", before: "a", after: "b" },
      { field: "secrets", before: "a", after: "b" },
      "model",
      { field: "tool_names", added: ["x", 3], removed: "y" },
      { field: "instructions", linesAdded: -1, linesRemoved: 2 },
    ]),
    [
      { field: "model", before: "a", after: "b" },
      { field: "tool_names", added: ["x"] },
      { field: "instructions", linesRemoved: 2 },
    ],
  );
});

test("prints model picker labels and tool names, never raw ids", () => {
  const lines = formatAgentEditChanges(
    [
      { field: "model", before: "codex/gpt-5.6-terra", after: "codex/gpt-6.1-sol" },
      { field: "tool_names", added: ["web_search"], removed: ["project_read"] },
      { field: "instructions", linesAdded: 3, linesRemoved: 1 },
    ],
    "en",
  );
  assert.deepEqual(lines, [
    "Model: GPT-5.6 Terra (Codex) → GPT-6.1 Sol (Codex)",
    "Tools: added Web Search · removed Project Read",
    "Instructions: edited (+3 / −1 lines)",
  ]);
});

test("unknown models fall back to the display name, empty values to (none)", () => {
  assert.deepEqual(
    formatAgentEditChanges(
      [
        { field: "model", before: "acme/mystery-1", after: "acme/mystery-2" },
        { field: "description", before: "", after: "Runs the weekly report" },
      ],
      "en",
    ),
    ["Model: mystery-1 → mystery-2", "Description: (none) → Runs the weekly report"],
  );
});

test("long lists collapse after six names", () => {
  const added = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.deepEqual(formatAgentEditChanges([{ field: "skill_names", added, removed: [] }], "en"), [
    "Skills: added a, b, c, d, e, f +2 more",
  ]);
});

test("every locale prints the same change", () => {
  const changes = [
    { field: "model" as const, before: "codex/gpt-5.6-terra", after: "codex/gpt-6.1-sol" },
    { field: "instructions" as const, linesAdded: 2 },
  ];
  assert.deepEqual(formatAgentEditChanges(changes, "ja"), [
    "モデル：GPT-5.6 Terra (Codex) → GPT-6.1 Sol (Codex)",
    "指示：編集（+2 行）",
  ]);
  assert.deepEqual(formatAgentEditChanges(changes, "zh-CN"), [
    "模型：GPT-5.6 Terra (Codex) → GPT-6.1 Sol (Codex)",
    "指令：已修改（+2 行）",
  ]);
});
