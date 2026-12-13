import assert from "node:assert/strict";
import { test } from "node:test";

import { RequestContext } from "@mastra/core/request-context";

import { laneHeaderOptions, type RuntimeAgentConfig } from "./agents.js";
import { RETRY_ON_NEXT_MODEL_KEY } from "./eval-model.js";
import { LOCALE_HEADER, NOTICE_HEADER } from "./lane-fallback-model.js";

function row(channels: RuntimeAgentConfig["channels"], model = "codex/gpt-6.1-sol"): RuntimeAgentConfig {
  return { slug: "support", model, channels } as RuntimeAgentConfig;
}

function lineTurn(isDM: boolean, extra: Record<string, unknown> = {}): RequestContext {
  const context = new RequestContext();
  context.set("channel", { platform: "line", isDM, threadId: "line:U1", messageId: "m1" });
  for (const [key, value] of Object.entries(extra)) context.set(key, value);
  return context;
}

const OPEN_LINE = { line: { enabled: true, dmPolicy: "open" as const } };
const PAIRED_LINE = { line: { enabled: true, dmPolicy: "paired" as const } };

test("a customer on a public LINE account gets no model-switch note", () => {
  assert.deepEqual(laneHeaderOptions(row(OPEN_LINE), lineTurn(true)), {
    modelSettings: { headers: { [NOTICE_HEADER]: "off" } },
  });
  // Every LINE group is public, whatever the 1-on-1 setting.
  assert.deepEqual(laneHeaderOptions(row(PAIRED_LINE), lineTurn(false)), {
    modelSettings: { headers: { [NOTICE_HEADER]: "off" } },
  });
});

test("a member on a paired LINE line still reads the note", () => {
  assert.deepEqual(laneHeaderOptions(row(PAIRED_LINE), lineTurn(true)), {});
  assert.deepEqual(laneHeaderOptions(row(PAIRED_LINE), lineTurn(true, { locale: "ja" })), {
    modelSettings: { headers: { [LOCALE_HEADER]: "ja" } },
  });
});

test("a second attempt on a public LINE account is quiet on the model it steps down to", () => {
  const retry = lineTurn(true, { [RETRY_ON_NEXT_MODEL_KEY]: "support" });
  assert.deepEqual(laneHeaderOptions(row(OPEN_LINE), retry), {
    modelSettings: { headers: { [NOTICE_HEADER]: "off" } },
  });
});

test("a model with no lane gets no headers, since nothing would remove them", () => {
  assert.deepEqual(laneHeaderOptions(row(OPEN_LINE, "custom/my-model"), lineTurn(true)), {});
});
