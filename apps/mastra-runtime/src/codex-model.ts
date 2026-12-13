import { randomUUID } from "node:crypto";

import { createOpenAI } from "@ai-sdk/openai";

import type { RuntimeEnv } from "./config.js";
import { withSafeHeaders } from "./header-safety.js";
import { withGenerateViaStream } from "./generate-via-stream.js";

/**
 * Resolve a `codex/<model>` agent model into an AI-SDK provider bound to the
 * tenant's connected ChatGPT (Codex) subscription, for the runtime lane.
 *
 * The runtime can't read the control-plane DB, so it pulls a short-lived access
 * token (and the `chatgpt-account-id` header value) from
 * `POST {agentOsApiUrl}/api/runtime/llm-oauth/token` using its gateway secret —
 * the same token split as OAuth MCP servers (see mcp-live.ts). The refresh
 * token never reaches the runtime.
 *
 * Codex talks OpenAI's undocumented subscription backend over the Responses
 * API, so we use `@ai-sdk/openai`'s `.responses()` with a custom fetch that
 * injects a fresh token per request (cached, with a 401 refresh retry) —
 * agents are long-lived here, so a token baked in at build time would go stale.
 */

const CODEX_PREFIX = "codex/";
const CODEX_BACKEND = "https://chatgpt.com/backend-api/codex";
/** Re-pull a token this long before its reported expiry. */
const TOKEN_SKEW_MS = 60_000;
/** Tokens without a reported expiry are re-pulled at this cadence. */
const TOKEN_DEFAULT_TTL_MS = 10 * 60 * 1000;

export function isCodexModel(model: string | null | undefined): boolean {
  return typeof model === "string" && model.startsWith(CODEX_PREFIX);
}

/**
 * Env key holding the workspace-wide fallback model for `codex/*` agents. When a
 * codex call fails (usually a subscription usage-limit 429), the agent fails over
 * to this model so work continues. Delivered via the runtime-secrets `catalog`
 * push, so it lands in `process.env` and a fresh `buildAgents` picks it up.
 */
export const CODEX_FALLBACK_ENV_KEY = "CODEX_FALLBACK_MODEL";

// A well-formed AI-SDK registry id: `provider/model`.
const REGISTRY_MODEL_RE = /^[a-z0-9_-]+\/[\w.:-]+$/i;

/**
 * Resolve the workspace's Codex fallback model from the environment, or null if
 * unset/unusable. A `codex/*` value is rejected: it runs on the same ChatGPT
 * subscription, so it shares the exhausted quota and can't help. A malformed
 * value is ignored rather than allowed to break agent construction.
 */
export function codexFallbackModel(
  envSource: NodeJS.ProcessEnv = process.env,
): string | null {
  const raw = envSource[CODEX_FALLBACK_ENV_KEY]?.trim();
  if (!raw) return null;
  if (isCodexModel(raw)) {
    console.warn(
      `[codex-fallback] ignoring ${CODEX_FALLBACK_ENV_KEY}=${raw}: a codex model shares the same subscription quota`,
    );
    return null;
  }
  if (!REGISTRY_MODEL_RE.test(raw)) {
    console.warn(
      `[codex-fallback] ignoring ${CODEX_FALLBACK_ENV_KEY}=${raw}: not a valid provider/model id`,
    );
    return null;
  }
  return raw;
}

type TokenEntry = {
  accessToken: string;
  accountId: string;
  expiresAt: number | null;
  fetchedAt: number;
};
// One token per tenant; the runtime is single-tenant, so this is effectively a
// singleton, but keying by tenant keeps it correct if that ever changes.
const tokenCache = new Map<string, TokenEntry>();

