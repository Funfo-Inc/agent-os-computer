import "server-only";

import { stampAgentOwnership, workspaceOwnerUserId } from "@/lib/agents/ownership";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import {
  createRuntimeMcpClient,
  loadRuntimeAgents,
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  type RuntimeEditorAgent,
} from "@/lib/api/runtime-agents";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { ownerIdentity } from "@/lib/api/user-display-name";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  buildSpecialistBaseline,
  computeSpecialistDiff,
  getSpecialistTemplate,
  specialistTemplateForAgentSlug,
  type SpecialistBaseline,
  type SpecialistDiff,
} from "./templates";
import { seededSpecialistTemplates, specialistUserSlug } from "./seed-agents";
import { assertSpecialistInstanceIsCallers } from "./instance-owner";
import type { SpecialistTemplate } from "./types";

export { specialistUserSlug };

/**
 * Create a pending runtime MCP connection for a catalog entry WITHOUT starting
 * the OAuth consent flow. Mirrors the connection-row + runtime-client creation
 * in /api/agents/tools/mcp-clients, but leaves `oauth_status='pending'` so the
 * specialist's detail page authorizes it later ("create first, auth in detail").
 *
 * Per-agent (docs/plans/per-agent-auth.md): when the specialist agent already
 * exists (`agentId`), the connection row belongs to THAT agent. On a first
 * install the agent doesn't exist yet — the row is created keyed to
 * `ownerUserId` and the caller stamps `agent_id` onto it right after the agent
 * is created (`needsAgentStamp`). An existing legacy per-member/shared row is
 * reused as-is (never claimed for one agent — other agents of the same member
 * may still resolve to it through the mint's legacy fallback). Returns the
 * runtime MCP client id to attach to the agent's `mcp_client_ids`.
 */
async function ensurePendingMcpConnection(
  tenantId: string,
  catalogId: string,
  ownerUserId: string | null,
  agentId: string | null,
): Promise<{ clientId: string; rowId: string; needsAgentStamp: boolean }> {
  const entry = getMcpCatalogEntry(catalogId);
  if (!entry) throw new Error(`unknown MCP catalog id: ${catalogId}`);
  const clientId = entry.id;
  const serverKey = entry.id;

  const admin = supabaseAdmin();
  let existing: { id: string } | null = null;
  if (agentId) {
    const { data } = await admin
      .from("agent_mcp_servers")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("lane", "runtime")
      .eq("runtime_mcp_client_id", clientId)
      .eq("runtime_server_key", serverKey)
      .eq("agent_id", agentId)
      .maybeSingle<{ id: string }>();
    existing = data ?? null;
  }
  if (!existing) {
    let lookup = admin
      .from("agent_mcp_servers")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("lane", "runtime")
      .eq("runtime_mcp_client_id", clientId)
      .eq("runtime_server_key", serverKey)
      .is("agent_id", null);
    lookup = ownerUserId
      ? lookup.eq("owner_user_id", ownerUserId)
      : lookup.is("owner_user_id", null);
    const { data } = await lookup.maybeSingle<{ id: string }>();
    existing = data ?? null;
  }

  let rowId: string;
  let createdFresh = false;
  if (existing) {
    rowId = existing.id;
  } else {
    const { data: row, error } = await admin
      .from("agent_mcp_servers")
      .insert({
        tenant_id: tenantId,
        // Agent known ⇒ per-agent row (owner_user_id stays the legacy
        // per-member key, so it is NULL here); agent not created yet ⇒
        // member-keyed for now, stamped per-agent by the caller.
        owner_user_id: agentId ? null : ownerUserId,
        agent_id: agentId,
        connected_by_user_id: ownerUserId,
        lane: "runtime",
        name: entry.name,
        transport: "http",
        url: entry.url,
        auth_type: "oauth",
        oauth_status: "pending",
        runtime_mcp_client_id: clientId,
        runtime_server_key: serverKey,
      })
      .select("id")
      .single();
    if (error || !row) {
      throw new Error(error?.message ?? "could not create MCP connection");
    }
    rowId = row.id;
    createdFresh = true;
  }

  const created = await createRuntimeMcpClient(tenantId, {
    id: clientId,
    serverName: serverKey,
    name: entry.name,
    url: entry.url,
    transport: "http",
    authRef: rowId,
    ...(entry.timeoutMs ? { timeout: entry.timeoutMs } : {}),
  });
  if (!created.ok) {
    // Don't strand a fresh connection row the runtime never learned about.
    if (createdFresh) await admin.from("agent_mcp_servers").delete().eq("id", rowId);
    throw new Error(created.error);
  }
  return { clientId, rowId, needsAgentStamp: createdFresh && !agentId };
}

