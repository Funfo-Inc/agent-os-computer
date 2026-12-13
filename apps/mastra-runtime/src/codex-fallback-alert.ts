/**
 * Owner alert for the Codex usage-limit failover.
 *
 * `CODEX_FALLBACK_MODEL` keeps agents working when the ChatGPT subscription
 * hits its usage limit (see `codex-model.ts`), but the switch is silent and
 * every call after it bills the workspace's `OPENAI_API_KEY` instead of the
 * flat-rate subscription. Nothing surfaced it: Mastra swallows the codex 429
 * inside its own retry list, so the runs still read as successes, and the
 * usage page prices only the models Mastra knows, so the spend can show as
 * `$—`. This module closes that gap by telling the control plane the first
 * time the fallback actually runs; the control plane notifies the owner.
 *
 * Detection is the fallback model itself, not the codex error. Mastra resolves
 * EVERY entry of a fallback list up front (`Agent.prepareModels` maps the
 * array through `Promise.all`), so hooking model resolution would fire on runs
 * that never leave the subscription. `watchFallbackModel` instead wraps the
 * resolved model and reports from `doStream`/`doGenerate` — the moment the
 * fallback issues a request, and only then.
 *
 * Everything here is best-effort: an alert must never fail, slow, or change
 * the agent turn that produced it.
 */
import { ModelRouterLanguageModel } from "@mastra/core/llm";

import { loadEnv } from "./config.js";
import { callAgentOsApi } from "./tool-http.js";

/**
 * Minimum gap between alerts from this process.
 *
 * The failover repeats for every model call while the subscription is out —
 * the 2026-08-15 episode was ~20 fallback calls per run, all day — so
 * this is an episode alert, not a per-call one. Six hours is longer than a
 * ChatGPT rolling usage window, so a workspace that stays over its limit gets
 * a handful of reminders a day rather than thousands. The control plane
 * applies the same window across restarts (this counter is per process).
 */
export const FALLBACK_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/** Give up quickly: the agent's turn is waiting on the model call behind this. */
const POST_TIMEOUT_MS = 5_000;

export type FallbackAlert = {
  /** The agent whose call failed over — the one named in the notification. */
  agentSlug: string;
  /** The `codex/*` model the agent is configured with. */
  primaryModel: string;
  /** The API-key model it fell over to. */
  fallbackModel: string;
};

let lastAlertAt: number | null = null;

/** Test seam: forget the cooldown so each case starts cold. */
export function resetFallbackAlertState(): void {
  lastAlertAt = null;
}

/**
 * Post one alert to the control plane, at most once per cooldown window.
 *
 * Returns the promise so tests can await delivery; callers fire and forget.
 */
export function reportFallbackUsed(alert: FallbackAlert): Promise<void> {
  const now = Date.now();
  if (lastAlertAt !== null && now - lastAlertAt < FALLBACK_ALERT_COOLDOWN_MS) {
    return Promise.resolve();
  }
  // Claim the window before awaiting: the failover hits concurrent runs, and a
  // gap here would post one alert per in-flight call.
  lastAlertAt = now;
  return deliver(alert).catch((err) => {
    console.warn("[codex-fallback] owner alert failed", err);
  });
}

async function deliver(alert: FallbackAlert): Promise<void> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    // No control plane configured (local dev): the log is the alert.
    console.warn(
      `[codex-fallback] ${alert.agentSlug} switched to ${alert.fallbackModel} — no APP_URL, owner not notified`,
    );
    return;
  }
  console.warn(
    `[codex-fallback] ${alert.agentSlug} switched from ${alert.primaryModel} to ${alert.fallbackModel} — notifying the agent computer owner`,
  );
  const res = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/model-fallback`,
    env.gatewaySecret,
    {
      tenantId: env.tenantId,
      agentSlug: alert.agentSlug,
      primaryModel: alert.primaryModel,
      fallbackModel: alert.fallbackModel,
    },
    { timeoutMs: POST_TIMEOUT_MS },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.warn(
      `[codex-fallback] owner alert rejected (HTTP ${res.status}): ${detail.slice(0, 300)}`,
    );
  }
}

/** The model methods whose invocation proves the fallback actually ran. */
const CALL_METHODS = new Set(["doStream", "doGenerate"]);

/**
 * Resolve `fallbackModel` the way Mastra would for a bare registry string, and
 * wrap it so its first call reports the failover.
 *
 * The wrapper is a `Proxy` over the real `ModelRouterLanguageModel`, so it
 * stays an `instanceof` of the class Mastra checks for (`resolveModelConfig`
 * returns it untouched, `prepareModels` reads `config.headers` off it) and
 * every property but the two call methods passes straight through. Methods are
 * applied to the target, not the proxy, so the class's private fields resolve.
 *
 * Resolving here rather than handing Mastra the string is deliberate and
 * equivalent: `resolveModelConfig` does `new ModelRouterLanguageModel(id,
 * customGateways)`, and this runtime registers no custom gateways.
 */
export function watchFallbackModel(
  fallbackModel: string,
  context: { agentSlug: string; primaryModel: string },
): ModelRouterLanguageModel {
  const model = new ModelRouterLanguageModel(fallbackModel);
  return new Proxy(model, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof prop !== "string" || !CALL_METHODS.has(prop)) {
        return value;
      }
      if (typeof value !== "function") return value;
      const call = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        void reportFallbackUsed({ ...context, fallbackModel });
        return call.apply(target, args);
      };
    },
  }) as ModelRouterLanguageModel;
}
