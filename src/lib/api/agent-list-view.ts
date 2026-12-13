/**
 * What the default agent list leaves out, and how a slim mirror pass splits
 * its work. Pure (no `server-only`) so the route's rules are unit-testable.
 *
 * The prompt text is the bulk of an agent row: on a 74-agent workspace the
 * full list was 2.7 MB, re-downloaded on every window focus, while only an
 * agent's own page reads it. The default list now carries everything else and
 * the page fetches one agent's full row (`GET /api/agents/[agentId]`).
 */

/** Runtime-side prompt text, left out of `GET /admin/editor/agents?view=summary`. */
export const PROMPT_TEXT_FIELDS = ["instructions", "systemPrompt", "communicationRules"] as const;

/** Everything a slim API row leaves out: the prompt text plus the profile card. */
export const HEAVY_AGENT_FIELDS = [...PROMPT_TEXT_FIELDS, "profile_html"] as const;

type HeavyField = (typeof HEAVY_AGENT_FIELDS)[number];

/**
 * Drop the heavy fields from a row. An older agent computer ignores
 * `?view=summary` and answers with full rows, so the control plane strips them
 * itself rather than trusting the runtime to have done it.
 */
export function stripHeavyAgentFields<T extends object>(
  row: T,
  fields: readonly HeavyField[] = HEAVY_AGENT_FIELDS,
): Omit<T, HeavyField> {
  const slim = { ...row } as Record<string, unknown>;
  for (const field of fields) delete slim[field];
  return slim as Omit<T, HeavyField>;
}

/**
 * Split the agents a slim list found drifted into the ones it can write from
 * slim rows and the ones it cannot. `agents.instructions` is NOT NULL, so a
 * row that does not exist yet must be inserted from a full read — a slim
 * upsert would be refused — while an existing row takes a slim update (the
 * columns left out stay as they are).
 */
export function partitionStaleForSlimMirror<T extends { slug: string }>(
  stale: T[],
  indexedSlugs: ReadonlySet<string>,
): { update: T[]; insert: T[] } {
  const update: T[] = [];
  const insert: T[] = [];
  for (const agent of stale) (indexedSlugs.has(agent.slug) ? update : insert).push(agent);
  return { update, insert };
}
