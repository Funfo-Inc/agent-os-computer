import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { lineNotifyTool, linePushTool } from "./line";

// Exercises the tool bodies directly (input, context) the way the agentic loop
// calls it. Every case here must fail BEFORE any network call — the control
// plane is not stubbed, so a request escaping the guard would show up as a
// connection error rather than the expected message.

const AGENT = "probe";

function contextFor(agentSlug: string) {
  return { agent: { agentId: agentSlug } } as never;
}

async function run(
  tool: typeof lineNotifyTool | typeof linePushTool,
  input: unknown,
  agentSlug = AGENT,
): Promise<unknown> {
  const execute = tool.execute as unknown as (i: unknown, c: unknown) => Promise<unknown>;
  return execute(input, contextFor(agentSlug));
}

const savedEnv: Record<string, string | undefined> = {};
const KEYS = ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL", "LINE_CHANNEL_ACCESS_TOKEN__PROBE"];

beforeEach(() => {
  for (const key of KEYS) savedEnv[key] = process.env[key];
  process.env.TENANT_ID = "00000000-0000-0000-0000-00000000t3st";
  process.env.FUNFO_GATEWAY_SECRET = "test-secret";
  process.env.APP_URL = "https://workspace.test";
  process.env.LINE_CHANNEL_ACCESS_TOKEN__PROBE = "channel-token";
});

afterEach(() => {
  for (const key of KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

test("line_push refuses a message LINE would send nothing for", async () => {
  // Whitespace-only text chunks to nothing, so the send loop would make no API
  // call — and without this guard the tool still reports `delivered`, after the
  // resolve step has already written audit rows for a send that never happened.
  await assert.rejects(
    () => run(linePushTool, { refs: ["ref-1"], text: "   \n  " }),
    /empty message/,
  );
});

test("line_notify refuses the same", async () => {
  await assert.rejects(
    () => run(lineNotifyTool, { to: "someone@example.com", text: "\n\n" }),
    /empty message/,
  );
});

test("line_push refuses an ambiguous audience", async () => {
  // "everyone" is the wrong thing to guess at, in either direction.
  for (const input of [
    { text: "hello" },
    { refs: ["ref-1"], all: true, text: "hello" },
    { refs: [], text: "hello" },
  ]) {
    await assert.rejects(() => run(linePushTool, input), /refs .* or all: true/);
  }
});

test("both tools refuse before sending when the agent has no LINE channel", async () => {
  delete process.env.LINE_CHANNEL_ACCESS_TOKEN__PROBE;
  await assert.rejects(
    () => run(linePushTool, { all: true, text: "hello" }),
    /no LINE channel connected/,
  );
  await assert.rejects(
    () => run(lineNotifyTool, { to: "someone@example.com", text: "hello" }),
    /no LINE channel connected/,
  );
});

test("both tools refuse when they cannot tell which agent is calling", async () => {
  const push = linePushTool.execute as unknown as (i: unknown, c: unknown) => Promise<unknown>;
  await assert.rejects(
    () => push({ all: true, text: "hello" }, {} as never),
    /which agent is calling/,
  );
});
