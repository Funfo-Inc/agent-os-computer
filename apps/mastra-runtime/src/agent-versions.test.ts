import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { recordVersionEditor } from "./agent-version-editor.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";

import type { StorageConditionalField } from "@mastra/core/storage";

import {
  getAgentVersionInternal,
  listAgentVersionInternals,
  publicAgentVersion,
  type AgentVersionHelperOptions,
} from "./agent-versions.js";
import type { RuntimeState } from "./agents.js";

/**
 * Regression guard for the subagent round-trip: version rows store subagent
 * delegations in the snapshot's `agents` field, and the rebuild here used to
 * drop it. Every editor read goes through the active version snapshot, so the drop
 * made subagent_slugs read back as [] right after a save — and the next save
 * (which echoes lists) then wiped them from storage for real.
 */

// The stored version row as Mastra's agentsStore returns it: snapshot fields
// top-level, no nested snapshot object.
const versionRow = {
  id: "v-2",
  agentId: "parent",
  versionNumber: 2,
  name: "Parent",
  description: undefined,
  instructions: "Delegate wisely.",
  model: { provider: "openai", name: "gpt-5.4-mini" },
  tools: { web_search: {} },
  mcpClients: {},
  agents: { "child-a": {}, "child-b": {} },
  skills: {},
  skillsFormat: "xml" as const,
  changedFields: ["agents"],
  changeMessage: "attach subagents",
  createdAt: new Date("2026-07-01T00:00:00Z"),
};

function fakeState(
  root = join(tmpdir(), `unrecorded-version-${randomUUID()}`),
): RuntimeState {
  const agentsStore = {
    getVersion: async (id: string) =>
      id === versionRow.id ? versionRow : null,
    listVersions: async () => ({ versions: [versionRow] }),
  };
  return {
    env: { root },
    storage: { getStore: async () => agentsStore },
    editor: {},
  } as unknown as RuntimeState;
}

function keysFromConditionalRecord<T>(
  value: StorageConditionalField<Record<string, T>> | undefined,
): string[] {
  const record = Array.isArray(value) ? value[0]?.value : value;
  return record ? Object.keys(record) : [];
}

const helpers: AgentVersionHelperOptions = {
  findStoredAgent: async () => null,
  releaseMetadata: () => ({}),
  metadataString: () => undefined,
  instructionsToString: (value) => (typeof value === "string" ? value : ""),
  modelStringToConfig: (value) => ({ provider: "custom", name: value }),
  modelConfigToString: (value, fallback) =>
    value ? `${value.provider}/${value.name}` : fallback,
  keysFromConditionalRecord,
  normalizeOptionalString: (value) => value ?? undefined,
};

describe("agent version snapshot round-trip", () => {
  it("getAgentVersionInternal preserves the agents field and exposes subagent_slugs", async () => {
    const version = await getAgentVersionInternal(
      fakeState(),
      "parent",
      "v-2",
      helpers,
    );
    assert.ok(version);
    assert.deepEqual(version.subagent_slugs, ["child-a", "child-b"]);
    // The snapshot is what restore/merge paths write back — losing
    // `agents` here is what wiped subagents on the next save.
    assert.deepEqual(keysFromConditionalRecord(version.snapshot.agents), [
      "child-a",
      "child-b",
    ]);
    assert.deepEqual(version.tool_names, ["web_search"]);
  });

  it("listAgentVersionInternals preserves subagents on every listed version", async () => {
    const versions = await listAgentVersionInternals(
      fakeState(),
      "parent",
      helpers,
    );
    const listed = versions[0];
    assert.ok(listed);
    assert.equal(versions.length, 1);
    assert.deepEqual(listed.subagent_slugs, ["child-a", "child-b"]);
    assert.deepEqual(keysFromConditionalRecord(listed.snapshot.agents), [
      "child-a",
      "child-b",
    ]);
  });

  it("publicAgentVersion carries subagent_slugs to the versions API", async () => {
    const version = await getAgentVersionInternal(
      fakeState(),
      "parent",
      "v-2",
      helpers,
    );
    assert.ok(version);
    assert.deepEqual(publicAgentVersion(version).subagent_slugs, [
      "child-a",
      "child-b",
    ]);
  });
});

it("returns the saved editor consistently from list, single-version and public responses", async () => {
  const root = await mkdtemp(join(tmpdir(), "version-attribution-api-"));
  try {
    const editor = { kind: "agent" as const, id: "manager", name: "Manager" };
    await recordVersionEditor(root, "parent", "v-2", editor);
    const state = fakeState(root);
    const version = await getAgentVersionInternal(
      state,
      "parent",
      "v-2",
      helpers,
    );
    assert.ok(version);
    assert.deepEqual(version.editor, editor);
    assert.deepEqual(publicAgentVersion(version).editor, editor);
    assert.deepEqual(
      (await listAgentVersionInternals(state, "parent", helpers))[0]?.editor,
      editor,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
