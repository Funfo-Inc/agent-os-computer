import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { RuntimeEnv } from "./config.js";
import { patchRuntimeSecrets, readRuntimeSecretValues, type RuntimeSecretStore } from "./secrets.js";

const ENABLED_KEY = "AUDIO_INPUT_ENABLED";
const MAX_BYTES = 4_000_000;
const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav",
};

/** Mounted behind gateway authentication. Only the control plane grants members access. */
export function audioInputRoutes(input: {
  env: RuntimeEnv;
  store: RuntimeSecretStore;
  fetch?: typeof fetch;
}) {
  const app = new Hono();
  // Resolve the SAVED tenant key, never a platform or bootstrap environment key.
  const key = () => {
    const llm = readRuntimeSecretValues(input.store, "llm").OPENAI_API_KEY?.trim();
    const catalog = readRuntimeSecretValues(input.store, "catalog").OPENAI_API_KEY?.trim();
    return llm || catalog || "";
  };
  const settings = () => ({
    enabled: readRuntimeSecretValues(input.store, "catalog")[ENABLED_KEY] === "true",
    hasKey: Boolean(key()),
    supported: true,
  });
  let active = 0;
  let saving = false;
  const recent = new Map<string, { start: number; count: number }>();

  app.get("/", (c) => c.json(settings()));
  app.use("/*", bodyLimit({ maxSize: MAX_BYTES, onError: (c) => c.json({ code: "too_large" }, 413) }));
  app.put("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.enabled !== "boolean") return c.json({ code: "invalid_setting" }, 400);
    if (body.enabled && !key()) return c.json({ code: "missing_key" }, 409);
    if (saving) return c.json({ code: "busy" }, 429);
    saving = true;
    const previous = input.store.payload.records.catalog?.[ENABLED_KEY];
    const previousEnv = process.env[ENABLED_KEY];
    try {
      await patchRuntimeSecrets({
        env: input.env, store: input.store, namespace: "catalog",
        patch: { [ENABLED_KEY]: body.enabled ? "true" : null }, source: "audio-input",
      });
      return c.json(settings());
    } catch {
      // The secret helper updates memory before writing; a failed disk write
      // must not silently enable spending after the UI reported a failed save.
      const catalog = input.store.payload.records.catalog;
      if (catalog) {
        if (previous) catalog[ENABLED_KEY] = previous;
        else delete catalog[ENABLED_KEY];
      }
      if (previousEnv === undefined) delete process.env[ENABLED_KEY];
      else process.env[ENABLED_KEY] = previousEnv;
      return c.json({ code: "unavailable" }, 503);
    } finally {
      saving = false;
    }
  });
  app.post("/transcriptions", async (c) => {
    if (saving) return c.json({ code: "busy" }, 429);
    if (!settings().enabled) return c.json({ code: "disabled" }, 403);
    const apiKey = key();
    if (!apiKey) return c.json({ code: "missing_key" }, 409);
    const mime = (c.req.header("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    const extension = EXTENSIONS[mime];
    if (!extension) return c.json({ code: "invalid_audio" }, 415);
    if (active >= 3) return c.json({ code: "busy" }, 429);
    // The control plane supplies the authenticated member id, never a browser's header.
    const user = c.req.header("x-audio-input-user-id");
    if (!user) return c.json({ code: "forbidden" }, 403);
    const now = Date.now();
    for (const [id, entry] of recent) if (now - entry.start >= 60_000) recent.delete(id);
    const rate = recent.get(user) ?? { start: now, count: 0 };
    if (rate.count >= 10) return c.json({ code: "busy" }, 429);
    rate.count += 1;
    recent.set(user, rate);
    active += 1;
    try {
      const bytes = await c.req.arrayBuffer();
      if (!bytes.byteLength) return c.json({ code: "empty" }, 400);
      if (bytes.byteLength > MAX_BYTES) return c.json({ code: "too_large" }, 413);
      const form = new FormData();
      form.set("model", "gpt-transcribe");
      form.set("file", new Blob([bytes], { type: mime }), `recording.${extension}`);
      // No SDK response_format inference: gpt-transcribe uses its default JSON response.
      const response = await (input.fetch ?? fetch)("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form,
        signal: AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(45_000)]),
      });
      // Provider bodies can include credential fragments. Return only fixed codes.
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 401 || response.status === 403) return c.json({ code: "invalid_key" }, 422);
        if (response.status === 429) return c.json({ code: "rate_limited" }, 429);
        return c.json({ code: "failed" }, 502);
      }
      const body = await response.json() as { text?: unknown };
      const text = typeof body.text === "string" ? body.text.trim() : "";
      return text ? c.json({ text }) : c.json({ code: "empty" }, 422);
    } catch {
      return c.json({ code: "failed" }, 502);
    } finally {
      active -= 1;
    }
  });
  return app;
}
