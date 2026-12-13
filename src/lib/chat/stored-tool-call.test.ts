import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

// `stored-tool-call` is marked `server-only`, which throws on import under
// `node --test`. Stub the guard the way the repo's other server-module tests
// do, then pull the module in dynamically below.
const require = createRequire(import.meta.url);
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

import type { toolCallFromPart as ToolCallFromPart } from "@/lib/chat/stored-tool-call";

async function load(): Promise<{ toolCallFromPart: typeof ToolCallFromPart }> {
  return await import("@/lib/chat/stored-tool-call");
}

/**
 * The status this classifier reports is load-bearing well past the tool
 * card's badge: an `err` copy of a call outranks the live stream's `ok`
 * copy in the client's dedupe, and an approval card linked to the call
 * infers a "reject" decision from it. So a SUCCESSFUL result must never be
 * mined for error-shaped content — plenty of tools succeed with a plain
 * string or a `{status: "ok", message}` payload, and those used to hydrate
 * as failures ("the tool shows failed even though everything worked").
 */

test("a successful string result is not an error", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-invocation",
    toolInvocation: {
      state: "result",
      toolCallId: "tc1",
      toolName: "read_file",
      args: { path: "a.md" },
      result: "# heading\nfile contents",
    },
  });
  assert.equal(tool?.status, "ok");
  assert.equal(tool?.error, undefined);
  assert.equal(tool?.output, "# heading\nfile contents");
});

test("a successful {status:'ok', message} result is not an error", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-invocation",
    toolInvocation: {
      state: "result",
      toolCallId: "tc1",
      toolName: "cli_status",
      args: {},
      result: { status: "ok", message: "Credential written." },
    },
  });
  assert.equal(tool?.status, "ok");
  assert.equal(tool?.error, undefined);
});

test("an output-error invocation reports err with its errorText", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-invocation",
    toolInvocation: {
      state: "output-error",
      toolCallId: "tc1",
      toolName: "browser_goto",
      args: {},
      errorText: "net::ERR_NAME_NOT_RESOLVED",
    },
  });
  assert.equal(tool?.status, "err");
  assert.equal(tool?.error, "net::ERR_NAME_NOT_RESOLVED");
});

test("an explicit error field reports err regardless of state", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-search",
    toolCallId: "tc1",
    state: "output-available",
    input: { q: "x" },
    output: { hits: [] },
    error: { message: "quota exhausted" },
  });
  assert.equal(tool?.status, "err");
  assert.equal(tool?.error, "quota exhausted");
});

test("a declined call reports err with a decline message", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-invocation",
    toolInvocation: {
      state: "output-denied",
      toolCallId: "tc1",
      toolName: "send_email",
      args: {},
    },
  });
  assert.equal(tool?.status, "err");
  assert.equal(tool?.error, "The tool call was declined.");
});

test("a v5 part with output-available and a string output is ok", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-execute_command",
    toolCallId: "tc1",
    state: "output-available",
    input: { command: "ls" },
    output: "a.txt\nb.txt",
  });
  assert.equal(tool?.status, "ok");
  assert.equal(tool?.name, "execute_command");
  assert.equal(tool?.error, undefined);
});

test("a call without a result yet is running", async () => {
  const { toolCallFromPart } = await load();
  const tool = toolCallFromPart({
    type: "tool-invocation",
    toolInvocation: {
      state: "call",
      toolCallId: "tc1",
      toolName: "read_file",
      args: { path: "a.md" },
    },
  });
  assert.equal(tool?.status, "running");
  assert.equal(tool?.output, undefined);
});
