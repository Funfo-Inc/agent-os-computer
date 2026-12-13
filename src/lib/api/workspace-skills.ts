import "server-only";

import {
  DEFAULT_SKILL_IDS,
  diffWorkspaceSkillIndex,
  inferredSkillSource,
  type RuntimeSkillListEntry,
  type WorkspaceSkillMeta,
  type WorkspaceSkillSource,
} from "@/lib/api/workspace-skills-index";
import { supabaseAdmin } from "@/lib/supabase/server";

export { parseRuntimeSkillList } from "@/lib/api/workspace-skills-index";
export type { WorkspaceSkillMeta, WorkspaceSkillSource };

/**
 * DB mutators for the `public.workspace_skills` control-plane index
 * (docs/plans/skill-sharing.md phase 4a; pure parsing/diff logic in
 * `workspace-skills-index.ts`).
 *
 * The runtime `editor.skill` store owns skill content and versions; this
 * module maintains the app-side mirror that gives skills an identity —
 * provenance (who created it, through which agent, via which path) plus the
 * list metadata the library page needs without waking a sleeping runtime.
 *
 * Two write paths keep it converged:
 *  - Synchronous stamps from the control-plane routes that create/delete
 *    skills (upload, bundle, delete) — these know the acting user.
 *  - `reconcileWorkspaceSkills`, run on library reads, which diffs the
 *    runtime list against the index: inserts rows the index is missing
 *    (agent-authored skills, pre-index history), refreshes drifted metadata,
 *    and prunes rows whose skill no longer exists.
 *
 * Index maintenance must never break the skill operation it rides on — every
 * exported mutator swallows its own errors (log + move on).
 */

