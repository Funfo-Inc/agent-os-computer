import assert from "node:assert/strict";
import { test } from "node:test";

import type { WorkspaceSkillMetaEntry } from "@/components/agents/types";
import {
  groupSkillsByOrigin,
  isTeamAuthored,
  skillBandOf,
  type SkillBandLabels,
} from "@/components/skills/skill-groups";

const meta = (
  skillId: string,
  overrides: Partial<WorkspaceSkillMetaEntry> = {},
): WorkspaceSkillMetaEntry => ({
  skillId,
  name: skillId,
  description: null,
  source: "chat",
  createdByUserId: null,
  createdByAgentSlug: null,
  updatedByUserId: null,
  updatedByAgentSlug: null,
  activeVersionNumber: 1,
  versionCount: 1,
  isDefault: false,
  createdAt: "2026-07-22T00:00:00.000Z",
  updatedAt: "2026-07-22T00:00:00.000Z",
  ...overrides,
});

const LABELS: SkillBandLabels = {
  member: "Written here",
  builtIn: "Built-in",
  tool: "Installed by agent computer tools",
  unknown: "Origin unknown",
};

const band = (ids: string[], metas: Record<string, WorkspaceSkillMetaEntry>) =>
  groupSkillsByOrigin(ids, (id) => metas[id], LABELS);

test("the team's own skills lead, then built-ins, then tool imports", () => {
  const metas = {
    lark: meta("lark", { source: "import" }),
    built: meta("built", { isDefault: true, source: "default" }),
    ours: meta("ours", { source: "chat", createdByUserId: "u-wei" }),
  };
  assert.deepEqual(
    band(["lark", "built", "ours"], metas).map((b) => [b.label, b.skills]),
    [
      ["Written here", ["ours"]],
      ["Built-in", ["built"]],
      ["Installed by agent computer tools", ["lark"]],
    ],
  );
});

test("an unplaceable skill sorts last rather than joining a band it isn't in", () => {
  const metas = { ours: meta("ours", { source: "upload", createdByUserId: "u-wei" }) };
  assert.deepEqual(
    band(["ghost", "ours"], metas).map((b) => [b.kind, b.skills]),
    [
      ["member", ["ours"]],
      ["unknown", ["ghost"]],
    ],
  );
});

test("empty bands are never emitted", () => {
  assert.deepEqual(band([], {}), []);
  assert.deepEqual(
    band(["a"], { a: meta("a", { isDefault: true }) }).map((b) => b.kind),
    ["default"],
  );
});

test("order within a band is the order given, so callers control sorting", () => {
  const metas = {
    b: meta("b", { source: "chat", createdByUserId: "u-1" }),
    a: meta("a", { source: "chat", createdByUserId: "u-1" }),
  };
  assert.deepEqual(band(["b", "a"], metas)[0].skills, ["b", "a"]);
});

test("a re-published default stays built-in, not a member skill", () => {
  // skill_upsert on a baked default stamps source='chat'; is_default wins, or
  // every workspace would claim authorship of the skills it shipped with.
  assert.equal(skillBandOf(meta("a", { source: "chat", isDefault: true })), "default");
  assert.equal(isTeamAuthored(meta("a", { source: "chat", isDefault: true })), false);
});

test("each source maps to the band a reader would expect", () => {
  assert.equal(skillBandOf(meta("a", { source: "chat" })), "member");
  assert.equal(skillBandOf(meta("a", { source: "upload" })), "member");
  assert.equal(skillBandOf(meta("a", { source: "default" })), "default");
  assert.equal(skillBandOf(meta("a", { source: "import" })), "tool");
  assert.equal(skillBandOf(meta("a", { source: "unknown" })), "unknown");
  assert.equal(skillBandOf(undefined), "unknown");
});
