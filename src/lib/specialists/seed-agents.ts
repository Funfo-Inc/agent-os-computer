import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";
import { shortUserHash } from "@/lib/mastra/agent-slugs";
import type { DefaultMastraAgent } from "@/lib/mastra/default-agents";

import {
  buildSpecialistBaseline,
  getSpecialistTemplate,
  type SpecialistBaseline,
} from "./templates";
import type { SpecialistTemplate } from "./types";

// Server-free, so the provisioning insert's rows are unit-testable.

/**
 * The slug a specialist instance gets on a member's team. Per-user instances are
 * `<template>-<shortUserHash(userId)>` so every member has their own (private)
 * copy of a specialist; a null owner yields the template's own slug (the legacy
 * workspace-scoped instance). Shared by the provisioner, the seed below and the
 * add/remove routes so they always resolve the SAME slug for a given
 * (member, template).
 */
export function specialistUserSlug(
  template: SpecialistTemplate,
  ownerUserId: string | null,
): string {
  return ownerUserId
    ? `${template.slug}-${shortUserHash(ownerUserId)}`
    : template.slug;
}

/**
 * Specialists a member starts with, on top of their Agent Manager and Project
 * Manager. Browser Ben is one per member rather than one per computer because a
 * browser holds its owner's sign-ins.
 *
 * Deliberately not part of `memberAgents()`: those two are managers, whose
 * re-sync rewrites the definition and whose onboarding checks refuse a shared
 * agent. A seeded specialist is an ordinary installed instance that its owner
 * may customize, share or remove, and it keeps updating through the specialist
 * version flow.
 */
const SEEDED_SPECIALIST_SLUGS = ["browser"] as const;

export function seededSpecialistTemplates(): SpecialistTemplate[] {
  return SEEDED_SPECIALIST_SLUGS.map((slug) => {
    const template = getSpecialistTemplate(slug);
    if (!template) throw new Error(`seeded specialist has no template: ${slug}`);
    return template;
  });
}

/** A seeded specialist as a provisioning row, in the owner's language. */
export function seededSpecialistAgent(
  template: SpecialistTemplate,
  ownerUserId: string,
  locale: Locale = DEFAULT_LOCALE,
): DefaultMastraAgent {
  const copy = template.copy[locale] ?? template.copy[DEFAULT_LOCALE];
  return {
    slug: specialistUserSlug(template, ownerUserId),
    name: copy.name,
    description: copy.description,
    instructions: copy.instructions,
    model: template.model,
    tool_names: template.toolNames,
    skill_names: template.skillNames ?? [],
    ...(copy.profileHtml ? { profile_html: copy.profileHtml } : {}),
  };
}

/**
 * The provenance columns of a provisioning row: a seeded specialist is stamped
 * as an installed instance so version updates reach it, and every other row gets
 * the empty values. They are always explicit because a bulk insert sends a NULL
 * for a column only some rows have, and `template_baseline` is NOT NULL.
 *
 * `model` is the model actually written (the `codex/*` twin on a computer with a
 * ChatGPT subscription), so the row doesn't read as customized from birth.
 */
export function seedProvenanceColumns(
  template: SpecialistTemplate | undefined,
  locale: Locale,
  model: string,
): {
  template_id: string | null;
  template_version: string | null;
  template_baseline: SpecialistBaseline | Record<string, never>;
} {
  if (!template) {
    return { template_id: null, template_version: null, template_baseline: {} };
  }
  return {
    template_id: template.slug,
    template_version: template.version,
    template_baseline: { ...buildSpecialistBaseline(template, locale), model },
  };
}
