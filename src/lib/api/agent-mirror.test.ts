import assert from "node:assert/strict";
import { test } from "node:test";

import { staleMirrorAgents } from "./agent-mirror";
import type { RuntimeEditorAgent, SupabaseAgent } from "./runtime-agents";

const runtimeAgent: RuntimeEditorAgent = {
  slug: "mei",
  name: "Mei",
  description: "Researcher",
  instructions: "Be helpful.",
  model: "openai/gpt-6",
  tool_names: ["web_search"],
  mcp_client_ids: [],
  skill_names: ["html-design"],
  subagent_slugs: [],
  skillsFormat: "xml",
  status: "published",
};

// What the index holds after `mirrorRuntimeAgents` wrote `runtimeAgent`, plus
// the control-plane-only columns the mirror never touches.
const mirrored = {
  id: "row-1",
  tenant_id: "tenant-1",
  slug: "mei",
  name: "Mei",
  description: "Researcher",
  instructions: "Be helpful.",
  model: "openai/gpt-6",
  tool_names: ["web_search"],
  mcp_client_ids: [],
  skill_names: ["html-design"],
  subagent_slugs: [],
  skillsFormat: "xml",
  status: "active",
  run_visibility: "private",
  owner_user_id: "user-1",
  profile_html: "<p>card</p>",
} as unknown as SupabaseAgent;

test("an agent whose mirror row already matches needs no write", () => {
  assert.deepEqual(staleMirrorAgents([runtimeAgent], [mirrored]), []);
});

test("an agent with no mirror row yet is stale", () => {
  assert.deepEqual(staleMirrorAgents([runtimeAgent], []), [runtimeAgent]);
});

test("any mirrored field drifting makes the agent stale", () => {
  const drifts: Partial<RuntimeEditorAgent>[] = [
    { name: "Mei 2" },
    { description: null },
    { instructions: "Be brief." },
    { model: "openai/gpt-6.1" },
    { tool_names: ["web_search", "agent_run"] },
    { skill_names: [] },
    { subagent_slugs: ["kai"] },
    { skillsFormat: "markdown" },
  ];
  for (const drift of drifts) {
    const agent = { ...runtimeAgent, ...drift };
    assert.deepEqual(staleMirrorAgents([agent], [mirrored]), [agent], JSON.stringify(drift));
  }
});

test("a row the index still marks failed is rewritten as active", () => {
  const failed = { ...mirrored, status: "failed" } as SupabaseAgent;
  assert.deepEqual(staleMirrorAgents([runtimeAgent], [failed]), [runtimeAgent]);
});

test("null index columns count as drift against the mirror's defaults", () => {
  const legacy = { ...mirrored, skillsFormat: null, subagent_slugs: null } as unknown as SupabaseAgent;
  assert.deepEqual(staleMirrorAgents([runtimeAgent], [legacy]), [runtimeAgent]);
});

test("a field the runtime omits is not written, so it never counts as drift", () => {
  const { description: _omitted, ...withoutDescription } = runtimeAgent;
  const agent = { ...withoutDescription, model: undefined as unknown as string };
  // `description` falls back to null (written), `model` stays undefined (dropped).
  const index = { ...mirrored, description: null, model: "anything" } as SupabaseAgent;
  assert.deepEqual(staleMirrorAgents([agent], [index]), []);
});

test("only the drifted agents come back", () => {
  const other = { ...runtimeAgent, slug: "kai", name: "Kai" };
  const otherRow = { ...mirrored, id: "row-2", slug: "kai", name: "Kai (old)" } as SupabaseAgent;
  assert.deepEqual(staleMirrorAgents([runtimeAgent, other], [mirrored, otherRow]), [other]);
});
