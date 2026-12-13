"use client";

import * as React from "react";

import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { collectKeyRequirements, unmetKeyRequirements } from "@/lib/models/provider-keys";

export type AgentKeyGap = {
  /** Secret key names this agent needs that aren't set, in catalog order. */
  keys: string[];
  /** Why it needs them: model ids and/or tool labels. */
  via: string[];
};

/**
 * Which agents can't run yet, by slug, because a key their model or tools
 * depend on isn't set.
 *
 * The workspace-level banner answers "which KEY is missing"; scanning a roster
 * you want the mirror of that — "which AGENT is affected" — without reading a
 * banner and mapping names back onto rows yourself. Same source of truth
 * (`collectKeyRequirements`), re-indexed by agent.
 *
 * Fails closed exactly like the banner: an empty map until the secret status
 * is positively known, so a slow read never marks a healthy roster as broken.
 */
export function useMissingAgentKeys(
  agents: Array<{
    id: string;
    name: string;
    model: string | null | undefined;
    toolNames?: string[];
  }>,
): Map<string, AgentKeyGap> {
  const { keys: setKeys, ready } = useRuntimeSecretStatus();

  return React.useMemo(() => {
    const bySlug = new Map<string, AgentKeyGap>();
    if (!ready || !setKeys) return bySlug;
    // `unmetKeyRequirements` also clears an agent that holds its OWN key for a
    // per-agent-capable secret (Exa), so a research agent on its own key is
    // never marked as blocked by the workspace key it doesn't use.
    for (const req of unmetKeyRequirements(collectKeyRequirements(agents), setKeys)) {
      for (const dependent of req.agents) {
        if (!dependent.id) continue;
        const gap = bySlug.get(dependent.id) ?? { keys: [], via: [] };
        gap.keys.push(req.usage.key);
        gap.via.push(...dependent.via);
        bySlug.set(dependent.id, gap);
      }
    }
    return bySlug;
  }, [agents, ready, setKeys]);
}
