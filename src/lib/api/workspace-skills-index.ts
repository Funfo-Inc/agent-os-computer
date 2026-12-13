/**
 * Pure types + logic for the `workspace_skills` control-plane index
 * (docs/plans/skill-sharing.md phase 4a). Kept free of `server-only`/
 * `supabaseAdmin` so the parsing and diffing can be unit-tested; the DB
 * mutators that apply these results live in `workspace-skills.ts`.
 */

// Baked default skills published to every tenant by the runtime's
// skill-bootstrap (`apps/mastra-runtime/default-skills/`). Reconciled rows
// with these ids are stamped `source='default'` instead of `'unknown'`.
//
// This list is a control-plane mirror of a runtime-image directory, so it goes
// stale silently every time a default skill ships. `workspace-skills-index.test.ts`
// reads that directory and fails when the two drift — which is how `new-agent`
// and `project-management` were caught sitting here unlisted, rendering as
// authorless in every tenant.
export const DEFAULT_SKILL_IDS: ReadonlySet<string> = new Set([
  "agent-coaching",
  "agent-evaluation",
  "agent-profile",
  "ai-visibility",
  "archify",
  "deep-research",
  "doc-to-markdown",
  "docx",
  "agent-os-platform",
  "facebook-setup",
  "freee-api-skill",
  "git-workspace",
  "github",
  "goal-setting",
  "google-ads",
  "google-ads-setup",
  "google-analytics",
  "google-app-setup",
  "html-design",
  "instagram-setup",
  "landing-page",
  "meeting-minutes",
  "meta-ads",
  "meta-ads-setup",
  "new-agent",
  "note-writing",
  "personal-setup",
  "pptx",
  "project-authoring",
  "project-management",
  "sales-reconciliation",
  "skill-creator",
  "video-editing",
  "voice-production",
  "xlsx",
  "zengin",
]);

/**
 * Default skills the agent computer image no longer ships: a control-plane
 * mirror of `RETIRED_DEFAULT_SKILL_IDS` in
 * apps/mastra-runtime/src/skill-bootstrap.ts, checked against it by the test
 * next to this file. An agent keeps a retired id in its `skill_names` on
 * purpose (the runtime skips names that no longer resolve), so whatever offers
 * an agent's skills to a person to pick from leaves these out: the skill
 * behind the id is gone.
 */
export const RETIRED_SKILL_IDS: ReadonlySet<string> = new Set([
  "latex-to-html",
  "funfo-platform",
  "project-slides",
]);

// Skill families a CLI runtime tool imports wholesale into the library
// (`POST /admin/skills/import` during the lark-cli / gws-cli post-install).
// They are nobody's personal authorship, but they aren't anonymous either —
// mapping the prefix lets a reconciled row say "Installed by a workspace tool"
// instead of showing no origin at all. On the current fleet this is the
// difference between ~63 unattributed skills and ~63 correctly labelled ones.
const IMPORTED_SKILL_PREFIXES = ["lark-", "gws-"] as const;

/**
 * The best `source` we can infer for a skill the index has never seen, given
 * only its id. Real provenance always beats this: an upload stamps its route
 * synchronously, and a chat event upgrades the row when it arrives.
 */
export function inferredSkillSource(skillId: string): WorkspaceSkillSource {
  if (DEFAULT_SKILL_IDS.has(skillId)) return "default";
  if (IMPORTED_SKILL_PREFIXES.some((prefix) => skillId.startsWith(prefix))) return "import";
  return "unknown";
}

export type WorkspaceSkillSource = "chat" | "upload" | "default" | "import" | "unknown";

/** The runtime list-entry fields the index cares about. */
export type RuntimeSkillListEntry = {
  id: string;
  name?: string | null;
  description?: string | null;
  activeVersionNumber?: number | null;
  versionCount?: number | null;
};

