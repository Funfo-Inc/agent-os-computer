import type { RuntimeAgentRow } from "@/components/shell/types";
import {
  getSpecialistTemplate,
  HUB_SPECIALIST_TEMPLATES,
  isSpecialistUpdateAvailable,
} from "@/lib/specialists/templates";
import type { SpecialistTemplate } from "@/lib/specialists/types";

/**
 * Every slug an instance of this template may carry: its current one, plus any
 * it shipped under before a rename. Agent slugs are never rewritten, so after a
 * rename the member's instance is still `<old-slug>-<hash>` — matching only the
 * current slug would read as "not added" and offer to mint a second agent.
 */
function instanceSlugs(templateSlug: string): string[] {
  const tpl = getSpecialistTemplate(templateSlug);
  return tpl ? [tpl.slug, ...(tpl.legacySlugs ?? [])] : [templateSlug];
}

/**
 * Find the CURRENT member's instance of a specialist among their fleet agents.
 * Specialists are added per-member as `<template>-<shortUserHash>` (the legacy
 * workspace-scoped instance is the bare slug), and a member only owns their own,
 * so we match an owned agent whose slug is the template slug or a `<slug>-…`
 * instance of it. Returns the agent's runtime slug (its `id`) or null.
 */
export function findMyInstanceId(
  fleetAgents: { id: string; isOwner?: boolean }[],
  templateSlug: string,
): string | null {
  const candidates = instanceSlugs(templateSlug);
  const hit = fleetAgents.find(
    (a) =>
      a.isOwner !== false &&
      candidates.some((s) => a.id === s || a.id.startsWith(`${s}-`)),
  );
  return hit?.id ?? null;
}

/**
 * The current member's installed instance row (raw, so it carries
 * `template_version`) for a template, or null. Same matching as
 * `findMyInstanceId` but over the raw agent rows.
 */
export function findMyInstance(
  agents: RuntimeAgentRow[],
  templateSlug: string,
): RuntimeAgentRow | null {
  const candidates = instanceSlugs(templateSlug);
  return (
    agents.find(
      (a) =>
        a.is_owner !== false &&
        candidates.some((s) => a.slug === s || a.slug.startsWith(`${s}-`)),
    ) ?? null
  );
}

/**
 * The specialists the current member has added whose stamped
 * `template_version` trails the catalog's (semver-aware) — what the Talent
 * pool's "Update all" button offers and the Talent rail dot counts, so the
 * two always agree.
 */
export function updatableSpecialists(
  fleetAgents: { id: string; isOwner?: boolean }[],
  agents: RuntimeAgentRow[],
): SpecialistTemplate[] {
  return HUB_SPECIALIST_TEMPLATES.filter(
    (tpl) =>
      findMyInstanceId(fleetAgents, tpl.slug) !== null &&
      isSpecialistUpdateAvailable(findMyInstance(agents, tpl.slug)?.template_version, tpl.version),
  );
}

/**
 * The specialists whose install this member started and the agent computer is
 * still running: its install claim for the specialist's tool is open, and
 * names this member. For one already on the member's team that install is an
 * update; for one that isn't yet, it is the hire ("Run in background" closed
 * its dialog). The page forgets both on a reload; this is what still knows.
 * Someone else's install of the same tool adds or updates their copy, not
 * this member's, and isn't counted.
 */
export function specialistsInstallingOnServer(
  cliTools: readonly { key: string; installing: { startedBy: string | null } | null }[] | null,
  userId: string | null,
): Set<string> {
  const slugs = new Set<string>();
  if (!cliTools || !userId) return slugs;
  for (const tpl of HUB_SPECIALIST_TEMPLATES) {
    if (tpl.provision.kind !== "cli") continue;
    const toolKey = tpl.provision.toolKey;
    const installing = cliTools.find((tool) => tool.key === toolKey)?.installing;
    if (installing && installing.startedBy === userId) slugs.add(tpl.slug);
  }
  return slugs;
}