/**
 * Bind freshly created (still member-keyed) pending MCP rows to the agent that
 * was just created for them — completing the per-agent shape the row couldn't
 * take before the agent existed. Guarded to unstamped rows only; a reused
 * legacy row never passes through here.
 */
async function stampAgentScopedMcpRows(
  tenantId: string,
  agentSlug: string,
  rowIds: string[],
): Promise<void> {
  if (rowIds.length === 0) return;
  const admin = supabaseAdmin();
  const { data: agent } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ id: string }>();
  if (!agent?.id) return;
  await admin
    .from("agent_mcp_servers")
    .update({ agent_id: agent.id, owner_user_id: null })
    .in("id", rowIds)
    .eq("tenant_id", tenantId)
    .is("agent_id", null);
}

/** The agent's Supabase row id, or null when the slug isn't mirrored yet. */
async function agentIdForSlug(tenantId: string, slug: string): Promise<string | null> {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}

/**
 * Create or re-sync the managed specialist agent for a template, in the
 * operator's language. Generalizes `ensureLarkAgent`: pre-creates any pending
 * MCP connections, then POSTs (new) or PATCHes (existing slug) the agent with
 * the template's preset identity/model/tools and `mcp_client_ids`, and mirrors
 * it into the Supabase roster.
 *
 * Ownership has two modes:
 *  - **Per-user** (`opts.ownerUserId` set): a private instance owned by that
 *    member — slug `<template>-<shortUserHash(userId)>`, `run_visibility='private'`.
 *    Idempotent per (user, template). This is the member-driven "Add a
 *    specialist" path. Connection-bearing templates (e.g. `freee`) are supported
 *    too: each member's instance gets its OWN per-member connections (the MCP
 *    row is stamped with `ownerUserId`; freee REST is authorized per-member in
 *    the detail page), so a member's agents act under that member's account.
 *  - **Workspace-scoped** (no `opts.ownerUserId`): one shared instance under the
 *    template's own slug, owned by the workspace owner and left `public`. Used by
 *    CLI-provisioned specialists' post-install (Lark, Browser).
 */
