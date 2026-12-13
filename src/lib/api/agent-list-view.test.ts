import assert from "node:assert/strict";
import { test } from "node:test";

import { staleMirrorAgents } from "./agent-mirror";
import {
  HEAVY_AGENT_FIELDS,
  partitionStaleForSlimMirror,
  PROMPT_TEXT_FIELDS,
  stripHeavyAgentFields,
} from "./agent-list-view";
import type { RuntimeEditorAgent, SupabaseAgent } from "./runtime-agents";

const fullRow = {
  slug: "mei",
  name: "Mei",
  instructions: "Be helpful.",
  systemPrompt: "rules\n\nBe helpful.",
  communicationRules: "rules",
  profile_html: "<p>card</p>",
  tool_names: ["web_search"],
  model: "openai/gpt-6",
};

test("a slim row keeps everything but the heavy fields", () => {
  const slim = stripHeavyAgentFields(fullRow);
  assert.deepEqual(slim, {
    slug: "mei",
    name: "Mei",
    tool_names: ["web_search"],
    model: "openai/gpt-6",
  });
  for (const field of HEAVY_AGENT_FIELDS) assert.ok(!(field in slim), field);
  // The input is left alone — the full row may still be needed.
  assert.equal(fullRow.instructions, "Be helpful.");
});

test("stripping only the prompt text is what a summary runtime row looks like", () => {
  const summary = stripHeavyAgentFields(fullRow, PROMPT_TEXT_FIELDS);
  assert.equal("profile_html" in summary, true);
  for (const field of PROMPT_TEXT_FIELDS) assert.ok(!(field in summary), field);
});

test("a slim runtime row never reports the prompt text as mirror drift", () => {
  const runtime = stripHeavyAgentFields(
    { ...fullRow, model: "openai/gpt-6", status: "published" } as RuntimeEditorAgent,
    PROMPT_TEXT_FIELDS,
  ) as RuntimeEditorAgent;
  const indexed = {
    id: "row-1",
    slug: "mei",
    name: "Mei",
    description: null,
    instructions: "Something quite different.",
    model: "openai/gpt-6",
    tool_names: ["web_search"],
    mcp_client_ids: [],
    skill_names: [],
    subagent_slugs: [],
    skillsFormat: "xml",
    status: "active",
  } as unknown as SupabaseAgent;
  assert.deepEqual(staleMirrorAgents([runtime], [indexed]), []);
  // ...but a slim field drifting still does.
  assert.deepEqual(staleMirrorAgents([{ ...runtime, name: "Mei 2" }], [indexed]).map((a) => a.name), ["Mei 2"]);
});

test("stale agents split into slim updates and full-read inserts", () => {
  const stale = [{ slug: "mei" }, { slug: "kai" }, { slug: "new-one" }];
  assert.deepEqual(partitionStaleForSlimMirror(stale, new Set(["mei", "kai"])), {
    update: [{ slug: "mei" }, { slug: "kai" }],
    insert: [{ slug: "new-one" }],
  });
  assert.deepEqual(partitionStaleForSlimMirror([], new Set()), { update: [], insert: [] });
});