async function pullToken(env: RuntimeEnv): Promise<TokenEntry> {
  if (!env.agentOsApiUrl) {
    throw new Error(
      "Codex subscription models need APP_URL set on this runtime so it can reach the control plane.",
    );
  }
  const res = await fetch(`${env.agentOsApiUrl}/api/runtime/llm-oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-mastra-auth": env.gatewaySecret },
    body: JSON.stringify({ tenantId: env.tenantId }),
  });
  const body = (await res.json().catch(() => null)) as {
    accessToken?: string;
    accountId?: string | null;
    expiresAt?: number | null;
    error?: string;
  } | null;
  if (!res.ok || !body?.accessToken) {
    throw new Error(body?.error ?? `Codex token request failed (${res.status})`);
  }
  return {
    accessToken: body.accessToken,
    accountId: body.accountId ?? "",
    expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : null,
    fetchedAt: Date.now(),
  };
}

async function getToken(env: RuntimeEnv, force = false): Promise<TokenEntry> {
  const cached = tokenCache.get(env.tenantId);
  if (!force && cached) {
    const fresh =
      cached.expiresAt === null
        ? Date.now() - cached.fetchedAt < TOKEN_DEFAULT_TTL_MS
        : cached.expiresAt - Date.now() > TOKEN_SKEW_MS;
    if (fresh) return cached;
  }
  const entry = await pullToken(env);
  tokenCache.set(env.tenantId, entry);
  return entry;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) =>
        p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string"
          ? (p as { text: string }).text
          : "",
      )
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/**
 * The Codex subscription backend has two non-standard requirements the
 * `@ai-sdk/openai` Responses provider doesn't meet, neither exposed on the
 * provider — so we patch the JSON request body at the fetch layer:
 *   1. `store:false` — it's stateless and 400s on the default `store:true`
 *      (`{"detail":"Store must be set to false"}`).
 *   2. a top-level `instructions` — it 400s without one
 *      (`{"detail":"Instructions are required"}`). The AI SDK routes the system
 *      prompt to `developer`-role items in `input` instead, so we lift those
 *      (and any `system` items) out into `instructions`.
 */
function patchCodexBody(init?: RequestInit): RequestInit | undefined {
  if (!init || typeof init.body !== "string") return init;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return init;
  }
  parsed.store = false;
  if (Array.isArray(parsed.input)) {
    const liftSystem = !parsed.instructions;
    const sys: string[] = [];
    const rest: unknown[] = [];
    for (const item of parsed.input as Array<Record<string, unknown>>) {
      if (!item) continue;
      // store:false ⇒ reasoning items can't be referenced/persisted, and we
      // don't round-trip encrypted_content, so drop them (the backend 400s on
      // an `rs_…` id it never stored). Catches both inline reasoning and any
      // `item_reference` to one.
      if (item.type === "reasoning" || (typeof item.id === "string" && item.id.startsWith("rs_"))) {
        continue;
      }
      // The Codex backend requires a top-level `instructions`; the AI SDK routes
      // the system prompt to developer/system items instead, so lift them out.
      if (liftSystem && (item.role === "developer" || item.role === "system")) {
        sys.push(textOf(item.content));
        continue;
      }
      rest.push(item);
    }
    if (liftSystem && sys.length) parsed.instructions = sys.filter(Boolean).join("\n\n");
    parsed.input = rest;
  }
  return { ...init, body: JSON.stringify(parsed) };
}

export function buildCodexModel(env: RuntimeEnv, modelString: string) {
  const modelId = modelString.slice(CODEX_PREFIX.length);
  const codexFetch = async (
    url: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const apply = async (force: boolean) => {
      const token = await getToken(env, force);
      // `new Headers` throws outright on a value outside the ByteString range,
      // which on this lane would happen before the request ever reaches the
      // global fetch wrapper that normally guards this (header-safety.ts).
      const headers = new Headers(withSafeHeaders(init)?.headers);
      headers.set("authorization", `Bearer ${token.accessToken}`);
      if (token.accountId) headers.set("chatgpt-account-id", token.accountId);
      return fetch(url, { ...patchCodexBody(init), headers });
    };
    const res = await apply(false);
    // One retry with a force-refreshed token covers tokens revoked out-of-band.
    return res.status === 401 ? apply(true) : res;
  };

  const provider = createOpenAI({
    baseURL: CODEX_BACKEND,
    // The bearer is set per-request by `codexFetch`; the SDK still requires a
    // non-empty apiKey to construct the provider.
    apiKey: "codex-subscription",
    headers: {
      originator: "codex_cli_rs",
      "OpenAI-Beta": "responses=experimental",
      session_id: randomUUID(),
    },
    fetch: codexFetch as typeof fetch,
  });
  // The backend is streaming-only, so `doGenerate` (Mastra's
  // `agent.generate()`, which agent evaluation runs agents with) streams too.
  return withGenerateViaStream(provider.responses(modelId));
}
