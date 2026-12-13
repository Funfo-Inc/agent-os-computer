import type { DateWindow, RuntimeFetch } from "./runtime-usage";

export const TOKEN_INPUT_METRIC = "mastra_model_total_input_tokens";
export const TOKEN_OUTPUT_METRIC = "mastra_model_total_output_tokens";

export type RuntimeAgentTokenUsage = {
  /** Runtime agent IDs are our slugs. Null means unattributed historical usage. */
  slug: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number | null;
  costUnit: string | null;
};

type MetricBreakdown = {
  groups?: {
    dimensions?: Record<string, string | null>;
    value?: number;
    estimatedCost?: number | null;
    costUnit?: string | null;
  }[];
};

async function loadBreakdown(runtimeFetch: RuntimeFetch, window: DateWindow, name: string) {
  const res = await runtimeFetch("/api/observability/metrics/breakdown", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: [name],
      // Agent construction sets the runtime ID to its slug. Grouping only by
      // ID keeps namesakes separate and preserves totals across renames.
      groupBy: ["rootEntityId"],
      aggregation: "sum",
      limit: 1000,
      filters: { timestamp: { start: window.start, end: window.end } },
    }),
  });
  const result = await res.json() as MetricBreakdown;
  // Never silently display partial totals at the API's maximum group cap.
  if ((result.groups?.length ?? 0) >= 1000) {
    throw new Error("Too many agents in this usage range. Choose a shorter range.");
  }
  return result;
}

export async function loadTokenUsageByAgent(
  runtimeFetch: RuntimeFetch,
  window: DateWindow,
): Promise<RuntimeAgentTokenUsage[]> {
  const [input, output] = await Promise.all([
    loadBreakdown(runtimeFetch, window, TOKEN_INPUT_METRIC),
    loadBreakdown(runtimeFetch, window, TOKEN_OUTPUT_METRIC),
  ]);
  const agents = new Map<string | null, RuntimeAgentTokenUsage>();
  for (const [breakdown, field] of [[input, "inputTokens"], [output, "outputTokens"]] as const) {
    for (const group of breakdown.groups ?? []) {
      const slug = stringOrNull(group.dimensions?.rootEntityId);
      const agent: RuntimeAgentTokenUsage = agents.get(slug) ?? {
        slug,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCost: null,
        costUnit: group.costUnit ?? null,
      };
      agent[field] += numberOrZero(group.value);
      if (typeof group.estimatedCost === "number") {
        agent.estimatedCost = (agent.estimatedCost ?? 0) + group.estimatedCost;
      }
      if (!agent.costUnit && group.costUnit) agent.costUnit = group.costUnit;
      agents.set(slug, agent);
    }
  }
  return [...agents.values()]
    .map((agent) => ({ ...agent, totalTokens: agent.inputTokens + agent.outputTokens }))
    .sort((a, b) => b.totalTokens - a.totalTokens || (a.slug ?? "").localeCompare(b.slug ?? ""));
}

export function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}
