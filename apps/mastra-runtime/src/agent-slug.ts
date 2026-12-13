/**
 * What a NEW agent's slug may not be, beyond the slug shape itself.
 *
 * An agent's own keys and website sign-ins are stored under a name built from
 * its slug with every run of non-alphanumerics folded to one underscore
 * (`normalizeSecretKeySegment`, and the same rule in the control plane). So
 * `browser-1a2b` and `browser--1a2b` are two agents with ONE set of keys:
 * whoever makes the second one sees, replaces and uses the first one's
 * sign-ins. With single hyphens only, two different slugs never fold to the
 * same name, so a new slug with two hyphens in a row is refused. An existing
 * agent keeps working either way (none had one when this was added).
 */
export function newAgentSlugProblem(slug: string): string | null {
  if (slug.includes("--")) {
    return "an agent's slug can't have two hyphens in a row. Use single hyphens, e.g. `sales-report`.";
  }
  return null;
}
