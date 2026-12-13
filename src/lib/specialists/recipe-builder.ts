import {
  DEFAULT_AGENT_BASE_TOOLS,
  DEFAULT_LEADER_ADMIN_TOOLS,
  WORKSPACE_OPS_TOOLS,
} from "@/lib/mastra/default-agents";

import type { SpecialistTemplate } from "./types";

/**
 * Specialist RECIPES — each pre-built specialist's configuration as data, for
 * agents that configure themselves (`self_capabilities` / `self_update`) or
 * someone else (the Agent Manager's `agent_create`). "Connect my Gmail" should
 * end up wired exactly like the Google Workspace specialist — the same tools,
 * skills, connection and integration — not like the agent's best guess.
 *
 * Only configuration crosses: no prompts (they are tri-locale, long, and the
 * agent asking already has its own job), no profile cards. Names and summaries
 * are the English copy; ids are what an agent actually attaches.
 *
 * Pure (no server-only imports) so it is testable; `recipes.ts` wires in the
 * runtime-tool catalog for the integration lookup.
 */
export type SpecialistRecipe = {
  /** The template slug — also the specialist's id in the Talent pool. */
  id: string;
  name: string;
  /**
   * The name in every other locale ("受付 Rosa", "前台 Rosa"), so an agent
   * scouting the Talent pool in Japanese or Chinese finds the specialist.
   * Omitted when no locale renames it.
   */
  aliases?: string[];
  category: string;
  summary: string;
  /**
   * Job-specific first-party tools: the baseline every agent carries and the
   * agent-administration tools are removed (see `NOT_JOB_TOOLS`).
   */
  tools: string[];
  skills: string[];
  /** Connection lanes the tools sign in through, with any consent narrowing. */
  lanes: { lane: string; scope?: string | string[] }[];
  /** MCP catalog servers the specialist connects (attached by an Agent Manager). */
  mcp: string[];
  /**
   * The agent computer integration the setup needs installed first (a CLI the
   * tools drive) — `binary` is what the runtime looks for to say whether it is.
   */
  integration: { key: string; label: string; binary: string | null } | null;
  secrets: { key: string; optional: boolean }[];
  coming_soon?: true;
};

/** What a recipe needs to know about a CLI integration (a runtime-tool catalog entry). */
export type RecipeIntegration = { key: string; label: string; detectLabel: string | null };

/**
 * Tools a recipe never lists. The baseline is on every agent already. The
 * agent-administration and ops tools act on OTHER agents: a specialist that
 * also manages the team (Lark Leo carries `agent_update`, `agent_list`, …)
 * keeps them, but an agent built from its recipe to do the service's job
 * must not inherit them. `self_update` refuses them anyway; `agent_create`,
 * where an Agent Manager copies a recipe for someone else's agent, does not.
 */
const NOT_JOB_TOOLS: ReadonlySet<string> = new Set<string>([
  ...DEFAULT_AGENT_BASE_TOOLS,
  ...DEFAULT_LEADER_ADMIN_TOOLS,
  ...WORKSPACE_OPS_TOOLS,
]);

export function buildSpecialistRecipe(
  template: SpecialistTemplate,
  lookupIntegration: (toolKey: string) => RecipeIntegration | null,
): SpecialistRecipe {
  const copy = template.copy.en;
  const integration =
    template.provision.kind === "cli" ? lookupIntegration(template.provision.toolKey) : null;
  const aliases = [
    ...new Set(Object.values(template.copy).map((localized) => localized.name)),
  ].filter((name) => name !== copy.name);
  return {
    id: template.slug,
    name: copy.name,
    ...(aliases.length > 0 ? { aliases } : {}),
    category: template.category,
    summary: copy.description,
    tools: template.toolNames.filter((tool) => !NOT_JOB_TOOLS.has(tool)),
    skills: [...(template.skillNames ?? [])],
    lanes: (template.lanes ?? []).map((ref) => ({
      lane: ref.lane,
      ...(ref.scope ? { scope: ref.scope } : {}),
    })),
    mcp: template.connections.flatMap((connection) =>
      connection.kind === "mcp" ? [connection.catalogId] : [],
    ),
    integration: integration
      ? {
          key: integration.key,
          label: integration.label,
          // A binary name, never a description like "browser activation" — the
          // runtime only checks for things it can find on disk.
          binary:
            integration.detectLabel && /^[a-z0-9._-]+$/i.test(integration.detectLabel)
              ? integration.detectLabel
              : null,
        }
      : null,
    secrets: (template.requiredSecrets ?? []).map((secret) => ({
      key: secret.key,
      optional: secret.optional === true,
    })),
    ...(template.comingSoon ? { coming_soon: true as const } : {}),
  };
}
