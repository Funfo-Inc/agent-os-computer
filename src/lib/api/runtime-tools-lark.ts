import "server-only";

import { stampAgentOwnership, workspaceOwnerUserId } from "@/lib/agents/ownership";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import {
  loadRuntimeAgents,
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  type RuntimeEditorAgent,
} from "@/lib/api/runtime-agents";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { shortUserHash } from "@/lib/mastra/agent-slugs";
import { AGENT_COACHING_SKILL_ID, DEFAULT_SPECIALIST_MODEL } from "@/lib/mastra/default-agents";
import { tenantRuntimeApi } from "@/lib/runtime/client";
import { assertSpecialistInstanceIsCallers } from "@/lib/specialists/instance-owner";
import { stampSpecialistProvenance } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import {
  larkAgentCopy,
  LARK_AGENT_COPY,
  LARK_AGENT_TOOL_NAMES,
} from "./runtime-tools-lark-copy";
import type { RuntimeToolInstallContext } from "./runtime-tools";

// Lark/Feishu lark-cli post-install: import the Lark skill bundle and
// create/update the managed "lark" agent. The CLI is built into the image
// (runtime-tool-scripts.ts → BUILT_IN_CLIS), so there is no uninstall.

type ImportSkillsResult = {
  ok?: boolean;
  imported?: string[];
  skipped?: string[];
  errors?: Array<{ id: string; error: string }>;
};

