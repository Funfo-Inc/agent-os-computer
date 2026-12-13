import assert from "node:assert/strict";
import { test } from "node:test";

import type { WorkspaceSkillMetaEntry } from "@/components/agents/types";
import {
  skillEditorLabel,
  skillProvenanceLabel,
  skillVersionLabel,
} from "@/components/skills/skills-library-page";

// The real `t` is identity-plus-interpolation over the English key, which is
// exactly what these labels are keyed on.
const t = (text: string, params?: Record<string, string | number>) =>
  params
    ? text.replace(/\{(\w+)\}/g, (whole, key: string) =>
        key in params ? String(params[key]) : whole,
      )
    : text;

const MEMBERS: Record<string, string> = {
  "user-hana": "Hana Sato",
  "user-mei": "Mei",
};
const memberName = (userId: string) => MEMBERS[userId] ?? null;

const meta = (overrides: Partial<WorkspaceSkillMetaEntry> = {}): WorkspaceSkillMetaEntry => ({
  skillId: "nyukin-report",
  name: "nyukin-report",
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

// ── authorship ──────────────────────────────────────────────────────────────

test("a chat creation names both the person and the agent that wrote it", () => {
  assert.equal(
    skillProvenanceLabel(
      meta({ createdByUserId: "user-hana", createdByAgentSlug: "sales-agent" }),
      memberName,
      t,
    ),
    "Created by Hana Sato with @sales-agent",
  );
});

test("a channel-originated creation names the agent alone", () => {
  // Lark/LINE runs carry a platform resource id, not an Agent OS account — the
  // ingest route drops it, so only the agent is attributable.
  assert.equal(
    skillProvenanceLabel(meta({ createdByAgentSlug: "lark-specialist" }), memberName, t),
    "Created in chat with @lark-specialist",
  );
});

test("a user id we cannot resolve degrades to the agent, not to a raw uuid", () => {
  assert.equal(
    skillProvenanceLabel(
      meta({ createdByUserId: "user-departed", createdByAgentSlug: "sales-agent" }),
      memberName,
      t,
    ),
    "Created in chat with @sales-agent",
  );
});

test("uploads name the uploader; built-ins outrank every other source", () => {
  assert.equal(
    skillProvenanceLabel(meta({ source: "upload", createdByUserId: "user-mei" }), memberName, t),
    "Uploaded by Mei",
  );
  assert.equal(skillProvenanceLabel(meta({ source: "upload" }), memberName, t), "Uploaded");
  assert.equal(
    skillProvenanceLabel(meta({ source: "chat", isDefault: true }), memberName, t),
    "Built-in skill",
  );
});

test("an unreconciled skill claims no author rather than guessing", () => {
  assert.equal(skillProvenanceLabel(meta({ source: "unknown" }), memberName, t), null);
  assert.equal(skillProvenanceLabel(undefined, memberName, t), null);
});

// ── editorship ──────────────────────────────────────────────────────────────

test("a skill nobody has touched since authoring reports no editor", () => {
  assert.equal(skillEditorLabel(meta(), memberName, t), null);
  assert.equal(skillEditorLabel(undefined, memberName, t), null);
});

test("the last editor is reported independently of the author", () => {
  const entry = meta({
    createdByUserId: "user-hana",
    createdByAgentSlug: "sales-agent",
    updatedByUserId: "user-mei",
    updatedByAgentSlug: "nyukin-kakunin",
  });
  assert.equal(skillProvenanceLabel(entry, memberName, t), "Created by Hana Sato with @sales-agent");
  assert.equal(skillEditorLabel(entry, memberName, t), "Last updated by Mei with @nyukin-kakunin");
});

test("an edit with only one actor known still reads cleanly", () => {
  assert.equal(
    skillEditorLabel(meta({ updatedByUserId: "user-mei" }), memberName, t),
    "Last updated by Mei",
  );
  assert.equal(
    skillEditorLabel(meta({ updatedByAgentSlug: "lark-specialist" }), memberName, t),
    "Last updated with @lark-specialist",
  );
});

// ── version ─────────────────────────────────────────────────────────────────

test("the version reads as a position within the history", () => {
  assert.equal(
    skillVersionLabel(meta({ activeVersionNumber: 4, versionCount: 7 }), t),
    "Version 4 of 7",
  );
});

test("a missing or impossible total degrades to the bare version", () => {
  assert.equal(skillVersionLabel(meta({ activeVersionNumber: 4, versionCount: null }), t), "Version 4");
  // A total below the active version would be a mirror bug — never "4 of 1".
  assert.equal(skillVersionLabel(meta({ activeVersionNumber: 4, versionCount: 1 }), t), "Version 4");
});

test("a skill the runtime never versioned reports nothing", () => {
  assert.equal(skillVersionLabel(meta({ activeVersionNumber: null }), t), null);
  assert.equal(skillVersionLabel(undefined, t), null);
});