export async function ensureSpecialistAgent(
  template: SpecialistTemplate,
  tenantId: string,
  locale: Locale = DEFAULT_LOCALE,
  opts: { ownerUserId?: string } = {},
): Promise<RuntimeEditorAgent> {
  const copy = template.copy[locale] ?? template.copy[DEFAULT_LOCALE];
  const ownerUserId = opts.ownerUserId ?? null;

  // Every install carries the template's own name in the owner's locale
  // ("Zapier Zoe" / "Zapier ゆず"): the persona is the name, and it is the same
  // on every member's copy — no owner prefix (docs/specialists.md → "Naming").
  // Always the template copy, never the agent's current name, so a re-sync
  // restores the shipped name rather than echoing a rename.
  const instanceName = copy.name;

  const slug = specialistUserSlug(template, ownerUserId);

  // A per-member instance handed to someone else keeps this slug. Re-syncing it
  // here would overwrite the new owner's agent and stamp the caller as owner
  // again (with the new owner's connections still on it), so stop before
  // anything is written. The add and remove routes check the same thing.
  if (ownerUserId) await assertSpecialistInstanceIsCallers(tenantId, slug, ownerUserId);

  // Known when this is a re-sync; null on first install (the pending rows are
  // then created member-keyed and stamped per-agent right after the create).
  const existingAgentId = await agentIdForSlug(tenantId, slug);
  const mcpClientIds: string[] = [];
  const rowsToStamp: string[] = [];
  for (const conn of template.connections) {
    if (conn.kind === "mcp") {
      const ensured = await ensurePendingMcpConnection(
        tenantId,
        conn.catalogId,
        ownerUserId,
        existingAgentId,
      );
      mcpClientIds.push(ensured.clientId);
      if (ensured.needsAgentStamp) rowsToStamp.push(ensured.rowId);
    }
  }

  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    // `error` is null exactly when the read was the synthetic asleep-503, which
    // otherwise surfaces as the useless "…: null". A scaled-to-zero agent
    // computer is a state to report, not a failure to debug.
    throw new Error(
      agents.asleep
        ? "the agent computer is asleep — wake it and try again"
        : `Could not inspect runtime agents: ${agents.error}`,
    );
  }
  const existing = agents.agents.find((a) => a.slug === slug) ?? null;

  if (existing) {
    // Re-sync the managed identity and union the connection ids so a re-add
    // never strands an already-attached connection. The model goes through the
    // same mapping as a fresh install: writing the template's raw `openai/*` id
    // here would knock a subscription workspace back onto its API key, and a
    // re-add is meant to restore the SHIPPED state — which on such a workspace
    // is the `codex/*` twin.
    const resyncModel = await preferredSeedModel(tenantId, template.model);
    const mergedMcp = Array.from(
      new Set([...(existing.mcp_client_ids ?? []), ...mcpClientIds]),
    );
    const mergedSkills = Array.from(
      new Set([...(existing.skill_names ?? []), ...(template.skillNames ?? [])]),
    );
    const save = await saveRuntimeAgent(
      tenantId,
      {
        slug: existing.slug,
        name: instanceName,
        description: copy.description,
        instructions: copy.instructions,
        model: resyncModel,
        tool_names: template.toolNames,
        mcp_client_ids: mergedMcp,
        skill_names: mergedSkills,
        status: "published",
        // Template-shipped profile (stamped control-plane-side by the save
        // path). Omitted when the template ships none, so a re-sync never
        // clears a profile the admin agent generated for this instance.
        ...(copy.profileHtml ? { profileHtml: copy.profileHtml } : {}),
      },
      "PATCH",
      existing.slug,
    );
    if (!save.ok) {
      throw new Error(`Could not update existing ${slug} agent: ${save.error}`);
    }
    const mirror = await mirrorRuntimeAgents(tenantId, [save.agent]);
    if (!mirror.ok) {
      throw new Error(`${slug} agent updated but could not be indexed: ${mirror.error}`);
    }
    await stampSpecialistOwner(tenantId, save.agent.slug, ownerUserId, false);
    await stampSpecialistProvenance(tenantId, save.agent.slug, template, locale, {
      model: resyncModel,
    });
    // Covers the rare case where the agent existed in the runtime but wasn't
    // mirrored yet when the pending rows were created (no-op otherwise).
    await stampAgentScopedMcpRows(tenantId, save.agent.slug, rowsToStamp);
    return save.agent;
  }

  // A brand-new specialist is born on the workspace's ChatGPT subscription when
  // one is connected (codex/* equivalent of the template model), so it never
  // shows an "API key required" banner. Falls back to the template's OpenAI-API
  // model when no subscription is connected.
  const seedModel = await preferredSeedModel(tenantId, template.model);
  const save = await saveRuntimeAgent(
    tenantId,
    {
      slug,
      name: instanceName,
      description: copy.description,
      instructions: copy.instructions,
      model: seedModel,
      tool_names: template.toolNames,
      mcp_client_ids: mcpClientIds,
      skill_names: template.skillNames ?? [],
      status: "published",
      ...(copy.profileHtml ? { profileHtml: copy.profileHtml } : {}),
    },
    "POST",
  );
  if (!save.ok) {
    throw new Error(`Could not create ${slug} agent: ${save.error}`);
  }
  const mirror = await mirrorRuntimeAgents(tenantId, [save.agent]);
  if (!mirror.ok) {
    throw new Error(`${slug} agent created but could not be indexed: ${mirror.error}`);
  }
  await stampSpecialistOwner(tenantId, save.agent.slug, ownerUserId, true);
  // Baseline the model that was actually WRITTEN. `preferredSeedModel` may have
  // mapped the template's `openai/*` id to its `codex/*` twin, and a baseline
  // holding the unmapped id makes every such instance read as "the user changed
  // the model" from the moment it is installed — which parks it on the manual
  // update flow forever, because `autoApplyPlan` refuses a partial apply.
  await stampSpecialistProvenance(tenantId, save.agent.slug, template, locale, {
    model: seedModel,
  });
  // The agent exists now — bind the pending rows created above to it
  // (per-agent auth from day one for fresh installs).
  await stampAgentScopedMcpRows(tenantId, save.agent.slug, rowsToStamp);
  return save.agent;
}