export async function installLarkCliPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  // A per-member Lark agent handed to someone else keeps the slug made from its
  // first owner's id. Checked before the skill import, so a refused re-sync
  // changes nothing (`ensureLarkAgent` checks again, right before its write).
  if (context.createAgent && context.ownerUserId) {
    await assertSpecialistInstanceIsCallers(
      context.tenantId,
      larkMemberSlug(context.ownerUserId),
      context.ownerUserId,
    );
  }

  context.onStage("import-skills");
  const result = await tenantRuntimeApi<ImportSkillsResult>(
    context.tenantId,
    "/admin/skills/import",
    { method: "POST" },
  );
  const larkErrors = (result.errors ?? []).filter((error) =>
    error.id.startsWith("lark-"),
  );
  if (larkErrors.length > 0) {
    throw new Error(
      `Lark skill import failed: ${larkErrors
        .map((error) => `${error.id}: ${error.error}`)
        .join("; ")}`,
    );
  }

  const skillIds = Array.from(
    new Set([...(result.imported ?? []), ...(result.skipped ?? [])]),
  )
    .filter((id) => id.startsWith("lark-"))
    .sort();
  if (skillIds.length === 0) {
    throw new Error("No Lark skills were imported from the official skills bundle.");
  }

  // The managed Lark agent is opt-out: when the user declines it during
  // install we still import the skills (so they can attach them to an agent
  // of their own) but skip creating/publishing the auto-managed agent.
  if (!context.createAgent) {
    return;
  }

  context.onStage("create-agent");
  const { agent, created } = await ensureLarkAgent(
    context.tenantId,
    skillIds,
    context.locale,
    context.ownerUserId ?? null,
  );
  const mirror = await mirrorRuntimeAgents(context.tenantId, [agent]);
  if (!mirror.ok) {
    throw new Error(`Lark agent was created but could not be indexed: ${mirror.error}`);
  }
  // Never leave the managed Lark agent ownerless ("every agent belongs to a
  // human"). Adding a specialist puts it on the CALLER's team: the agent belongs
  // to the installing member and is `private` to them (their own Lark login lives
  // in their per-agent CLI home). Non-interactive paths (republish, no caller)
  // fall back to the workspace owner + the `public` default.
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
  // Stamp template provenance so the Lark specialist is detectable/updatable by
  // the same machinery as instant specialists. Lark's skill ids are resolved at
  // install (the `lark-*` bundle), so capture the LIVE agent config as the
  // baseline rather than the (skill-less) static template.
  const larkTemplate = getSpecialistTemplate("lark");
  if (larkTemplate) {
    await stampSpecialistProvenance(
      context.tenantId,
      agent.slug,
      larkTemplate,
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

/** The slug of a member's own Lark agent. */
function larkMemberSlug(ownerUserId: string): string {
  return `lark-${shortUserHash(ownerUserId)}`;
}

async function ensureLarkAgent(
  tenantId: string,
  skillIds: string[],
  locale: Locale = DEFAULT_LOCALE,
  ownerUserId: string | null = null,
): Promise<{ agent: RuntimeEditorAgent; created: boolean }> {
  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    throw new Error(`Could not inspect runtime agents: ${agents.error}`);
  }

  // The managed identity is rendered in the operator's language (name,
  // description, and system prompt); model/tools are locale-independent.
  const copy = larkAgentCopy(locale);

  // The template's own name in the operator's locale ("Lark Leo" / "Lark そら"), like
  // every other specialist (`ensureSpecialistAgent`): the persona is the name,
  // and no owner prefix is added. Always `copy.name`, never the agent's current
  // name, so a re-sync restores the shipped name.
  const agentName = copy.name;

  // Per-member (`ownerUserId` set): the caller's own `lark-<hash>` agent, matched
  // by EXACT slug so a member never adopts another member's (or the legacy
  // shared) Lark agent. Workspace-scoped (no owner): the legacy fuzzy match.
  const slug = ownerUserId ? larkMemberSlug(ownerUserId) : "lark";
  // Same rule as `ensureSpecialistAgent`: never rewrite, or stamp the caller as
  // owner of, an instance that now belongs to someone else.
  if (ownerUserId) await assertSpecialistInstanceIsCallers(tenantId, slug, ownerUserId);
  const existing = ownerUserId
    ? agents.agents.find((a) => a.slug === slug) ?? null
    : findLarkAgent(agents.agents);
  if (existing) {
    const skillNames = Array.from(
      new Set([...(existing.skill_names ?? []), ...skillIds, AGENT_COACHING_SKILL_ID]),
    ).sort();
    // Re-sync the managed identity (name/model/instructions/tools) on
    // reinstall/republish so changes to the copy module (e.g. the
    // international `--brand lark` setup guidance, the Lark Specialist
    // rename + admin-tool grant, or the operator's current locale) reach
    // agents created by an earlier install. This agent is auto-managed, so we
    // treat the code constants as the source of truth. The model goes through
    // the same subscription mapping as a fresh install (and as every other
    // specialist's re-sync): the raw `openai/*` default here knocked Lark
    // agents in a subscription workspace back onto the API key on every
    // reinstall.
    const resyncModel = await preferredSeedModel(tenantId, DEFAULT_SPECIALIST_MODEL);
    const save = await saveRuntimeAgent(
      tenantId,
      {
        slug: existing.slug,
        name: agentName,
        model: resyncModel,
        instructions: copy.instructions,
        tool_names: LARK_AGENT_TOOL_NAMES,
        skill_names: skillNames,
        skillsFormat: existing.skillsFormat ?? "markdown",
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
      throw new Error(`Could not update existing Lark agent: ${save.error}`);
    }
    return { agent: save.agent, created: false };
  }

  // Born on the workspace's ChatGPT subscription when connected, so a freshly
  // installed Lark Specialist never shows an "API key required" banner.
  const seedModel = await preferredSeedModel(tenantId, DEFAULT_SPECIALIST_MODEL);
  const save = await saveRuntimeAgent(
    tenantId,
    {
      slug,
      name: agentName,
      description: copy.description,
      instructions: copy.instructions,
      model: seedModel,
      tool_names: LARK_AGENT_TOOL_NAMES,
      mcp_client_ids: [],
      skill_names: Array.from(new Set([...skillIds, AGENT_COACHING_SKILL_ID])),
      skillsFormat: "markdown",
      status: "published",
      ...(copy.profileHtml ? { profileHtml: copy.profileHtml } : {}),
    },
    "POST",
  );
  if (!save.ok) {
    throw new Error(`Could not create Lark agent: ${save.error}`);
  }
  return { agent: save.agent, created: true };
}

// Display names a managed Lark agent may carry, lowercased: the slug is the
// authoritative match (every install creates slug `lark`), but agents created
// before the rename or in another locale are caught by name as a fallback.
const LARK_AGENT_KNOWN_NAMES = new Set<string>([
  "lark",
  "lark leader",
  ...Object.values(LARK_AGENT_COPY).map((copy) => copy.name.toLowerCase()),
]);

/**
 * Locate the Lark agent by slug/name. Unlike the detection path
 * (`loadAgentNamesForVerification`), this intentionally INCLUDES archived
 * agents: a reinstall after an uninstall should republish the same agent
 * rather than 409 on the still-present `lark` slug. `ensureLarkAgent` flips
 * the status back to `published` when it patches.
 */
function findLarkAgent(agents: RuntimeEditorAgent[]): RuntimeEditorAgent | null {
  return agents.find(isSharedLarkAgentMatch) ?? null;
}

/**
 * An agent the shared (no owner) Lark install takes as its own and resets:
 * slug `lark`, or one of the names a managed Lark agent has carried. A caller
 * that asks for the shared install checks this first, because the match can
 * land on a member's own Lark agent.
 */
export function isSharedLarkAgentMatch(agent: { slug: string; name?: string | null }): boolean {
  if (agent.slug === "lark") return true;
  const name = agent.name?.trim().toLowerCase();
  return name !== undefined && LARK_AGENT_KNOWN_NAMES.has(name);
}

