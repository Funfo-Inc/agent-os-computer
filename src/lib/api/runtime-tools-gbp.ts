import "server-only";

import { stampAgentOwnership, workspaceOwnerUserId } from "@/lib/agents/ownership";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import {
  deleteRuntimeAgent,
  deleteSupabaseAgent,
  loadRuntimeAgents,
  mirrorRuntimeAgents,
  purgeAgentMemoryThreads,
  saveRuntimeAgent,
  type RuntimeEditorAgent,
} from "@/lib/api/runtime-agents";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { shortUserHash } from "@/lib/mastra/agent-slugs";
import { DEFAULT_SPECIALIST_MODEL } from "@/lib/mastra/default-agents";
import { assertSpecialistInstanceIsCallers } from "@/lib/specialists/instance-owner";
import { stampSpecialistProvenance } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import {
  gbpAgentCopy,
  GBP_AGENT_COPY,
  GBP_AGENT_TOOL_NAMES,
} from "./runtime-tools-gbp-copy";
import type { RuntimeToolInstallContext } from "./runtime-tools";

// Google Business Profile reviews post-install / post-uninstall: create or
// update the managed "reviews" agent, and tear it down on uninstall. Modeled on
// runtime-tools-lark.ts, minus the skill-bundle import (the GBP tools are baked
// into the runtime image, so there is nothing to fetch onto the volume).

const GBP_AGENT_SLUG = "reviews";

export async function installGbpPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  // The managed agent is opt-out: when the user declines it during install we
  // skip creating it (the gbp_* tools remain attachable to an agent of their
  // own — they ship in the runtime image).
  if (!context.createAgent) {
    return;
  }

  context.onStage("create-agent");
  const { agent, created } = await ensureGbpAgent(
    context.tenantId,
    context.locale,
    context.ownerUserId ?? null,
  );
  const mirror = await mirrorRuntimeAgents(context.tenantId, [agent]);
  if (!mirror.ok) {
    throw new Error(`Reviews agent was created but could not be indexed: ${mirror.error}`);
  }
  // Adding a specialist puts it on the CALLER's team: owned by the installing
  // member and `private` to them. Non-interactive paths (no caller) fall back to
  // the workspace owner + the `public` default.
  const ownerUserId = context.ownerUserId ?? (await workspaceOwnerUserId(context.tenantId));
  if (ownerUserId) {
    await stampAgentOwnership(context.tenantId, agent.slug, {
      ownerUserId,
      // Only an agent with no owner, or this one already: never an agent that
      // was handed to someone else since (per member, after the check above;
      // shared, where this stamp only keeps the agent from being ownerless).
      unlessOwnedByAnother: true,
      // Only default to private on FIRST creation; a re-sync must not revert a
      // user's later switch to public.
      ...(context.ownerUserId && created ? { runVisibility: "private" as const } : {}),
    });
  }
  // Stamp template provenance so Reviews is detectable/updatable by the same
  // machinery as instant specialists (capture the live config as the baseline).
  const reviewsTemplate = getSpecialistTemplate("reviews");
  if (reviewsTemplate) {
    await stampSpecialistProvenance(
      context.tenantId,
      agent.slug,
      reviewsTemplate,
      context.locale,
      {
        toolNames: agent.tool_names ?? [],
        skillNames: agent.skill_names ?? [],
        instructions: agent.instructions ?? "",
        name: agent.name ?? "",
        description: agent.description ?? "",
        model: agent.model ?? DEFAULT_SPECIALIST_MODEL,
      },
    );
  }
}

