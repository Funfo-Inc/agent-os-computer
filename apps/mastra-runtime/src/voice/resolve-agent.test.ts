import assert from "node:assert/strict";
import { test } from "node:test";

import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { extractJsonSchema } from "./realtime-session";
import { flattenSystemMessage, resolveVoiceAgent, type VoiceAgentSource } from "./resolve-agent";
import { selectVoiceTools } from "./tool-policy";

// These tests use a REAL @mastra/core Agent on purpose — same doctrine as
// tool-schema.test.ts. The first version of this module called
// `agent.getTools?.()`, a method core's Agent does not have, and the optional
// chain silently resolved every voice roster to `{}`: zero tools on every
// call, nothing withheld, nothing logged. A stub with a `getTools` method is
// exactly how that shipped. Exercising the real accessor means a core rename
// fails HERE, not on a live phone call.

const echo = createTool({
  id: "echo",
  description: "Echo the input back",
  inputSchema: z.object({ text: z.string().describe("what to echo") }),
  execute: async () => "ok",
});

const gated = createTool({
  id: "gated",
  description: "Needs a human",
  inputSchema: z.object({}),
  requireApproval: true,
  execute: async () => "ok",
});

function realAgent() {
  return new Agent({
    id: "voicey",
    name: "voicey",
    instructions: "Talk like a person.",
    model: "openai/gpt-5",
    tools: { echo, gated },
  });
}

test("the execution roster reaches the voice binding, approval metadata intact", async () => {
  const source: VoiceAgentSource = { agents: new Map([["voicey", realAgent()]]) };
  const binding = await resolveVoiceAgent(source, "voicey");
  assert.ok(binding, "expected a binding for a known agent");
  assert.equal(binding.instructions, "Talk like a person.");

  const ids = Object.keys(binding.tools ?? {});
  assert.ok(ids.includes("echo"), `roster missing "echo": ${ids.join(", ")}`);
  assert.ok(ids.includes("gated"), `roster missing "gated": ${ids.join(", ")}`);

  // The conversion must preserve what the voice policy filters on.
  const { allowed, withheld } = selectVoiceTools(binding.tools);
  assert.ok(Object.keys(allowed).includes("echo"));
  assert.ok(withheld.includes("gated"), "requireApproval must survive conversion");
});

test("a converted tool still advertises its real argument names", async () => {
  const source: VoiceAgentSource = { agents: new Map([["voicey", realAgent()]]) };
  const binding = await resolveVoiceAgent(source, "voicey");
  const schema = extractJsonSchema(binding!.tools!.echo!);
  assert.equal(schema.type, "object");
  const properties = schema.properties as Record<string, { type?: string; description?: string }>;
  assert.equal(properties.text?.type, "string");
  assert.equal(properties.text?.description, "what to echo");
});

test("a converted tool executes through the voice bridge's invocation shape", async () => {
  const source: VoiceAgentSource = { agents: new Map([["voicey", realAgent()]]) };
  const binding = await resolveVoiceAgent(source, "voicey");
  const tool = binding!.tools!.echo!;
  const result = await (tool.execute as (a: unknown, o: unknown) => Promise<unknown>)(
    { text: "hi" },
    { toolCallId: "call-1", messages: [] },
  );
  assert.equal(result, "ok");
});

test("an unknown slug resolves to null", async () => {
  const source: VoiceAgentSource = { agents: new Map([["voicey", realAgent()]]) };
  assert.equal(await resolveVoiceAgent(source, "nobody"), null);
});

test("a roster failure refuses the call instead of opening a toolless session", async () => {
  const source: VoiceAgentSource = {
    agents: new Map([
      [
        "broken",
        {
          getInstructions: () => "hi",
          getToolsForExecution: () => Promise.reject(new Error("boom")),
        },
      ],
    ]),
  };
  assert.equal(await resolveVoiceAgent(source, "broken"), null);
});

test("instructions flatten from core's SystemMessage shapes, with a fallback", async () => {
  const source: VoiceAgentSource = {
    agents: new Map([
      [
        "shaped",
        {
          getInstructions: () => [{ content: "Be kind." }, "Be brief."],
          getToolsForExecution: () => ({}),
        },
      ],
      [
        "blank",
        {
          getInstructions: () => "",
          getToolsForExecution: () => ({}),
        },
      ],
    ]),
  };
  const shaped = await resolveVoiceAgent(source, "shaped");
  assert.equal(shaped?.instructions, "Be kind.\n\nBe brief.");
  const blank = await resolveVoiceAgent(source, "blank");
  assert.match(blank?.instructions ?? "", /voice assistant/);
  assert.equal(flattenSystemMessage(undefined), "");
});