/**
 * Give a member who just joined the specialists every member starts with. Only
 * ever creates: a re-accepted invite finds the member's existing instance and
 * must not overwrite what they changed on it, which is what a re-sync through
 * `ensureSpecialistAgent` would do. Provisioning seeds the owner's in its bulk
 * insert instead (`seededSpecialistAgent`).
 */
export async function ensureSeededSpecialists(
  tenantId: string,
  userId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<void> {
  for (const template of seededSpecialistTemplates()) {
    const existing = await agentIdForSlug(tenantId, specialistUserSlug(template, userId));
    if (existing) continue;
    await ensureSpecialistAgent(template, tenantId, locale, { ownerUserId: userId });
  }
}

/** The agent's owner (per-member connection binding); null for workspace-scoped. */
async function agentOwnerUserId(
  tenantId: string,
  slug: string,
): Promise<string | null> {
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .maybeSingle<{ owner_user_id: string | null }>();
  return data?.owner_user_id ?? null;
}

export type SpecialistUpdateResult = {
  agent: RuntimeEditorAgent;
  fromVersion: string | null;
  toVersion: string;
  /** What the apply actually changed relative to the agent's prior config. */
  toolsAdded: string[];
  toolsRemoved: string[];
  skillsAdded: string[];
  skillsRemoved: string[];
  /** User-owned fields adopted from the new template on the caller's request. */
  replacedFields: string[];
};

/**
 * The set of changes an admin (via the specialist-update skill) approved for a
 * specialist. There is NO baseline gating: the diff is surfaced to the user in
 * chat and they decide the subset — this carries exactly that decision.
 *
 *  - `addTools`/`removeTools`, `addSkills`/`removeSkills`: explicit ids to
 *    add/drop (typically the template's newly-shipped / retired ids the user
 *    okayed). Applied to the agent's CURRENT list; the user's own additions are
 *    left alone unless named in a remove list.
 *  - `adopt*`: adopt the template's latest value for a user-owned field. The
 *    server pulls the value from the template copy (the agent never supplies
 *    prose), so a kept field stays exactly as the user has it.
 */
export type SpecialistApplyInput = {
  addTools?: string[];
  removeTools?: string[];
  addSkills?: string[];
  removeSkills?: string[];
  adoptInstructions?: boolean;
  adoptName?: boolean;
  adoptDescription?: boolean;
  adoptModel?: boolean;
};

/**
 * Apply an admin-approved update to an INSTALLED specialist, in place
 * (same slug — chat history is preserved). Unlike a silent auto-merge, this
 * applies EXACTLY the change set the user directed in admin chat (see
 * `SpecialistApplyInput`): named tools/skills are added/dropped on top of the
 * agent's current lists, and a user-owned field is overwritten only when the
 * user asked to adopt the template's latest value.
 *
 * Applies via `saveRuntimeAgent` (PATCH → a new agent_versions snapshot, never
 * touches memory/threads), mirrors Supabase, then re-stamps `template_version`
 * (→ latest, so detection clears) + `template_baseline` (→ what this version
 * ships, so kept customizations still read as "customized" next time).
 *
 * CLI specialists reach this only through the auto-update sweep, for copy-only
 * bumps (`cliNeedsReinstall`); a bump that adds tools or skills goes through
 * the install stream (reinstall).
 */
export async function applySpecialistUpdate(
  template: SpecialistTemplate,
  tenantId: string,
  agentSlug: string,
  ownerLocale: Locale = DEFAULT_LOCALE,
  input: SpecialistApplyInput = {},
): Promise<SpecialistUpdateResult> {
  const copy = template.copy[ownerLocale] ?? template.copy[DEFAULT_LOCALE];

  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) {
    // `error` is null exactly when the read was the synthetic asleep-503, which
    // otherwise surfaces as the useless "…: null". A scaled-to-zero agent
    // computer is a state to report, not a failure to debug.
    throw new Error(
      agents.asleep
        ? "the agent computer is asleep — wake it and try again"
        : `Could not inspect runtime agents: ${agents.error}`,
    );
  }
  const existing = agents.agents.find((a) => a.slug === agentSlug) ?? null;
  if (!existing) throw new Error(`agent ${agentSlug} not found in runtime`);

  const ownerUserId = await agentOwnerUserId(tenantId, agentSlug);

  const { data: row } = await supabaseAdmin()
    .from("agents")
    .select("template_version")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ template_version: string | null }>();

  // --- managed lists: apply exactly the approved add/remove ------------------
  const applyList = (
    current: string[],
    add: string[] | undefined,
    remove: string[] | undefined,
  ): string[] => {
    const removeSet = new Set(remove ?? []);
    const out: string[] = [];
    for (const x of current) if (!removeSet.has(x) && !out.includes(x)) out.push(x);
    for (const x of add ?? []) if (!out.includes(x)) out.push(x);
    return out;
  };
  const curTools = existing.tool_names ?? [];
  const curSkills = existing.skill_names ?? [];
  const nextTools = applyList(curTools, input.addTools, input.removeTools);
  const nextSkills = applyList(curSkills, input.addSkills, input.removeSkills);
  const diff = (before: string[], after: string[]) => ({
    added: after.filter((x) => !before.includes(x)),
    removed: before.filter((x) => !after.includes(x)),
  });
  const toolsDiff = diff(curTools, nextTools);
  const skillsDiff = diff(curSkills, nextSkills);

  // --- user-owned: adopt the template's latest value only when asked --------
  const replacedFields: string[] = [];
  const nextName = input.adoptName
    ? (replacedFields.push("name"), copy.name)
    : existing.name ?? "";
  const nextDescription = input.adoptDescription
    ? (replacedFields.push("description"), copy.description)
    : existing.description ?? "";
  const nextInstructions = input.adoptInstructions
    ? (replacedFields.push("instructions"), copy.instructions)
    : existing.instructions ?? "";
  // The SEEDED model, not the raw template id: on a subscription workspace
  // `preferredSeedModel` maps `openai/*` to its `codex/*` twin, and adopting
  // the unmapped id would quietly move this agent off the subscription and
  // onto the API key — a billing change nobody asked for, on an update that
  // was only meant to ship a new prompt.
  const seededModel = await preferredSeedModel(tenantId, template.model);
  const nextModel = input.adoptModel
    ? (replacedFields.push("model"), seededModel)
    : existing.model ?? "";

  // --- connection wiring (idempotent; never touches credentials) ------------
  const agentId = await agentIdForSlug(tenantId, agentSlug);
  const mcpClientIds: string[] = [];
  for (const conn of template.connections) {
    if (conn.kind === "mcp") {
      const ensured = await ensurePendingMcpConnection(
        tenantId,
        conn.catalogId,
        ownerUserId,
        agentId,
      );
      mcpClientIds.push(ensured.clientId);
    }
  }
  const mergedMcp = Array.from(
    new Set([...(existing.mcp_client_ids ?? []), ...mcpClientIds]),
  );

  const save = await saveRuntimeAgent(
    tenantId,
    {
      slug: existing.slug,
      name: nextName,
      description: nextDescription,
      instructions: nextInstructions,
      model: nextModel,
      tool_names: nextTools,
      mcp_client_ids: mergedMcp,
      skill_names: nextSkills,
      status: "published",
      // Template-shipped profile rides every update (same managed-field
      // semantics as the re-sync in ensureSpecialistAgent). Omitted when the
      // template ships none, so an update never clears an instance-authored
      // profile.
      ...(copy.profileHtml ? { profileHtml: copy.profileHtml } : {}),
      changeMessage: `Update ${template.slug} ${row?.template_version ?? "?"} → ${template.version}`,
    },
    "PATCH",
    existing.slug,
  );
  if (!save.ok) {
    throw new Error(`Could not update ${agentSlug}: ${save.error}`);
  }
  const mirror = await mirrorRuntimeAgents(tenantId, [save.agent]);
  if (!mirror.ok) {
    throw new Error(`${agentSlug} updated but could not be indexed: ${mirror.error}`);
  }
  // Move the version forward so detection clears; re-baseline to what THIS
  // template version ships (kept customizations stay flagged next time).
  // `nextModel`, not `template.model`: the model actually on the agent now —
  // either the adopted template model or the one the apply deliberately kept.
  await stampSpecialistProvenance(tenantId, agentSlug, template, ownerLocale, {
    model: nextModel,
  });

  // Read the stamp back rather than reporting what we meant to write: callers
  // use `toVersion` to decide whether the update actually landed (the hub
  // fails the update when it doesn't), and a value copied from `template`
  // would confirm itself no matter what reached the database.
  const { data: stamped } = await supabaseAdmin()
    .from("agents")
    .select("template_version")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ template_version: string | null }>();

  return {
    agent: save.agent,
    fromVersion: row?.template_version ?? null,
    toVersion: stamped?.template_version ?? template.version,
    toolsAdded: toolsDiff.added,
    toolsRemoved: toolsDiff.removed,
    skillsAdded: skillsDiff.added,
    skillsRemoved: skillsDiff.removed,
    replacedFields,
  };
}