/** App-facing provenance row, served as `meta[skillId]` by the skills routes. */
export type WorkspaceSkillMeta = {
  skillId: string;
  name: string;
  description: string | null;
  source: WorkspaceSkillSource;
  createdByUserId: string | null;
  createdByAgentSlug: string | null;
  /** Who last changed the skill — null while it is still as first authored. */
  updatedByUserId: string | null;
  updatedByAgentSlug: string | null;
  activeVersionNumber: number | null;
  versionCount: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

/** The index-row fields the diff compares (subset of the DB row). */
export type WorkspaceSkillIndexRowLite = {
  skill_id: string;
  name: string;
  description: string | null;
  source: string;
  is_default: boolean;
  active_version_number: number | null;
  version_count: number | null;
};

/** Narrow an unknown runtime list payload down to the fields we mirror. */
export function parseRuntimeSkillList(skills: unknown): RuntimeSkillListEntry[] {
  if (!Array.isArray(skills)) return [];
  const entries: RuntimeSkillListEntry[] = [];
  for (const item of skills) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id) continue;
    entries.push({
      id: record.id,
      name: typeof record.name === "string" ? record.name : null,
      description: typeof record.description === "string" ? record.description : null,
      activeVersionNumber:
        typeof record.activeVersionNumber === "number" ? record.activeVersionNumber : null,
      versionCount: typeof record.versionCount === "number" ? record.versionCount : null,
    });
  }
  return entries;
}

/**
 * Pure diff between the runtime list (truth) and the index rows:
 *  - `missing`      — runtime skills with no index row (insert)
 *  - `stale`        — index rows whose skill no longer exists (delete)
 *  - `drifted`      — runtime skills whose mirrored metadata changed (update)
 *  - `reclassified` — rows whose stored origin was a GUESS that the current
 *    inference rules improve on (update source/is_default)
 */
export function diffWorkspaceSkillIndex(
  runtimeSkills: RuntimeSkillListEntry[],
  indexRows: WorkspaceSkillIndexRowLite[],
): {
  missing: RuntimeSkillListEntry[];
  stale: string[];
  drifted: RuntimeSkillListEntry[];
  reclassified: Array<{ skillId: string; source: WorkspaceSkillSource; isDefault: boolean }>;
} {
  const runtimeById = new Map(runtimeSkills.map((s) => [s.id, s]));
  const indexed = new Map(indexRows.map((r) => [r.skill_id, r]));
  const missing = runtimeSkills.filter((s) => !indexed.has(s.id));
  const stale = indexRows.map((r) => r.skill_id).filter((id) => !runtimeById.has(id));
  const drifted = runtimeSkills.filter((s) => {
    const row = indexed.get(s.id);
    if (!row) return false;
    return (
      (s.name ?? "") !== row.name ||
      (s.description ?? null) !== (row.description ?? null) ||
      (s.activeVersionNumber ?? null) !== (row.active_version_number ?? null) ||
      (s.versionCount ?? null) !== (row.version_count ?? null)
    );
  });
  // A stored `unknown` is a reconciler guess, not a witnessed fact — so when a
  // skill joins DEFAULT_SKILL_IDS after its row was written (a default that
  // shipped in a later image, e.g. `project-authoring`), or a new import
  // prefix is mapped, the row upgrades to what the id now implies. Witnessed
  // sources (chat/upload) are never touched, and `is_default` heals whenever
  // the baked list says so — being a built-in is a fact about the id.
  const reclassified: Array<{
    skillId: string;
    source: WorkspaceSkillSource;
    isDefault: boolean;
  }> = [];
  for (const row of indexRows) {
    if (!runtimeById.has(row.skill_id)) continue;
    const inferred = inferredSkillSource(row.skill_id);
    const wantDefault = DEFAULT_SKILL_IDS.has(row.skill_id);
    const source =
      row.source === "unknown" && inferred !== "unknown"
        ? inferred
        : (row.source as WorkspaceSkillSource);
    const isDefault = wantDefault || row.is_default;
    if (source !== row.source || isDefault !== row.is_default) {
      reclassified.push({ skillId: row.skill_id, source, isDefault });
    }
  }
  return { missing, stale, drifted, reclassified };
}
