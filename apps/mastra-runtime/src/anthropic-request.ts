/**
 * The request shape each Anthropic model needs, applied per model at call
 * time.
 *
 * The Claude lineup no longer takes one shape. Opus/Sonnet 4.6 and newer, the
 * Fable/Mythos line and Haiku 5.5 think adaptively: `thinking: {type:
 * "enabled", budget_tokens}` is a 400 on Opus 4.7+, Sonnet 5+, Fable 5.1 and
 * Haiku 5.5. Haiku 4.5 is the other way round — it has no adaptive mode and
 * still thinks only on a token budget. One agent's request can reach both,
 * because a fallback (lane-fallback-model.ts) re-issues the SAME call options
 * to another model, and a Codex agent's configured fallback can be any id. So
 * the thinking config is set here, on each resolved model, from that model's
 * own id — not once per agent from the agent's model.
 *
 * Three more things ride along:
 *
 *  - Output room. Mastra's bundled Anthropic provider only knows the models
 *    up to Opus 4.7; for any newer id it falls back to `max_tokens: 4096`,
 *    and `max_tokens` caps thinking AND reply together, so a Fable 5.1 turn
 *    would truncate mid-answer. Adaptive models get 128k (their output cap,
 *    and what Mastra already sends Opus 4.7) unless the call set a limit.
 *
 *  - Preserved thinking. Fable 5.1, Opus 5.5, Sonnet 5.5 and Haiku 5.5 bind
 *    each thinking block to the exact conversation prefix that produced it,
 *    and for Anthropic accounts created on/after 2026-08-31 a replayed block
 *    whose prefix changed is a 400. This runtime's history is not append-only
 *    (memory keeps the last N messages, so the front slides off), and the
 *    workspace's key may belong to such an account. So these requests ask for
 *    `drop_block`: a stale block is dropped instead of failing the turn. That
 *    takes two things, the beta header (set in shapeAnthropicCall) and
 *    `thinking.block_binding` in the body (see withThinkingBlockBinding). The
 *    header alone only permits the field, and leaves the 400 in place.
 *
 *  - Prompt caching. Claude only caches when a request asks, unlike OpenAI, and
 *    an agent's turn resends its whole prompt on every step of its tool loop.
 *    See withAutomaticPromptCache.
 */
import type { LaneLanguageModel } from "./lane-fallback-model.js";

/** Output ceiling for adaptive-thinking models (thinking + reply). */
export const ADAPTIVE_MAX_OUTPUT_TOKENS = 128_000;

/** Thinking budget for the budget-only models (Haiku 4.5 and older). */
export const BUDGET_THINKING_TOKENS = 2048;

/** Permits `thinking.block_binding` on a request to a preserved-thinking model. */
export const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";

export type AnthropicThinking =
  | { type: "adaptive"; display: "summarized" }
  | { type: "enabled"; budgetTokens: number };

/** The bare Claude id (`claude-…`) of an `anthropic/…` model, else null. */
function claudeId(model: string): string | null {
  const id = model.trim().toLowerCase();
  return id.startsWith("anthropic/") ? id.slice("anthropic/".length) : null;
}

/**
 * True for the models that think adaptively and reject a thinking budget:
 * the Fable/Mythos line, Opus/Sonnet from 4.6 on, and Haiku from 5 on. Haiku
 * 4.5, and anything older or unrecognized, keeps the budget shape.
 */
export function usesAdaptiveThinking(model: string): boolean {
  const id = claudeId(model);
  if (!id) return false;
  if (/^claude-(fable|mythos)-/.test(id)) return true;
  const match = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(id);
  if (!match) return false;
  const major = Number(match[2]);
  const minor = match[3] ? Number(match[3]) : 0;
  if (match[1] === "haiku") return major >= 5;
  return major > 4 || (major === 4 && minor >= 6);
}

/** Models whose thinking blocks are bound to the conversation prefix. */
export function usesPreservedThinking(model: string): boolean {
  const id = claudeId(model);
  return id !== null && /^claude-(fable-5-1|mythos-5-1|opus-5-5|sonnet-5-5|haiku-5-5)(?:-|$)/.test(id);
}

/**
 * The thinking config for `model`. Summarized display keeps reasoning text
 * streaming (the socket stays warm through a long think, and the chat shows
 * it); the newer models default to `omitted`, which streams empty blocks.
 */
export function anthropicThinking(model: string): AnthropicThinking {
  return usesAdaptiveThinking(model)
    ? { type: "adaptive", display: "summarized" }
    : { type: "enabled", budgetTokens: BUDGET_THINKING_TOKENS };
}