/**
 * Record which template + version this agent was provisioned from, plus a
 * baseline snapshot of what the template shipped (in the owner's locale). The
 * update flow reads these to detect "update available" and to tell the user's
 * own edits apart from the shipped defaults. Control-plane only.
 *
 * `override` lets a CLI provisioner (e.g. Lark, whose skill ids are resolved at
 * install, not statically listed on the template) capture the LIVE agent config
 * as the baseline instead of the static template fields.
 */
export async function stampSpecialistProvenance(
  tenantId: string,
  slug: string,
  template: SpecialistTemplate,
  locale: Locale,
  override?: Partial<SpecialistBaseline>,
): Promise<void> {
  const baseline: SpecialistBaseline = {
    ...buildSpecialistBaseline(template, locale),
    ...override,
  };
  await supabaseAdmin()
    .from("agents")
    .update({
      template_id: template.slug,
      template_version: template.version,
      template_baseline: baseline,
    })
    .eq("tenant_id", tenantId)
    .eq("slug", slug);
}

/**
 * Stamp a freshly created/re-synced specialist so it is never ownerless ("every
 * agent belongs to a human").
 *  - Per-user instance (`ownerUserId` set): owned by that member, `private`.
 *  - Workspace-scoped (no `ownerUserId`): owned by the workspace owner, left at
 *    its `public` default so every member can still run it.
 */
