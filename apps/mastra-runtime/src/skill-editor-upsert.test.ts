/**
 * Republishing an EXISTING skill must move `activeVersionId` to the version it
 * just wrote. `editor.skill.update()` only creates the version row — before
 * the heal in `upsertEditorSkill`, boot-time default-skill republishes left
 * the pointer on the old version, so every tenant kept resolving stale
 * content (the agent-profile redesign shipped in an image but never
 * activated). These pin the pointer heal on the update path.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { upsertEditorSkill } from "./skill-editor.js";

type State = Parameters<typeof upsertEditorSkill>[0];

function fakeState(options: {
  activeAfterSnapshotUpdate: string;
  newestVersionId: string;
}) {
  const updateCalls: Array<Record<string, unknown>> = [];
  const resolved = (activeVersionId: string) => ({
    id: "agent-profile",
    name: "Agent Profile",
    description: "old",
    instructions: "old body",
    activeVersionId,
  });
  const state = {
    editor: {
      skill: {
        getById: async () => resolved("v1"),
        create: async () => {
          throw new Error("create must not run for an existing skill");
        },
        update: async (input: Record<string, unknown>) => {
          updateCalls.push(input);
          // A snapshot update writes a new version row but does NOT move the
          // pointer (Mastra behavior this regression guards against); an
          // explicit activeVersionId update does.
          return resolved(
            typeof input.activeVersionId === "string"
              ? input.activeVersionId
              : options.activeAfterSnapshotUpdate,
          );
        },
      },
    },
    storage: {
      getStore: async () => ({
        listVersions: async () => ({
          versions: [{ id: options.newestVersionId, versionNumber: 2 }],
        }),
        // Single-file skill: its active version carries no file tree.
        getVersion: async () => null,
      }),
    },
  } as unknown as State;
  return { state, updateCalls };
}

test("republishing an existing skill activates the just-written version", async () => {
  const { state, updateCalls } = fakeState({
    activeAfterSnapshotUpdate: "v1",
    newestVersionId: "v2",
  });
  const result = await upsertEditorSkill(state, {
    skillId: "agent-profile",
    description: "new",
    instructions: "new body",
  });
  assert.equal(result.activeVersionId, "v2");
  assert.equal(updateCalls.length, 2);
  assert.deepEqual(updateCalls[1], { id: "agent-profile", activeVersionId: "v2" });
});

test("no redundant pointer write when the update already activated the newest version", async () => {
  const { state, updateCalls } = fakeState({
    activeAfterSnapshotUpdate: "v2",
    newestVersionId: "v2",
  });
  const result = await upsertEditorSkill(state, {
    skillId: "agent-profile",
    description: "new",
    instructions: "new body",
  });
  assert.equal(result.activeVersionId, "v2");
  assert.equal(updateCalls.length, 1);
});
