import "server-only";

import { stampAgentOwnership } from "@/lib/agents/ownership";
import {
  loadRuntimeAgents,
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  type RuntimeEditorAgent,
} from "@/lib/api/runtime-agents";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { seedModelProvider } from "@/lib/api/codex-agent-migration";
import { anthropicEquivalentModel } from "@/lib/models/anthropic-equivalent";
import { CODEX_FLAGSHIP_MODEL, codexEquivalentModel } from "@/lib/models/codex-migration";
import { agentManagerSlug, legacyAgentManagerSlug } from "@/lib/mastra/agent-slugs";
import { memberAgents, type DefaultMastraAgent } from "@/lib/mastra/default-agents";
import { attachOnboardingSkillToAgent, ensureOnboardingSkill } from "@/lib/onboarding/ensure-skill";
import { getCodexStatus } from "@/lib/serverless/codex-oauth";
import { specialistInstanceBelongsToSomeoneElse } from "@/lib/specialists/instance-owner";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Create or re-sync a member's **private agents** — the Agent Manager (builds
 * and manages the agents that work for them) and the Project Manager (runs
 * their Projects and the tickets on those boards). Both are member-owned and
 * `run_visibility='private'`.
 *
 * Modeled on `ensureSpecialistAgent`: each slug is deterministic per user
 * (`agent-manager-<shortHash>` / `project-manager-<shortHash>`; pre-rename
 * members keep their legacy `assistant-<shortHash>` row), so this is
 * idempotent — POST when the slug is new, PATCH the managed identity when it
 * already exists, then mirror and stamp ownership. The control-plane ownership
 * write lands after the mirror row exists, so no later mirror pass can blank it.
 *
 * The runtime roster and the workspace's Codex status are read ONCE and shared
 * across both agents, so adding a second member agent did not double the
 * round-trips on the invite-accept path.
 *
 * Used by invite-accept (the joiner's own locale) and the member-agent backfill
 * route. Workspace-create seeds the owner's pair directly in the provisioning
 * bulk insert (no runtime round-trip needed there).
 *
 * A manager handed to someone else keeps the slug made from this member's id.
 * It is left as it is: re-synced by that slug it would get the seed
 * instructions back and this member as its owner again, taken back from the
 * person it was handed to (invite-accept, the backfill and a missing Project
 * Manager all land here). Such a manager is not in the returned list.
 */
export async function ensureMemberAgents(
  tenantId: string,
  userId: string,
  locale: Locale = DEFAULT_LOCALE,
  options: { createMissingOnly?: boolean } = {},
): Promise<RuntimeEditorAgent[]> {
  const defs = memberAgents(userId, locale);

  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    throw new Error(`Could not inspect runtime agents: ${agents.error}`);
  }
  const bySlug = new Map(agents.agents.map((a) => [a.slug, a]));

  // A brand-new member agent defaults onto the workspace's ChatGPT subscription
  // when one is connected — so a member joining a codex-based workspace gets
  // agents that work without an API key, matching the new-agent route and the
  // roster migration that runs on connect. Resolved once for the pair; an
  // EXISTING agent keeps whatever model it already has, since a re-sync
  // (backfill or re-accept) must not clobber a member's chosen model.
  // An agent computer that runs on an Anthropic key and has no OpenAI key: the
  // pair is born on the Anthropic model of the same tier, ahead of a ChatGPT
  // subscription (`seedModelMapper` says why).
  const anthropic = (await seedModelProvider(tenantId)) === "anthropic";
  const codexActive =
    !anthropic && (await getCodexStatus(tenantId).catch(() => null))?.status === "active";

  const saved: RuntimeEditorAgent[] = [];
  for (const def of defs) {
    // A member seeded before the agent-manager slug rename keeps their legacy
    // `assistant-<hash>` row — chat threads are bound to that slug, so it is
    // patched in place under its original name; only a member with neither
    // slug gets the new `agent-manager-<hash>`.
    const existing =
      bySlug.get(def.slug) ??
      (def.slug === agentManagerSlug(userId)
        ? bySlug.get(legacyAgentManagerSlug(userId))
        : undefined) ??
      null;
    if (options.createMissingOnly) {
      // Onboarding must not replace a member's authored instructions, tools,
      // model, name, or profile just because setup is retried. Check ownership
      // before either reusing or repairing a missing runtime copy.
      const possibleSlugs = def.slug === agentManagerSlug(userId)
        ? [def.slug, legacyAgentManagerSlug(userId)] : [def.slug];
      const { data: indexes, error } = await supabaseAdmin().from("agents")
        .select("id, slug, owner_user_id, run_visibility, status, cloneable")
        .eq("tenant_id", tenantId).in("slug", possibleSlugs);
      const indexed = indexes?.find((agent) => agent.slug === existing?.slug)
        ?? indexes?.find((agent) => agent.slug === def.slug) ?? indexes?.[0];
      if (error) throw new Error(`Could not inspect member agent ownership: ${error.message}`);
      if (indexed && (indexed.owner_user_id !== userId || indexed.run_visibility !== "private" || indexed.status === "deleted")) {
        throw new Error("personal_managers_required");
      }
      if (indexed) {
        const { data: grantees, error: grantsError } = await supabaseAdmin().from("agent_members")
          .select("user_id").eq("tenant_id", tenantId).eq("agent_id", indexed.id).neq("user_id", userId);
        if (grantsError) throw new Error("Could not inspect member manager sharing.");
        if (indexed.cloneable || grantees?.length) throw new Error("personal_managers_required");
      }
      if (existing) {
        if (existing.status === "archived" || existing.status === "deleted") {
          throw new Error("Member manager is not available.");
        }
        // A previous creation can have reached the runtime but lost its index
        // write. Repair that mirror without replacing the authored definition.
        if (!indexed) {
          const mirror = await mirrorRuntimeAgents(tenantId, [existing]);
          if (!mirror.ok) throw new Error(`Could not index member agent: ${mirror.error}`);
          await stampAgentOwnership(tenantId, existing.slug, { ownerUserId: userId, runVisibility: "private" });
        }
        // Explicit onboarding setup may add its guide, but must never replace
        // the member's authored definition. The narrow helper patches only a
        // missing skill attachment, after the ownership checks above.
        saved.push(def.slug === agentManagerSlug(userId)
          ? await attachOnboardingSkillToAgent({ tenantId, agentSlug: existing.slug, locale })
          : existing);
        continue;
      }
      // An indexed definition missing from the runtime may be customized.
      // Runtime repair must restore that definition, not replace it with seed.
      if (indexed) throw new Error("Member manager needs recovery before onboarding.");
    }
    // Handed to someone else: theirs now, so neither rewritten nor taken back.
    // A failed lookup throws rather than read as "nobody's".
    if (await managerBelongsToSomeoneElse(tenantId, [existing?.slug ?? def.slug, def.slug], userId)) {
      console.warn(`[member-agents] ${existing?.slug ?? def.slug} belongs to someone else now; left as it is`);
      continue;
    }
    // The skill lives in the tenant library, so it must exist before a new
    // manager references it. Existing createMissingOnly managers used the
    // narrow attachment path above rather than the seed-definition rewrite.
    if (def.slug === agentManagerSlug(userId)) {
      await ensureOnboardingSkill(tenantId, locale);
    }
    saved.push(await ensureOne(tenantId, userId, def, existing, codexActive, anthropic));
  }
  return saved;
}

