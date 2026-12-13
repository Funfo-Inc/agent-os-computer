import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { resolveModelConfig } from "@mastra/core/llm";

import {
  FALLBACK_ALERT_COOLDOWN_MS,
  reportFallbackUsed,
  resetFallbackAlertState,
  watchFallbackModel,
} from "./codex-fallback-alert";

// The control plane is stubbed via global fetch, env via process.env — same
// shape as the ask_user tool's test.

const ALERT = {
  agentSlug: "lark-c639fcc9",
  primaryModel: "codex/gpt-5.6-terra",
  fallbackModel: "openai/gpt-5.6-terra",
};

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};
let posts: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];

function stubFetch(status = 200) {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    posts.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      auth: headers.get("x-mastra-auth"),
    });
    return new Response("", { status });
  }) as typeof globalThis.fetch;
}

beforeEach(() => {
  for (const key of ["TENANT_ID", "FUNFO_GATEWAY_SECRET", "APP_URL", "MASTRA_ROOT"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.TENANT_ID = "00000000-0000-0000-0000-00000000t3st";
  process.env.FUNFO_GATEWAY_SECRET = "test-secret";
  process.env.APP_URL = "https://agent-os.test";
  posts = [];
  resetFallbackAlertState();
  stubFetch();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetFallbackAlertState();
});

test("an alert posts the failover to the control plane", async () => {
  await reportFallbackUsed(ALERT);

  assert.equal(posts.length, 1);
  const [post] = posts;
  assert.ok(post);
  assert.equal(post.url, "https://agent-os.test/api/runtime/model-fallback");
  assert.equal(post.auth, "test-secret");
  assert.deepEqual(post.body, {
    tenantId: "00000000-0000-0000-0000-00000000t3st",
    agentSlug: "lark-c639fcc9",
    primaryModel: "codex/gpt-5.6-terra",
    fallbackModel: "openai/gpt-5.6-terra",
  });
});

test("repeat failovers inside the cooldown post once", async () => {
  // The real episode is thousands of calls: every model call rides the
  // fallback until the subscription's quota resets.
  for (let i = 0; i < 50; i++) await reportFallbackUsed(ALERT);
  assert.equal(posts.length, 1);
});

test("concurrent failovers post once", async () => {
  await Promise.all(Array.from({ length: 8 }, () => reportFallbackUsed(ALERT)));
  assert.equal(posts.length, 1);
});

test("a failover after the cooldown alerts again", async () => {
  const realNow = Date.now;
  try {
    let now = 1_760_000_000_000;
    Date.now = () => now;
    await reportFallbackUsed(ALERT);
    now += FALLBACK_ALERT_COOLDOWN_MS + 1;
    await reportFallbackUsed(ALERT);
  } finally {
    Date.now = realNow;
  }
  assert.equal(posts.length, 2);
});

test("a control-plane rejection never throws at the caller", async () => {
  stubFetch(500);
  await reportFallbackUsed(ALERT);
  assert.equal(posts.length, 1);
});

test("a missing control-plane URL logs instead of posting", async () => {
  delete process.env.APP_URL;
  await reportFallbackUsed(ALERT);
  assert.equal(posts.length, 0);
});

test("the watched model stays a usable language model", () => {
  const model = watchFallbackModel("openai/gpt-5.6-terra", {
    agentSlug: "lark-c639fcc9",
    primaryModel: "codex/gpt-5.6-terra",
  });
  // Mastra reads these off the resolved model (`prepareModels`), and its
  // `resolveModelConfig` only passes the model through untouched when the
  // instanceof holds — the proxy must not break either.
  assert.equal(model.modelId, "gpt-5.6-terra");
  assert.equal(model.specificationVersion, "v2");
  assert.equal(typeof model.doStream, "function");
});

test("Mastra resolves the watched model to itself", async () => {
  const model = watchFallbackModel("openai/gpt-5.6-terra", {
    agentSlug: "lark-c639fcc9",
    primaryModel: "codex/gpt-5.6-terra",
  });
  // The wrapper only works because `resolveModelConfig` returns a
  // ModelRouterLanguageModel untouched and the proxy keeps that instanceof —
  // anything else (re-wrapping in AISDKV5LanguageModel, say) would resolve to
  // a different object and the alert would never fire. Pin the assumption so a
  // Mastra upgrade that changes it fails here rather than silently in prod.
  const resolved = await resolveModelConfig(model as never);
  assert.equal(resolved, model as never);
  // `openai` (not `openai.responses`) is the metered lane in the trace store —
  // the same provider split the billing analysis reads.
  assert.equal((resolved as { provider?: string }).provider, "openai");
});

test("wrapping a model does not alert on its own", () => {
  watchFallbackModel("openai/gpt-5.6-terra", {
    agentSlug: "lark-c639fcc9",
    primaryModel: "codex/gpt-5.6-terra",
  });
  // Mastra resolves every fallback entry up front, so building the model must
  // stay silent — only an actual call means the subscription gave out.
  assert.equal(posts.length, 0);
});

test("calling the watched model alerts once, naming the agent", async () => {
  const model = watchFallbackModel("openai/gpt-5.6-terra", {
    agentSlug: "lark-c639fcc9",
    primaryModel: "codex/gpt-5.6-terra",
  });
  // The call itself needs no network: the alert fires before the model runs,
  // and a rejected model call must not swallow it.
  await Promise.allSettled([
    (model.doStream as (o: unknown) => Promise<unknown>)({}),
    (model.doGenerate as (o: unknown) => Promise<unknown>)({}),
  ]);

  const alerts = posts.filter((p) => p.url.endsWith("/api/runtime/model-fallback"));
  assert.equal(alerts.length, 1);
  const [alert] = alerts;
  assert.ok(alert);
  assert.equal(alert.body.agentSlug, "lark-c639fcc9");
  assert.equal(alert.body.primaryModel, "codex/gpt-5.6-terra");
  assert.equal(alert.body.fallbackModel, "openai/gpt-5.6-terra");
});
