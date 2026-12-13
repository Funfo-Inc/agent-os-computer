import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";

// The display name of an agent that belongs to ONE member: "<owner>'s <name>".
//
// Used by blueprint cloning (`src/lib/api/agent-clone.ts`): a member's clone
// sits in lists beside other members' clones of the same blueprint, and the
// source name alone cannot tell them apart. Whose copy it is, is the fact that
// separates them.
//
// Specialists stopped using this on 2026-09-03: a specialist's persona IS its
// name ("Zapier Zoe" / "Zapier ゆず" — docs/specialists.md → "Naming"), every
// member's copy carries it verbatim, and `computeSpecialistDiff` expects the
// bare template name. Resolving WHO the owner is needs the server — that is
// `ownerIdentity` in src/lib/api/user-display-name.ts.

/**
 * Per-locale possessive. Japanese and Chinese take the particle rather than an
 * apostrophe-s, and both keep the spaces: an owner name in Latin script butted
 * straight against a CJK particle reads as one run-on word.
 */
export const OWNED_AGENT_NAME: Record<Locale, (owner: string, name: string) => string> = {
  en: (owner, name) => `${owner}'s ${name}`,
  ja: (owner, name) => `${owner} の ${name}`,
  "zh-CN": (owner, name) => `${owner} 的 ${name}`,
};

/**
 * `name` prefixed with its owner, in the owner's locale. Falls back to the bare
 * name when there is nothing to prefix with — a member with no resolvable
 * display name, or a workspace-scoped agent that belongs to nobody in
 * particular — because "'s Screenshot Bob" is worse than no owner at all.
 *
 * Always call this with the TEMPLATE's name, never with an agent's current one:
 * it prefixes unconditionally, so feeding it its own output on a re-sync would
 * stack the owner up ("Wei's Wei's …").
 */
export function ownedAgentName(
  locale: Locale,
  ownerName: string | null | undefined,
  name: string,
): string {
  const owner = (ownerName ?? "").trim();
  if (!owner) return name;
  return (OWNED_AGENT_NAME[locale] ?? OWNED_AGENT_NAME[DEFAULT_LOCALE])(owner, name);
}