async function managerBelongsToSomeoneElse(tenantId: string, slugs: string[], userId: string): Promise<boolean> {
  for (const slug of new Set(slugs)) {
    if (await specialistInstanceBelongsToSomeoneElse(tenantId, slug, userId)) return true;
  }
  return false;
}

async function ensureOne(
  tenantId: string,
  userId: string,
  def: DefaultMastraAgent,
  existing: RuntimeEditorAgent | null,
  codexActive: boolean,
  anthropic: boolean,
): Promise<RuntimeEditorAgent> {
  const model = existing
    ? existing.model
    : codexActive
      ? (codexEquivalentModel(def.model) ?? CODEX_FLAGSHIP_MODEL)
      : anthropic
        ? (anthropicEquivalentModel(def.model) ?? def.model)
        : def.model;

  const payload = {
    // A legacy row keeps its original slug (threads are bound to it).
    slug: existing?.slug ?? def.slug,
    name: def.name,
    description: def.description,
    instructions: def.instructions,
    model,
    tool_names: def.tool_names,
    skill_names: def.skill_names,
    status: "published" as const,
  };

  const save = existing
    ? await saveRuntimeAgent(tenantId, payload, "PATCH", existing.slug)
    : await saveRuntimeAgent(tenantId, payload, "POST");
  if (!save.ok) {
    throw new Error(
      `Could not ${existing ? "update" : "create"} ${def.slug}: ${save.error}`,
    );
  }

  const mirror = await mirrorRuntimeAgents(tenantId, [save.agent]);
  if (!mirror.ok) {
    throw new Error(`${def.slug} saved but could not be indexed: ${mirror.error}`);
  }

  await stampAgentOwnership(tenantId, save.agent.slug, {
    ownerUserId: userId,
    runVisibility: "private",
  });
  await seedProfileHtml(tenantId, save.agent.slug, def.profile_html);

  return save.agent;
}

/**
 * Seed the default profile card, control-plane-only column so it rides neither
 * the runtime save nor the mirror. Written only when the row has none: a
 * re-sync must not clobber a card the member (or an agent) authored later.
 */
async function seedProfileHtml(
  tenantId: string,
  slug: string,
  profileHtml: string | undefined,
): Promise<void> {
  if (!profileHtml) return;
  const { error } = await supabaseAdmin()
    .from("agents")
    .update({ profile_html: profileHtml })
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .is("profile_html", null);
  if (error) {
    throw new Error(`could not seed profile card for ${slug}: ${error.message}`);
  }
}
