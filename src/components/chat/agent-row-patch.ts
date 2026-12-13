import type { RuntimeAgentRow, RuntimeAgentsResponse } from "@/components/shell/types";

/**
 * Merge a partial agent row into a cached `/api/agents` snapshot, keyed by slug.
 *
 * Mutations that have already returned 200 are settled truth, but the snapshot
 * they need to change is only refreshed by a full `/api/agents` read — and that
 * read probes the runtime (10s budget; ~6s right after a boot). Between the
 * response and the refetch the UI would keep rendering the OLD row — a model
 * switch going on reporting the previous model for seconds after the toast
 * said it changed.
 *
 * Patching the one field the server just changed closes that window without
 * pretending to know the rest of the row: everything else keeps its cached
 * value until the refetch replaces the row wholesale.
 *
 * An unknown slug is a no-op rather than an insert — a patch describes a change
 * to a row we are already showing, and inventing a half-populated row from one
 * would render an agent with no name.
 */
export function applyAgentRowPatch(
  current: RuntimeAgentsResponse | undefined,
  slug: string,
  patch: Partial<RuntimeAgentRow>,
): RuntimeAgentsResponse | undefined {
  if (!current) return current;
  const index = current.agents.findIndex((row) => row.slug === slug);
  if (index < 0) return current;
  const agents = current.agents.slice();
  agents[index] = { ...agents[index], ...patch };
  return { ...current, agents };
}