async function ensureGbpAgent(
  tenantId: string,
  locale: Locale = DEFAULT_LOCALE,
  ownerUserId: string | null = null,
): Promise<{ agent: RuntimeEditorAgent; created: boolean }> {
  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    throw new Error(`Could not inspect runtime agents: ${agents.error}`);
  }

  // The managed identity (name/description/system prompt) is rendered in the
  // operator's language; model/tools are locale-independent.
  const copy = gbpAgentCopy(locale);

  // The template's own name in the operator's locale ("Google Business Profile Ray" / "Google ビジネスプロフィール れい"), like
  // every other specialist (`ensureSpecialistAgent`): the persona is the name,
  // and no owner prefix is added. Always `copy.name`, never the agent's current
  // name, so a re-sync restores the shipped name.
  const agentName = copy.name;

  // Per-member (`ownerUserId` set): the caller's own `reviews-<hash>` agent,
  // matched by EXACT slug. Workspace-scoped (no owner): the legacy fuzzy match.
  const slug = ownerUserId ? `${GBP_AGENT_SLUG}-${shortUserHash(ownerUserId)}` : GBP_AGENT_SLUG;
  // Same rule as `ensureSpecialistAgent`: a per-member instance handed to
  // someone else keeps this slug, so never rewrite it, or stamp the caller as
  // its owner, once it belongs to someone else. Nothing is written before this.
  if (ownerUserId) await assertSpecialistInstanceIsCallers(tenantId, slug, ownerUserId);
  const existing = ownerUserId
    ? agents.agents.find((a) => a.slug === slug) ?? null
    : findGbpAgent(agents.agents);
  if (existing) {
    // Re-sync the managed identity on reinstall/republish so changes to the
    // copy module or the operator's current locale reach agents created by an
    // earlier install. This agent is auto-managed, so the code constants are
    // the source of truth.
    const save = await saveRuntimeAgent(
      tenantId,
      {
        slug: existing.slug,
        name: agentName,
        model: await preferredSeedModel(tenantId, DEFAULT_SPECIALIST_MODEL),
        instructions: copy.instructions,
        tool_names: GBP_AGENT_TOOL_NAMES,
        status: "published",
        // Template-shipped profile card rides every reinstall/re-sync (same
        // managed-field semantics as ensureSpecialistAgent); omitted when the
        // copy ships none so a re-sync never clears an instance profile.
        ...(copy.profileHtml ? { profileHtml: copy.profileHtml } : {}),
      },
      "PATCH",
      existing.slug,
    );
    if (!save.ok) {
      throw new Error(`Could not update existing Reviews agent: ${save.error}`);
    }
    return { agent: save.agent, created: false };
  }

  // Born on the workspace's ChatGPT subscription when connected, so a freshly
  // installed Reviews specialist never shows an "API key required" banner.
  const seedModel = await preferredSeedModel(tenantId, DEFAULT_SPECIALIST_MODEL);
  const save = await saveRuntimeAgent(
    tenantId,
    {
      slug,
      name: agentName,
      description: copy.description,
      instructions: copy.instructions,
      model: seedModel,
      tool_names: GBP_AGENT_TOOL_NAMES,
      mcp_client_ids: [],
      skill_names: [],
      skillsFormat: "markdown",
      status: "published",
      ...(copy.profileHtml ? { profileHtml: copy.profileHtml } : {}),
    },
    "POST",
  );
  if (!save.ok) {
    throw new Error(`Could not create Reviews agent: ${save.error}`);
  }
  return { agent: save.agent, created: true };
}

// Display names a managed Reviews agent may carry, lowercased: the slug is the
// authoritative match (every install creates slug `reviews`), but agents created
// in another locale are caught by name as a fallback.
const GBP_AGENT_KNOWN_NAMES = new Set<string>([
  GBP_AGENT_SLUG,
  ...Object.values(GBP_AGENT_COPY).map((copy) => copy.name.toLowerCase()),
]);

/**
 * Locate the Reviews agent by slug/name. Like the Lark equivalent this
 * INCLUDES archived agents so a reinstall after an uninstall republishes the
 * same agent rather than 409-ing on the still-present `reviews` slug.
 */
function findGbpAgent(agents: RuntimeEditorAgent[]): RuntimeEditorAgent | null {
  return (
    agents.find((agent) => {
      if (agent.slug === GBP_AGENT_SLUG) return true;
      const name = agent.name?.trim().toLowerCase();
      return name !== undefined && GBP_AGENT_KNOWN_NAMES.has(name);
    }) ?? null
  );
}

/**
 * Best-effort purge of the Reviews agent's chat transcripts from runtime
 * memory. Logs and swallows failures (older runtimes without the purge route
 * report `notSupported`) so uninstall never fails over orphaned-transcript
 * cleanup.
 */
async function purgeGbpMemoryThreads(
  tenantId: string,
  agentSlug = GBP_AGENT_SLUG,
): Promise<void> {
  const purged = await purgeAgentMemoryThreads(tenantId, agentSlug);
  if (!purged.ok && !purged.notSupported) {
    console.warn(
      `[runtime-tools/uninstall] ${tenantId} reviews memory purge failed: ${purged.error}`,
    );
  }
}

export async function uninstallGbpPostUninstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  const agents = await loadRuntimeAgents(context.tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    throw new Error(`Could not inspect runtime agents: ${agents.error}`);
  }
  const existing = findGbpAgent(agents.agents);
  if (!existing) {
    await purgeGbpMemoryThreads(context.tenantId);
    await deleteSupabaseAgent(context.tenantId, GBP_AGENT_SLUG);
    return;
  }

  const deleted = await deleteRuntimeAgent(context.tenantId, existing.slug);
  if (deleted.ok) {
    // Purge the agent's chat transcripts BEFORE the Supabase delete cascades
    // away the chat_sessions mapping we read from.
    await purgeGbpMemoryThreads(context.tenantId, existing.slug);
    const mirror = await deleteSupabaseAgent(context.tenantId, existing.slug);
    if (!mirror.ok) {
      console.warn(
        `[runtime-tools/uninstall] ${context.tenantId} reviews agent deleted but mirror cleanup failed: ${mirror.error}`,
      );
    }
    return;
  }

  if (!deleted.notSupported) {
    throw new Error(`Could not delete the Reviews agent: ${deleted.error}`);
  }

  // Old runtime without the delete route: fall back to archiving so the agent
  // at least leaves the active list. No-op if it's already archived.
  if ((existing.status ?? "published") === "archived") return;
  const save = await saveRuntimeAgent(
    context.tenantId,
    { slug: existing.slug, status: "archived" },
    "PATCH",
    existing.slug,
  );
  if (!save.ok) {
    throw new Error(`Could not archive the Reviews agent: ${save.error}`);
  }
}
