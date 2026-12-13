// Type-only import — elided at compile time, so the server-only provision
// module never actually loads here (this file must stay node-test runnable).
import type { SpecialistApplyInput } from "./provision";
import type { SpecialistBaseline, SpecialistDiff } from "./templates";

/**
 * Pure halves of the specialist auto-update sweep (src/lib/specialists/
 * auto-update.ts): eligibility and the image-version gate. Server-free so
 * the node test runner can exercise them directly.
 */

/**
 * The `x.y.z` prefix of an image ref's tag (`ghcr.io/o/r:0.6.11-15d2204` →
 * `0.6.11`), or null when the ref has no parseable version.
 */
export function imageRefSemver(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const tag = ref.slice(ref.lastIndexOf(":") + 1);
  const match = /^(\d+\.\d+\.\d+)/.exec(tag);
  return match ? match[1] : null;
}

/** Baseline completeness: legacy `{}` rows can't prove non-customization. */
export function baselineComplete(baseline: unknown): baseline is SpecialistBaseline {
  return (
    typeof baseline === "object" &&
    baseline !== null &&
    typeof (baseline as SpecialistBaseline).instructions === "string" &&
    Array.isArray((baseline as SpecialistBaseline).toolNames)
  );
}

/**
 * The baseline after a ChatGPT connect moved an agent from `from` to its `to`
 * twin, or null when it needs no change. A baseline still holding `from` would
 * read that move as the user customizing the model, and a later template model
 * bump would then never auto-apply. Someone who picked another model on purpose
 * keeps their baseline, so it still reads as customized.
 */
export function baselineAfterModelMigration(
  baseline: unknown,
  from: string,
  to: string,
): SpecialistBaseline | null {
  if (!baselineComplete(baseline) || baseline.model !== from) return null;
  return { ...baseline, model: to };
}

/**
 * A CLI template's tools and skills are attached by its install stream, so a
 * bump that ADDS any is reinstall work — never auto-applied. A copy-only bump
 * (name, description, prompt, model) is the same PATCH for every template.
 */
export function cliNeedsReinstall(
  diff: Pick<SpecialistDiff, "provision" | "toolsAdded" | "skillsAdded">,
): boolean {
  return (
    diff.provision !== "instant" &&
    (diff.toolsAdded.length > 0 || diff.skillsAdded.length > 0)
  );
}

/**
 * The apply input for a safe auto-update, or null when the instance must stay
 * on the manual flow: a CLI template only for a copy-only bump
 * (`cliNeedsReinstall`), and any template only when NO changed user-owned
 * field is user-customized — a partial apply would stamp the version forward
 * and silently clear the "update available" badge while skipping exactly the
 * change the user needs to reconcile.
 *
 * Removals are never auto-applied for a CLI template: its static lists omit
 * the ids the install resolved live (Lark's `lark-*` skills), so a "retired"
 * candidate there is an artifact of the comparison, not a retirement.
 */
export function autoApplyPlan(diff: SpecialistDiff): SpecialistApplyInput | null {
  if (!diff.updateAvailable) return null;
  if (cliNeedsReinstall(diff)) return null;
  const cli = diff.provision !== "instant";
  const changedUserFields: [boolean, string][] = [
    [diff.promptChanged, "instructions"],
    [diff.nameChanged, "name"],
    [diff.descriptionChanged, "description"],
    [diff.modelChanged, "model"],
  ];
  for (const [changed, field] of changedUserFields) {
    if (changed && diff.userCustomized.includes(field)) return null;
  }
  return {
    addTools: diff.toolsAdded,
    removeTools: cli ? [] : diff.toolsRemoved,
    addSkills: diff.skillsAdded,
    removeSkills: cli ? [] : diff.skillsRemoved,
    adoptInstructions: diff.promptChanged,
    adoptName: diff.nameChanged,
    adoptDescription: diff.descriptionChanged,
    adoptModel: diff.modelChanged,
  };
}