async function stampSpecialistOwner(
  tenantId: string,
  slug: string,
  ownerUserId: string | null,
  created: boolean,
): Promise<void> {
  if (ownerUserId) {
    // Default a NEWLY created per-member specialist to private. On a re-sync of
    // an existing agent, leave run_visibility untouched — otherwise a user who
    // later switched the agent to public would have it silently reverted the
    // next time anything re-provisions the specialist.
    // Never over another person's ownership: the instance may have been
    // handed over between the check at the start of the sync and this write.
    await stampAgentOwnership(tenantId, slug, {
      ownerUserId,
      unlessOwnedByAnother: true,
      ...(created ? { runVisibility: "private" as const } : {}),
    });
    return;
  }
  const workspaceOwner = await workspaceOwnerUserId(tenantId);
  if (workspaceOwner) {
    // Only so the agent is never ownerless: one handed to someone else stays theirs.
    await stampAgentOwnership(tenantId, slug, { ownerUserId: workspaceOwner, unlessOwnedByAnother: true });
  }
}



export type SpecialistUpdateEntry = SpecialistDiff & { agentSlug: string; name: string };

/**
 * Field-level update diffs for every stamped specialist in a tenant — the data
 * behind the specialist-update skill (admin chat) and the hub badge. Each
 * agent's diff is computed in its OWNER's locale so a copy edit in ja/zh doesn't
 * read as "changed" against the en template.
 *
 *  - `ownerUserId`: scope to that member's own instances + workspace-shared ones
 *    (the hub, per-member). Omit to return ALL specialists in the tenant (the
 *    admin agent, which manages everyone's).
 *  - `viewerLocale`: locale for workspace-shared (ownerless) rows.
 */
