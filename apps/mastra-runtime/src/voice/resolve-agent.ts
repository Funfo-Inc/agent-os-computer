// Turn a runtime agent into the binding a voice transport needs.
//
// Kept out of server.ts so the transports depend on a small, explicit shape
// (slug + instructions + tools) rather than on the whole runtime state, and so
// this resolution is unit-testable without a live agent.

import type { VoiceAgentBinding } from "./bridges.js";

/**
 * The slice of a runtime agent this needs — structural, so tests can supply a
 * stub. Both accessors are REQUIRED, not optional: the first version of this
 * file declared `getTools?: () => unknown` and called it with `?.()` — but
 * @mastra/core's Agent has no `getTools` (its accessors are `listTools` and
 * `getToolsForExecution`), so every voice session silently resolved to an
 * empty roster: zero tools on every call, nothing withheld, nothing logged.
 * With the methods required, the `resolveVoiceAgent(state, …)` call in
 * server.ts type-checks the REAL Agent class against this shape, and a future
 * core rename becomes a compile error instead of a toolless phone call.
 */
export type VoiceSourceAgent = {
  getInstructions(): unknown;
  /** Mastra's execution-time roster — see resolveVoiceAgent for why this one. */
  getToolsForExecution(options: { requestContext?: unknown }): unknown;
};

/** The slice of RuntimeState this needs — structural, so tests need no runtime. */
export type VoiceAgentSource = {
  agents: Map<string, VoiceSourceAgent>;
};

const FALLBACK_INSTRUCTIONS =
  "You are a helpful voice assistant. Keep answers short and conversational.";

/**
 * Resolve an agent for a voice session, or null when it cannot take one.
 *
 * Instructions and tools both come off the live agent so a voice call reflects
 * whatever the agent is configured with right now — the same source an ordinary
 * turn reads. The roster is NOT filtered here; `openRealtimeSession` applies the
 * voice tool policy, so there is exactly one place that decision is made.
 *
 * The roster comes from `getToolsForExecution`, not `listTools`: `listTools`
 * returns only the tools assigned in the agent's config, while the workspace
 * filesystem/skill tools (and anything else merged in per turn) exist only in
 * the execution-time roster — the one an ordinary chat turn actually calls.
 * The conversion also preserves exactly the metadata the voice policy filters
 * on (`requireApproval`, `hasSuspendSchema`).
 */
export async function resolveVoiceAgent(
  source: VoiceAgentSource,
  slug: string,
): Promise<VoiceAgentBinding | null> {
  const agent = source.agents.get(slug);
  if (!agent) return null;
  try {
    const instructions = await resolveMaybeAsync(agent.getInstructions());
    const tools = await resolveMaybeAsync(agent.getToolsForExecution({}));
    return {
      slug,
      instructions: flattenSystemMessage(instructions) || FALLBACK_INSTRUCTIONS,
      tools: (tools ?? {}) as VoiceAgentBinding["tools"],
    };
  } catch (error) {
    // Refuse the call rather than opening a degraded session: a live session
    // missing its tools is exactly the failure mode this module guards against
    // (the model improvises instead of acting). Both bridges treat null as
    // "cannot be voiced" and close the socket cleanly.
    console.warn(`[voice] failed to resolve agent "${slug}" for a call:`, error);
    return null;
  }
}

/**
 * Core's `SystemMessage` is a string, a message object, or an array of either.
 * Flatten to plain text — the realtime API's `instructions` is a single string,
 * and silently falling back to the generic prompt would strip an agent of its
 * whole personality on a call while looking like it worked.
 */
export function flattenSystemMessage(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value.map(flattenSystemMessage).filter(Boolean).join("\n\n");
  }
  if (value && typeof value === "object") {
    const content = (value as { content?: unknown }).content;
    if (content !== undefined) return flattenSystemMessage(content);
  }
  return "";
}

/** Mastra accessors return either a value or a promise depending on config. */
async function resolveMaybeAsync(value: unknown): Promise<unknown> {
  return value && typeof (value as Promise<unknown>).then === "function"
    ? await (value as Promise<unknown>)
    : value;
}
