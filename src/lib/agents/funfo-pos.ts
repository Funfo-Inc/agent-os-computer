import { connectionLanesForTools } from "@/lib/connections/lanes";

/**
 * funfo POS per-agent connection — tool-derived requirement helper. The
 * matching rule itself lives in the connection-lane registry
 * (`src/lib/connections/lanes.ts`, lane `funfo-pos`); this wrapper survives
 * for callers that ask about the one lane.
 */
export function agentUsesFunfoPos(
  toolNames: readonly string[] | null | undefined,
): boolean {
  return connectionLanesForTools(toolNames).some((lane) => lane.id === "funfo-pos");
}