export async function listSpecialistDiffs(
  tenantId: string,
  opts: { ownerUserId?: string; viewerLocale?: Locale } = {},
): Promise<SpecialistUpdateEntry[]> {
  let query = supabaseAdmin()
    .from("agents")
    .select(
      "slug, name, tool_names, skill_names, instructions, description, model, template_id, template_version, template_baseline, owner_user_id",
    )
    .eq("tenant_id", tenantId)
    .not("template_id", "is", null);
  if (opts.ownerUserId) {
    query = query.or(`owner_user_id.eq.${opts.ownerUserId},owner_user_id.is.null`);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);

  // One `auth.admin` lookup per distinct owner, not per agent: a member with
  // eight specialists appears eight times in this loop.
  const ownerCache = new Map<string, { displayName: string | null; locale: Locale }>();
  const identityFor = async (userId: string) => {
    const cached = ownerCache.get(userId);
    if (cached) return cached;
    const resolved = await ownerIdentity(userId);
    ownerCache.set(userId, resolved);
    return resolved;
  };
  const out: SpecialistUpdateEntry[] = [];
  for (const row of data ?? []) {
    const template = row.template_id ? getSpecialistTemplate(row.template_id) : null;
    if (!template) continue;
    const locale: Locale = row.owner_user_id
      ? (await identityFor(row.owner_user_id)).locale
      : (opts.viewerLocale ?? DEFAULT_LOCALE);
    const baseline = (row.template_baseline ?? {}) as Partial<SpecialistBaseline>;
    const diff = computeSpecialistDiff(
      template,
      row,
      row.template_version,
      baseline,
      locale,
      // What this template seeds HERE — see `expectedModel`. Without it every
      // instance on a subscription workspace reports a model change it does
      // not have, on every pass.
      await preferredSeedModel(tenantId, template.model),
    );
    out.push({ agentSlug: row.slug, name: row.name ?? diff.slug, ...diff });
  }
  return out;
}

