import assert from "node:assert/strict";
import { test } from "node:test";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { extractJsonSchema } from "./realtime-session";
import { selectVoiceTools } from "./tool-policy";

// These tests use a REAL createTool rather than a stub on purpose. The first
// version of extractJsonSchema looked for `parameters`/`jsonSchema` — properties
// runtime tools do not have — and so advertised an open object for every tool.
// A stub with `parameters` on it would have passed happily while every live
// tool call failed, because the model was never told an argument name.

const searchTool = createTool({
  id: "search",
  description: "Search things",
  inputSchema: z.object({
    query: z.string().describe("what to search for"),
    limit: z.number().int().optional(),
  }),
  execute: async () => "ok",
});

test("a real runtime tool's Zod schema converts to usable JSON Schema", () => {
  const schema = extractJsonSchema(searchTool);
  assert.equal(schema.type, "object");
  const properties = schema.properties as Record<string, { type?: string; description?: string }>;
  assert.deepEqual(Object.keys(properties).sort(), ["limit", "query"]);
  assert.equal(properties.query?.type, "string");
  // Descriptions are how the model knows what to put in the field — losing them
  // degrades tool use without failing anything.
  assert.equal(properties.query?.description, "what to search for");
  assert.equal(properties.limit?.type, "integer");
  assert.deepEqual(schema.required, ["query"]);
});

test("the JSON Schema dialect marker is stripped", () => {
  // `$schema` is metadata; the function-calling validator rejects it.
  assert.ok(!("$schema" in extractJsonSchema(searchTool)));
});

test("runtime tools genuinely lack the properties the old code looked for", () => {
  // Guards the regression directly: if this ever becomes false, the direct
  // branch in extractJsonSchema starts winning and this file should be revisited.
  assert.equal("parameters" in searchTool, false);
  assert.equal("jsonSchema" in searchTool, false);
  assert.ok(searchTool.inputSchema);
});

test("an execution-roster CoreTool's Schema wrapper is unwrapped, not advertised raw", () => {
  // getToolsForExecution stores the input schema in `parameters` as an AI-SDK
  // Schema wrapper. Advertising the wrapper itself would give the model
  // `{jsonSchema, validate}` as its "schema" — every call fails on arguments.
  const coreish = {
    description: "converted",
    execute: () => Promise.resolve("ok"),
    parameters: {
      jsonSchema: {
        $schema: "http://json-schema.org/draft-07/schema#",
        type: "object",
        properties: { q: { type: "string" } },
        required: ["q"],
      },
      validate: () => ({ success: true as const, value: {} }),
    },
  };
  assert.deepEqual(extractJsonSchema(coreish), {
    type: "object",
    properties: { q: { type: "string" } },
    required: ["q"],
  });
});

test("a Zod schema sitting in `parameters` (CoreTool fallback) still converts", () => {
  // A tool that declared no input schema gets `parameters: z.object({})` from
  // the conversion — Zod, not JSON Schema, despite the property name.
  const zodParams = {
    description: "d",
    execute: () => Promise.resolve(1),
    parameters: z.object({ n: z.number() }),
  };
  const schema = extractJsonSchema(zodParams);
  assert.equal(schema.type, "object");
  const properties = schema.properties as Record<string, { type?: string }>;
  assert.equal(properties.n?.type, "number");
});

test("an already-converted JSON Schema is passed through (MCP-attached tools)", () => {
  const mcpish = {
    description: "mcp tool",
    execute: () => Promise.resolve("ok"),
    parameters: { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
  };
  assert.deepEqual(extractJsonSchema(mcpish), {
    type: "object",
    properties: { a: { type: "string" } },
    required: ["a"],
  });
});

test("a tool with no schema advertises no parameters, closed", () => {
  // `additionalProperties: false` matters — an open object invites the model to
  // invent arguments that the tool will then reject.
  assert.deepEqual(extractJsonSchema({ description: "d", execute: () => Promise.resolve(1) }), {
    type: "object",
    properties: {},
    additionalProperties: false,
  });
});

test("an unconvertible schema degrades to no parameters instead of throwing", () => {
  const broken = {
    description: "d",
    execute: () => Promise.resolve(1),
    inputSchema: { not: "a schema" },
  };
  const schema = extractJsonSchema(broken);
  assert.equal(schema.type, "object");
});

test("createTool's requireApproval default does not trip the voice policy", () => {
  // createTool normalizes requireApproval to `false` on every tool, so the
  // policy's `!== false` check is what keeps it from withholding the entire
  // roster. Verified against the real implementation, not a stub.
  const gated = createTool({
    id: "danger",
    description: "d",
    inputSchema: z.object({}),
    requireApproval: true,
    execute: async () => "ok",
  });
  const { allowed, withheld } = selectVoiceTools({ search: searchTool, danger: gated });
  assert.deepEqual(Object.keys(allowed), ["search"]);
  assert.deepEqual(withheld, ["danger"]);
});
