/**
 * The filter for "the agent this path segment names": its slug, or its id when
 * the segment is a UUID.
 *
 * The segment comes from the address and went into a PostgREST `.or()` string
 * as it was. `.or()` takes a small language (commas, `and(...)`, operators),
 * so a segment like `x,and(slug.eq.<agent>,instructions.like.*word*)` turned
 * a lookup into a yes/no question about any column of any agent in the
 * caller's agent computer, a private agent's instructions included. A segment
 * that is not shaped like a slug or an id now gets a filter that matches
 * nothing.
 */
const AGENT_REF_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MATCHES_NOTHING = "id.eq.00000000-0000-0000-0000-000000000000";

export function agentRefFilter(value: string): string {
  if (!AGENT_REF_RE.test(value)) return MATCHES_NOTHING;
  return UUID_RE.test(value) ? `slug.eq.${value},id.eq.${value}` : `slug.eq.${value}`;
}
