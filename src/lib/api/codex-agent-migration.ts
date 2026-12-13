import "server-only";

import {
  loadRuntimeAgents,
  mirrorRuntimeAgents,
  saveRuntimeAgent,
} from "@/lib/api/runtime-agents";
import { anthropicEquivalentModel } from "@/lib/models/anthropic-equivalent";
import { codexEquivalentModel } from "@/lib/models/codex-migration";
import { getCodexStatus } from "@/lib/serverless/codex-oauth";
import { baselineAfterModelMigration } from "@/lib/specialists/auto-update-logic";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Shared Codex helpers used both when a subscription connects (auto-migrate the
 * existing roster) and when a new agent is seeded (born on `codex/*` if the
 * workspace already has a subscription). Connecting a ChatGPT subscription is
 * meant to be enough — there is no separate "switch agents" confirmation.
 */

export type CodexMigrationResult = {
  migrated: number;
  total: number;
  failed: { slug: string; error: string }[];
  /** The runtime was asleep so its agent list couldn't be read — nothing moved. */
  asleep?: boolean;
};

/**
 * Rewrite every agent on an `openai/*` model to its `codex/*` equivalent so the
 * workspace runs on the connected subscription with no API key. The caller must
 * ensure the subscription is active. Best-effort per agent: a single agent's
 * failure is collected in `failed` and never aborts the rest.
 */
export async function migrateWorkspaceAgentsToCodex(
  tenantId: string,
): Promise<CodexMigrationResult> {
  const list = await loadRuntimeAgents(tenantId, { timeoutMs: 20_000 });
  if (!list.ok) {
    return {
      migrated: 0,
      total: 0,
      failed: [{ slug: "*", error: list.error ?? "could not load this agent computer's agents" }],
      asleep: list.asleep,
    };
  }

  let migrated = 0;
  const failed: { slug: string; error: string }[] = [];

  for (const agent of list.agents) {
    const target = codexEquivalentModel(agent.model);
    if (!target || target === agent.model) continue;

    // Preserve every list field (agent_update semantics REPLACE them) — send the
    // agent's current config with only the model swapped.
    const body = {
      model: target,
      tool_names: agent.tool_names ?? [],
      mcp_client_ids: agent.mcp_client_ids ?? [],
      skill_names: agent.skill_names ?? [],
      subagent_slugs: agent.subagent_slugs ?? [],
    };
    const save = await saveRuntimeAgent(tenantId, body, "PATCH", agent.slug);
    if (!save.ok) {
      failed.push({ slug: agent.slug, error: save.error });
      continue;
    }
    if (save.agent.status !== "archived") {
      await mirrorRuntimeAgents(tenantId, [save.agent]);
    }
    await moveSpecialistBaselineModel(tenantId, agent.slug, agent.model, target);
    migrated += 1;
  }

  return { migrated, total: list.agents.length, failed, asleep: list.asleep };
}

/**
 * Keep a specialist's baseline on the model it just moved to, so the move doesn't
 * read as the user customizing it (`baselineAfterModelMigration`). Connecting
 * ChatGPT normally comes after provisioning, so every seeded specialist passes
 * through here. Best-effort: the model has already moved, and the cost of a miss
 * is only that a later model bump needs the manual update.
 */
export async function moveSpecialistBaselineModel(
  tenantId: string,
  slug: string,
  from: string,
  to: string,
): Promise<void> {
  try {
    const admin = supabaseAdmin();
    const { data, error } = await admin
      .from("agents")
      .select("template_baseline")
      .eq("tenant_id", tenantId)
      .eq("slug", slug)
      .not("template_id", "is", null)
      .maybeSingle();
    if (error) throw error;
    const baseline = baselineAfterModelMigration(data?.template_baseline, from, to);
    if (!baseline) return;
    const { error: updateError } = await admin
      .from("agents")
      .update({ template_baseline: baseline })
      .eq("tenant_id", tenantId)
      .eq("slug", slug);
    if (updateError) throw updateError;
  } catch (err) {
    console.warn(`[codex-migration] ${tenantId} baseline for ${slug} not moved`, err);
  }
}

/** True when this workspace has an active ChatGPT (Codex) subscription. */
export async function isCodexConnected(tenantId: string): Promise<boolean> {
  const status = await getCodexStatus(tenantId).catch(() => null);
  return status?.status === "active";
}

/**
 * The provider an agent computer's seeded agents run on when it is not
 * OpenAI: `tenants.seed_model_provider`. Set for an agent computer that was
 * given an Anthropic key and no OpenAI key (the client API does, when it
 * creates one). Null everywhere else, which is every agent computer made
 * before the column existed.
 *
 * Read on its own and forgiving: the app deploys before its migration is
 * applied, and every seed path comes through here.
 */
export async function seedModelProvider(tenantId: string): Promise<"anthropic" | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenants")
    .select("seed_model_provider")
    .eq("id", tenantId)
    .maybeSingle<{ seed_model_provider: string | null }>();
  if (error) return null;
  return data?.seed_model_provider === "anthropic" ? "anthropic" : null;
}

/**
 * What a seed path writes in place of a template's `openai/*` model on this
 * agent computer, resolved once for a batch of agents.
 *
 * - The agent computer runs on an Anthropic key (`seedModelProvider`): the
 *   Anthropic model of the same tier. Ahead of a ChatGPT subscription on
 *   purpose. Connecting one moves only `openai/*` agents, and such a computer
 *   has none, so its agents stay where they are; expecting the `codex/*` twin
 *   here would make the next specialist update move them onto a personal
 *   plan, Google-connected ones included, with nobody asked
 *   (src/lib/connections/ai-training-confirm.ts).
 * - A ChatGPT subscription is connected: the `codex/*` twin, so the agent runs
 *   with no API key.
 * - Otherwise the model as written.
 *
 * A model with no stand-in (somebody's `anthropic/*` choice on a subscription
 * computer) is returned as it is.
 */
export async function seedModelMapper(tenantId: string): Promise<(baseModel: string) => string> {
  if ((await seedModelProvider(tenantId)) === "anthropic") return (base) => anthropicEquivalentModel(base) ?? base;
  if (await isCodexConnected(tenantId)) return (base) => codexEquivalentModel(base) ?? base;
  return (base) => base;
}

/** The model a freshly-seeded agent should use on this agent computer. See `seedModelMapper`. */
export async function preferredSeedModel(
  tenantId: string,
  baseModel: string,
): Promise<string> {
  return (await seedModelMapper(tenantId))(baseModel);
}
