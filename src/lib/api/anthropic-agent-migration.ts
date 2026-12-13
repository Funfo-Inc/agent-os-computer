import "server-only";

import { isCodexConnected, moveSpecialistBaselineModel } from "@/lib/api/codex-agent-migration";
import { loadRuntimeAgents, mirrorRuntimeAgents, saveRuntimeAgent } from "@/lib/api/runtime-agents";
import {
  anthropicEquivalentModel,
  anthropicMoveDecision,
  type AnthropicMoveDecision,
} from "@/lib/models/anthropic-equivalent";
import { tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Moving an agent computer that already exists onto Anthropic models.
 *
 * An agent computer created with an Anthropic key and no OpenAI key is born on
 * them (`tenants.seed_model_provider`, set before provisioning by the client
 * API). The Mac app's agent computer is created before any key exists, with
 * the seeded `openai/*` models; when its person then saves only an Anthropic
 * key, this does afterwards what the seed would have done: every `openai/*`
 * agent goes to the Claude model of the same tier, and the setting is written
 * so agents added later are born there too (`seedModelMapper`).
 */
export type AnthropicMoveResult = {
  /** Why nothing was moved, when nothing was. */
  skipped?: Exclude<AnthropicMoveDecision, "move">;
  migrated: number;
  total: number;
  failed: { slug: string; error: string }[];
};

type SecretListing = {
  secrets?: Array<{ key?: unknown }>;
  namespaces?: Record<string, { secrets?: Array<{ key?: unknown }> } | undefined>;
};

/** The names of the keys saved on the agent computer. Values never leave it. */
async function savedKeyNames(tenantId: string): Promise<Set<string>> {
  const listing = (await tenantRuntimeApi<SecretListing>(tenantId, "/admin/secrets/runtime")) ?? {};
  const rows = [
    ...(listing.secrets ?? []),
    ...Object.values(listing.namespaces ?? {}).flatMap((group) => group?.secrets ?? []),
  ];
  return new Set(rows.map((row) => row.key).filter((key): key is string => typeof key === "string"));
}

export async function moveWorkspaceAgentsToAnthropic(tenantId: string): Promise<AnthropicMoveResult> {
  const keys = await savedKeyNames(tenantId);
  const decision = anthropicMoveDecision({
    anthropicKeySaved: keys.has("ANTHROPIC_API_KEY"),
    openaiKeySaved: keys.has("OPENAI_API_KEY"),
    chatgptConnected: await isCodexConnected(tenantId),
  });
  if (decision !== "move") return { skipped: decision, migrated: 0, total: 0, failed: [] };

  // First, so an agent added while the move runs is born on Anthropic too.
  const { error } = await supabaseAdmin()
    .from("tenants")
    .update({ seed_model_provider: "anthropic" })
    .eq("id", tenantId);
  if (error) throw new Error(`seed model provider: ${error.message}`);

  const list = await loadRuntimeAgents(tenantId, { timeoutMs: 20_000 });
  if (!list.ok) {
    return {
      migrated: 0,
      total: 0,
      failed: [{ slug: "*", error: list.error ?? "could not load this agent computer's agents" }],
    };
  }

  let migrated = 0;
  const failed: { slug: string; error: string }[] = [];
  for (const agent of list.agents) {
    const target = anthropicEquivalentModel(agent.model);
    if (!target || target === agent.model) continue;
    // Preserve every list field (agent_update semantics REPLACE them): the
    // agent's current config with only the model swapped.
    const save = await saveRuntimeAgent(
      tenantId,
      {
        model: target,
        tool_names: agent.tool_names ?? [],
        mcp_client_ids: agent.mcp_client_ids ?? [],
        skill_names: agent.skill_names ?? [],
        subagent_slugs: agent.subagent_slugs ?? [],
      },
      "PATCH",
      agent.slug,
    );
    if (!save.ok) {
      failed.push({ slug: agent.slug, error: save.error });
      continue;
    }
    if (save.agent.status !== "archived") await mirrorRuntimeAgents(tenantId, [save.agent]);
    // So the move does not read as the person customizing a specialist's model.
    await moveSpecialistBaselineModel(tenantId, agent.slug, agent.model, target);
    migrated += 1;
  }
  return { migrated, total: list.agents.length, failed };
}