type CallOptions = {
  maxOutputTokens?: number;
  headers?: Record<string, string | undefined>;
  providerOptions?: Record<string, Record<string, unknown> | undefined>;
  [field: string]: unknown;
};
type AnyModel = {
  specificationVersion: string;
  provider: string;
  modelId: string;
  supportedUrls: unknown;
  doGenerate(options: CallOptions): PromiseLike<unknown>;
  doStream(options: CallOptions): PromiseLike<unknown>;
};

/** `options` reshaped for `model`: its thinking, output room and betas. */
export function shapeAnthropicCall<T extends CallOptions>(model: string, options: T): T & CallOptions {
  const providerOptions = options.providerOptions ?? {};
  const shaped: T & CallOptions = {
    ...options,
    providerOptions: {
      ...providerOptions,
      anthropic: { ...providerOptions.anthropic, thinking: anthropicThinking(model) },
    },
  };
  if (usesAdaptiveThinking(model) && options.maxOutputTokens == null) {
    shaped.maxOutputTokens = ADAPTIVE_MAX_OUTPUT_TOKENS;
  }
  if (usesPreservedThinking(model)) {
    const betas = (options.headers?.["anthropic-beta"] ?? "")
      .split(",")
      .map((beta) => beta.trim())
      .filter((beta) => beta !== "" && beta !== THINKING_BINDING_BETA);
    shaped.headers = {
      ...options.headers,
      "anthropic-beta": [...betas, THINKING_BINDING_BETA].join(","),
    };
  }
  return shaped;
}

/**
 * `init` with `drop_block` set, for a Messages request that carries the binding
 * beta. It happens here, on the outgoing request, because the provider Mastra
 * bundles rebuilds `thinking` from a fixed list of fields, so `block_binding`
 * can't travel in providerOptions. outbound-retry-fetch.ts calls this on every
 * request; anything else passes through untouched.
 *
 * Sending the field also opts an older account into the check, so a stale
 * block is dropped there too rather than reaching the model.
 */
export function withThinkingBlockBinding(url: URL | null, init: RequestInit | undefined): RequestInit | undefined {
  if (url?.hostname !== "api.anthropic.com" || url.pathname !== "/v1/messages") return init;
  if (typeof init?.body !== "string") return init;
  const betas = new Headers(init.headers).get("anthropic-beta") ?? "";
  if (!betas.split(",").some((beta) => beta.trim() === THINKING_BINDING_BETA)) return init;
  let body: { thinking?: { type?: unknown } } | null;
  try {
    body = JSON.parse(init.body) as typeof body;
  } catch {
    return init;
  }
  // The API refuses `block_binding` next to anything but adaptive thinking.
  if (body?.thinking?.type !== "adaptive") return init;
  return {
    ...init,
    body: JSON.stringify({
      ...body,
      thinking: { ...body.thinking, block_binding: { prefix_mismatch_behavior: "drop_block" } },
    }),
  };
}

/**
 * `init` with automatic caching on, for a Messages request that offers tools:
 * Anthropic keeps the prompt up to its last block for 5 minutes and moves that
 * point forward as the turn grows, so each step of a tool loop reads what the
 * step before it wrote. Reads cost a tenth of the input price and a write costs
 * 25% more, so a turn of two requests already comes out ahead.
 *
 * A request without tools can't be followed by another step. It stays uncached,
 * because a write nothing reads back is a pure surcharge: the eval judge is the
 * call this is for. It happens here because the provider Mastra bundles builds
 * its body from a fixed list of fields and has no top-level `cache_control`.
 */
export function withAutomaticPromptCache(url: URL | null, init: RequestInit | undefined): RequestInit | undefined {
  if (url?.hostname !== "api.anthropic.com" || url.pathname !== "/v1/messages") return init;
  if (typeof init?.body !== "string") return init;
  let body: { tools?: unknown } | null;
  try {
    body = JSON.parse(init.body) as typeof body;
  } catch {
    return init;
  }
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return init;
  return { ...init, body: JSON.stringify({ ...body, cache_control: { type: "ephemeral" } }) };
}

/**
 * Wrap a resolved Anthropic model so every call it makes carries the shape
 * its own id needs (see the module doc). Mirrors the model's spec version
 * and identity, like the lane-fallback wrapper, so Mastra treats it as the
 * same generic AI-SDK model.
 */
export function withAnthropicRequestShape(model: LaneLanguageModel, id: string): LaneLanguageModel {
  const inner = model as unknown as AnyModel;
  const wrapper: AnyModel = {
    specificationVersion: inner.specificationVersion,
    provider: inner.provider,
    modelId: inner.modelId,
    get supportedUrls() {
      return inner.supportedUrls;
    },
    doGenerate: (options) => inner.doGenerate(shapeAnthropicCall(id, options)),
    doStream: (options) => inner.doStream(shapeAnthropicCall(id, options)),
  };
  return wrapper as unknown as LaneLanguageModel;
}
