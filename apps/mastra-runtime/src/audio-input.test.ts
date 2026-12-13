import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { audioInputRoutes } from "./audio-input.js";
import type { RuntimeEnv } from "./config.js";
import { loadRuntimeSecretStore, readRuntimeSecretValues, type RuntimeSecretStore } from "./secrets.js";

async function fixture(t: TestContext, fetcher?: typeof fetch) {
  const root = await mkdtemp(join(tmpdir(), "audio-input-test-"));
  const original = process.env.AUDIO_INPUT_ENABLED;
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
    if (original === undefined) delete process.env.AUDIO_INPUT_ENABLED;
    else process.env.AUDIO_INPUT_ENABLED = original;
  });
  const env: RuntimeEnv = {
    tenantId: "tenant-a", root, port: 8080, gatewaySecret: "test-gateway",
    defaultModel: "openai/gpt-5.4-mini", sandboxIsolation: "none",
    auditIngestUrl: null, agentOsApiUrl: null,
    slack: { encryptionKey: null, publicBaseUrl: null },
  };
  const store = await loadRuntimeSecretStore(env);
  const app = new Hono().route("/admin/audio-input", audioInputRoutes({
    env, store, fetch: fetcher ?? (async () => { throw new Error("unexpected paid request"); }),
  }));
  return { app, store, env };
}
function configure(store: RuntimeSecretStore) {
  store.payload.records.llm = { OPENAI_API_KEY: { value: "saved-tenant-key", updatedAt: "now" } };
  store.payload.records.catalog = { AUDIO_INPUT_ENABLED: { value: "true", updatedAt: "now" } };
}
const record = (app: Hono, body: RequestInit["body"] = "audio", mime = "audio/webm;codecs=opus") => app.request("/admin/audio-input/transcriptions", {
  method: "POST", headers: { "content-type": mime, "x-audio-input-user-id": "member-a" }, body,
});
const save = (app: Hono, enabled: boolean) => app.request("/admin/audio-input", {
  method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled }),
});

test("default is off; enabling requires a saved key, never a platform environment key", async (t) => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "platform-key";
  t.after(() => { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; });
  const { app } = await fixture(t);
  assert.deepEqual(await (await app.request("/admin/audio-input")).json(), { enabled: false, hasKey: false, supported: true });
  assert.equal((await save(app, true)).status, 409);
  assert.equal((await record(app)).status, 403);
});

test("enable/disable persists in the encrypted store, with no key returned", async (t) => {
  const { app, store, env } = await fixture(t);
  configure(store);
  assert.equal((await save(app, true)).status, 200);
  let reloaded = await loadRuntimeSecretStore(env);
  assert.equal(readRuntimeSecretValues(reloaded, "catalog").AUDIO_INPUT_ENABLED, "true");
  assert.doesNotMatch(await readFile(store.path, "utf8"), /saved-tenant-key/);
  assert.equal((await save(app, false)).status, 200);
  reloaded = await loadRuntimeSecretStore(env);
  assert.equal(readRuntimeSecretValues(reloaded, "catalog").AUDIO_INPUT_ENABLED, undefined);
  assert.equal((await record(app)).status, 403);
});

test("uses the saved key, gpt-transcribe and a named file for Safari and Chromium recordings", async (t) => {
  let calls = 0;
  const { app, store } = await fixture(t, async (url, init) => {
    calls++;
    assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer saved-tenant-key");
    assert.ok(init?.signal);
    const form = init?.body as FormData;
    assert.equal(form.get("model"), "gpt-transcribe");
    assert.equal(form.has("response_format"), false);
    const file = form.get("file") as File;
    assert.match(file.name, /^recording\.(webm|mp4)$/);
    assert.equal(await file.text(), "audio");
    return Response.json({ text: "  日本語 中文 English  " });
  });
  configure(store);
  for (const mime of ["audio/webm;codecs=opus", "audio/mp4"]) {
    assert.deepEqual(await (await record(app, "audio", mime)).json(), { text: "日本語 中文 English" });
  }
  assert.equal(calls, 2);
  delete store.payload.records.llm!.OPENAI_API_KEY;
  assert.equal((await record(app)).status, 409);
  assert.equal(calls, 2);
});

test("invalid, empty, and oversized recordings are rejected before OpenAI", async (t) => {
  const { app, store } = await fixture(t);
  configure(store);
  assert.equal((await record(app, "x", "text/plain")).status, 415);
  assert.equal((await record(app, "")).status, 400);
  assert.equal((await record(app, new Uint8Array(4_000_001))).status, 413);
});

test("provider errors are reduced to fixed codes without leaking keys or transcripts", async (t) => {
  for (const [status, code] of [[401, "invalid_key"], [429, "rate_limited"], [500, "failed"]] as const) {
    const { app, store } = await fixture(t, async () => Response.json({ error: "private saved-tenant-key" }, { status }));
    configure(store);
    assert.deepEqual(await (await record(app)).json(), { code });
  }
});

test("failed settings writes leave the old disabled state intact", async (t) => {
  const { app, store } = await fixture(t);
  configure(store);
  delete store.payload.records.catalog!.AUDIO_INPUT_ENABLED;
  store.path = "/dev/null/cannot-write";
  assert.equal((await save(app, true)).status, 503);
  assert.equal((await record(app)).status, 403);
});

test("concurrent and per-member request limits bound paid transcription", async (t) => {
  const pending: Array<(response: Response) => void> = [];
  const { app, store } = await fixture(t, async () => new Promise((resolve) => pending.push(resolve)));
  configure(store);
  const first = [record(app), record(app), record(app)];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await record(app)).status, 429);
  pending.forEach((resolve) => resolve(Response.json({ text: "ok" })));
  await Promise.all(first);

  const fast = await fixture(t, async () => Response.json({ text: "ok" }));
  configure(fast.store);
  for (let i = 0; i < 10; i++) assert.equal((await record(fast.app)).status, 200);
  assert.equal((await record(fast.app)).status, 429);
});
