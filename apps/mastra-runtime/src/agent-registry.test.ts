import assert from "node:assert/strict";
import { test } from "node:test";

import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core/mastra";

import { registerBuiltAgent } from "./agents.js";

const agent = (instructions: string) =>
  new Agent({ id: "new-agent", name: "New agent", instructions, model: "openai/gpt-4o-mini" });

test("a built agent replaces the editor's stored build already registered under its slug", () => {
  const mastra = new Mastra({ agents: {} });
  // What editor.agent.create leaves behind: its own build, under the same key.
  const stored = agent("editor's bare build");
  mastra.addAgent(stored, "new-agent");
  // addAgent alone never replaces the existing key — the bug. Cores before
  // 1.8x kept the old one silently; newer ones refuse with a duplicate-key
  // error. Either way the editor's build stays.
  const built = agent("runtime build");
  try {
    mastra.addAgent(built, "new-agent");
  } catch (error) {
    assert.match(String((error as { id?: string }).id ?? error), /DUPLICATE_KEY|already exists/);
  }
  assert.equal(mastra.getAgent("new-agent"), stored);

  registerBuiltAgent(mastra, built, "new-agent");
  assert.equal(mastra.getAgent("new-agent"), built);
});

test("registering a slug Mastra doesn't hold yet just adds it", () => {
  const mastra = new Mastra({ agents: {} });
  const built = agent("runtime build");
  registerBuiltAgent(mastra, built, "new-agent");
  assert.equal(mastra.getAgent("new-agent"), built);
});
