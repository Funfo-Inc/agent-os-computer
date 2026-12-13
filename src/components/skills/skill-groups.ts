/**
 * Group a workspace's skills by where they came from.
 *
 * Three bands, in descending order of "does this workspace own it":
 *   1. member  — skills the team wrote here (chat-authored or uploaded)
 *   2. default — baked defaults every workspace ships with
 *   3. tool    — imported wholesale by a CLI runtime tool (lark-cli, gws-cli)
 * plus `unknown` for rows the index can't place, which sorts last.
 *
 * Ordered this way because the bands are wildly lopsided: a mature tenant runs
 * ~77 skills of which ~10 are defaults and ~66 are tool imports, so the handful
 * the team actually wrote — the only ones that are really workspace IP — would
 * be invisible if origin didn't lead. Within the member band the author rides
 * on each row rather than splitting into a section per person: at this scale
 * that would be a wall of one-item groups.
 *
 * Pure — no React, no fetching — so the ordering rules are testable directly.
 */

import type { WorkspaceSkillMetaEntry } from "@/components/agents/types";

export type SkillBandKind = "member" | "default" | "tool" | "unknown";

export type SkillBand<T> = {
  kind: SkillBandKind;
  /** Localized heading, supplied by the caller so this stays pure. */
  label: string;
  skills: T[];
};

const BAND_ORDER: Record<SkillBandKind, number> = {
  member: 0,
  default: 1,
  tool: 2,
  unknown: 3,
};

export type SkillBandLabels = {
  member: string;
  builtIn: string;
  tool: string;
  unknown: string;
};

/**
 * True when a skill is the team's own work rather than something the workspace
 * shipped with. `isDefault` wins over `source`: re-publishing a default skill
 * through `skill_upsert` stamps it `chat`, but it is still a built-in.
 */
type SkillOriginMeta = Pick<WorkspaceSkillMetaEntry, "source" | "isDefault">;

export function isTeamAuthored(meta: SkillOriginMeta | undefined): boolean {
  if (!meta || meta.isDefault) return false;
  return meta.source === "chat" || meta.source === "upload";
}

export function skillBandOf(meta: SkillOriginMeta | undefined): SkillBandKind {
  if (!meta) return "unknown";
  if (meta.isDefault || meta.source === "default") return "default";
  if (meta.source === "import") return "tool";
  if (isTeamAuthored(meta)) return "member";
  return "unknown";
}

/** Group skills into the bands above. Empty bands are never emitted. */
export function groupSkillsByOrigin<T>(
  skills: T[],
  metaFor: (skill: T) => WorkspaceSkillMetaEntry | undefined,
  labels: SkillBandLabels,
): SkillBand<T>[] {
  const labelFor: Record<SkillBandKind, string> = {
    member: labels.member,
    default: labels.builtIn,
    tool: labels.tool,
    unknown: labels.unknown,
  };
  const bands = new Map<SkillBandKind, SkillBand<T>>();
  for (const skill of skills) {
    const kind = skillBandOf(metaFor(skill));
    let band = bands.get(kind);
    if (!band) {
      band = { kind, label: labelFor[kind], skills: [] };
      bands.set(kind, band);
    }
    band.skills.push(skill);
  }
  return [...bands.values()].sort((a, b) => BAND_ORDER[a.kind] - BAND_ORDER[b.kind]);
}