type IndexRow = {
  skill_id: string;
  name: string;
  description: string | null;
  source: string;
  created_by_user_id: string | null;
  created_by_agent_slug: string | null;
  updated_by_user_id: string | null;
  updated_by_agent_slug: string | null;
  active_version_number: number | null;
  version_count: number | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

const ROW_COLUMNS =
  "skill_id, name, description, source, created_by_user_id, created_by_agent_slug, updated_by_user_id, updated_by_agent_slug, active_version_number, version_count, is_default, created_at, updated_at";

function toMeta(row: IndexRow): WorkspaceSkillMeta {
  const source: WorkspaceSkillSource =
    row.source === "chat" ||
    row.source === "upload" ||
    row.source === "default" ||
    row.source === "import"
      ? row.source
      : "unknown";
  return {
    skillId: row.skill_id,
    name: row.name,
    description: row.description,
    source,
    createdByUserId: row.created_by_user_id,
    createdByAgentSlug: row.created_by_agent_slug,
    updatedByUserId: row.updated_by_user_id,
    updatedByAgentSlug: row.updated_by_agent_slug,
    activeVersionNumber: row.active_version_number,
    versionCount: row.version_count,
    isDefault: row.is_default,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Record a skill the control plane just created/updated through the runtime
 * (upload routes today; the phase-4b runtime event ingest later).
 *
 * Authorship and editorship answer different questions and are kept apart:
 *  - `created_by_*` is first-write-wins — the author of a skill doesn't change
 *    because someone else refined it later. The one exception is an `unknown`
 *    row adopting real provenance: it was reconciled from the runtime before
 *    anyone knew who made it, so the first actor we learn about IS the author.
 *  - `updated_by_*` is overwritten on every subsequent write, so "who should I
 *    ask about this skill" stays answerable after the tenth `skill_upsert`.
 *    Left null while the skill is still exactly as first authored.
 */
export async function stampWorkspaceSkill(
  tenantId: string,
  skill: RuntimeSkillListEntry,
  provenance: {
    source: WorkspaceSkillSource;
    createdByUserId?: string | null;
    createdByAgentSlug?: string | null;
  },
): Promise<void> {
  try {
    const admin = supabaseAdmin();
    const { data: existing, error: readError } = await admin
      .from("workspace_skills")
      .select("skill_id, source")
      .eq("tenant_id", tenantId)
      .eq("skill_id", skill.id)
      .maybeSingle();
    if (readError) throw readError;

    const metadata = {
      name: skill.name ?? "",
      description: skill.description ?? null,
      active_version_number: skill.activeVersionNumber ?? null,
      version_count: skill.versionCount ?? null,
      updated_at: new Date().toISOString(),
    };

    if (!existing) {
      const { error } = await admin.from("workspace_skills").insert({
        tenant_id: tenantId,
        skill_id: skill.id,
        ...metadata,
        source: provenance.source,
        created_by_user_id: provenance.createdByUserId ?? null,
        created_by_agent_slug: provenance.createdByAgentSlug ?? null,
        is_default: DEFAULT_SKILL_IDS.has(skill.id) || provenance.source === "default",
      });
      if (error) throw error;
      return;
    }

    // `unknown` and `import` are both guesses the reconciler made from an id
    // alone, so real provenance replaces them. Anything else was witnessed and
    // stands.
    const inferred = existing.source === "unknown" || existing.source === "import";
    const adoptProvenance = inferred && provenance.source !== "unknown";
    // An actor adopting authorship isn't also an "editor" — that would read as
    // "created by Wei, last updated by Wei" on a skill nobody has touched since.
    const editor =
      !adoptProvenance && (provenance.createdByUserId || provenance.createdByAgentSlug)
        ? {
            updated_by_user_id: provenance.createdByUserId ?? null,
            updated_by_agent_slug: provenance.createdByAgentSlug ?? null,
          }
        : {};
    const { error } = await admin
      .from("workspace_skills")
      .update({
        ...metadata,
        ...editor,
        ...(adoptProvenance
          ? {
              source: provenance.source,
              created_by_user_id: provenance.createdByUserId ?? null,
              created_by_agent_slug: provenance.createdByAgentSlug ?? null,
            }
          : {}),
      })
      .eq("tenant_id", tenantId)
      .eq("skill_id", skill.id);
    if (error) throw error;
  } catch (err) {
    console.warn("[workspace-skills] stamp failed", tenantId, skill.id, err);
  }
}

/**
 * The index as it currently stands — no runtime call, no reconciliation.
 *
 * This is the read the index was built for: surfaces that want to show whose
 * skills these are (the agents page's Skills section) get provenance straight
 * from Postgres, without waking a scaled-to-zero runtime or riding the
 * ~28s 502-retry the library's runtime-proxied read has to tolerate. The
 * trade-off is staleness — a skill created since the last library visit is
 * missing until something reconciles — which is the right trade for a
 * secondary section on a page whose job is agents.
 */
export async function readWorkspaceSkillIndex(
  tenantId: string,
): Promise<Record<string, WorkspaceSkillMeta>> {
  try {
    const { data, error } = await supabaseAdmin()
      .from("workspace_skills")
      .select(ROW_COLUMNS)
      .eq("tenant_id", tenantId);
    if (error) throw error;
    return Object.fromEntries(((data ?? []) as IndexRow[]).map((row) => [row.skill_id, toMeta(row)]));
  } catch (err) {
    console.warn("[workspace-skills] index read failed", tenantId, err);
    return {};
  }
}

/** Drop the index row after a skill is deleted from the runtime. */
export async function removeWorkspaceSkill(tenantId: string, skillId: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin()
      .from("workspace_skills")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("skill_id", skillId);
    if (error) throw error;
  } catch (err) {
    console.warn("[workspace-skills] remove failed", tenantId, skillId, err);
  }
}

/**
 * Heal the index against the runtime list (truth) and return the merged
 * metadata for the caller to serve. Missing rows are inserted with the best
 * source their id implies — `default` for baked default skills, `import` for
 * the CLI-tool skill families, `unknown` otherwise (see
 * `inferredSkillSource`); phase 4b upgrades the guesses as agents report real
 * provenance. Stale rows are pruned; drifted name/description/version
 * metadata is refreshed.
 *
 * Returns the post-reconcile rows keyed by skill id — or whatever the index
 * currently holds if reconciliation fails (never throws).
 */
export async function reconcileWorkspaceSkills(
  tenantId: string,
  runtimeSkills: RuntimeSkillListEntry[],
): Promise<Record<string, WorkspaceSkillMeta>> {
  const admin = supabaseAdmin();
  try {
    const { data: rows, error } = await admin
      .from("workspace_skills")
      .select(ROW_COLUMNS)
      .eq("tenant_id", tenantId);
    if (error) throw error;
    const indexRows = (rows ?? []) as IndexRow[];
    const { missing, stale, drifted, reclassified } = diffWorkspaceSkillIndex(
      runtimeSkills,
      indexRows,
    );

    if (missing.length > 0) {
      const now = new Date().toISOString();
      const { error: insertError } = await admin.from("workspace_skills").insert(
        missing.map((skill) => ({
          tenant_id: tenantId,
          skill_id: skill.id,
          name: skill.name ?? "",
          description: skill.description ?? null,
          source: inferredSkillSource(skill.id),
          is_default: DEFAULT_SKILL_IDS.has(skill.id),
          active_version_number: skill.activeVersionNumber ?? null,
          version_count: skill.versionCount ?? null,
          updated_at: now,
        })),
      );
      if (insertError) throw insertError;
    }

    if (stale.length > 0) {
      const { error: deleteError } = await admin
        .from("workspace_skills")
        .delete()
        .eq("tenant_id", tenantId)
        .in("skill_id", stale);
      if (deleteError) throw deleteError;
    }

    for (const skill of drifted) {
      const { error: updateError } = await admin
        .from("workspace_skills")
        .update({
          name: skill.name ?? "",
          description: skill.description ?? null,
          active_version_number: skill.activeVersionNumber ?? null,
          version_count: skill.versionCount ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId)
        .eq("skill_id", skill.id);
      if (updateError) throw updateError;
    }

    // Upgrade rows whose stored origin was only ever a guess — e.g. a skill
    // indexed as `unknown` before its id joined DEFAULT_SKILL_IDS (a default
    // that shipped in a later runtime image). Witnessed provenance never
    // passes through here; the diff only reclassifies inferences.
    for (const entry of reclassified) {
      const { error: reclassifyError } = await admin
        .from("workspace_skills")
        .update({
          source: entry.source,
          is_default: entry.isDefault,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId)
        .eq("skill_id", entry.skillId);
      if (reclassifyError) throw reclassifyError;
    }

    const { data: finalRows, error: finalError } = await admin
      .from("workspace_skills")
      .select(ROW_COLUMNS)
      .eq("tenant_id", tenantId);
    if (finalError) throw finalError;
    return Object.fromEntries(
      ((finalRows ?? []) as IndexRow[]).map((row) => [row.skill_id, toMeta(row)]),
    );
  } catch (err) {
    console.warn("[workspace-skills] reconcile failed", tenantId, err);
    // Serve whatever the index already holds — the library degrades to
    // "no provenance" rather than failing the read.
    try {
      const { data: rows } = await admin
        .from("workspace_skills")
        .select(ROW_COLUMNS)
        .eq("tenant_id", tenantId);
      return Object.fromEntries(
        ((rows ?? []) as IndexRow[]).map((row) => [row.skill_id, toMeta(row)]),
      );
    } catch {
      return {};
    }
  }
}
