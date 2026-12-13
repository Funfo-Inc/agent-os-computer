import { imageRefSemver } from "@/lib/specialists/auto-update-logic";
import type { FeedChannelRow } from "@/lib/supabase/types";

/**
 * Whether `@`-mentions in this group are meant for the turn engine
 * (docs/plans/robust-group-chat.md) rather than background runs + reconcile.
 * `agent_engine = 'legacy'` is the per-group kill switch.
 *
 * Client-safe: the group page uses it to pick its live path. The server adds
 * one more condition before a mention actually runs on the engine — the
 * tenant's agent computer must have the `agentos` adapter (runtime-gate.ts).
 */
export function usesTurnEngine(channel: Pick<FeedChannelRow, "agent_engine">): boolean {
  return channel.agent_engine === "turns";
}

/** The first agent computer image with the `agentos` adapter. */
export const AGENTOS_MIN_RUNTIME_VERSION = "0.167.0";

/** Whether an agent computer image ref (`…/mastra-runtime:<version>[-sha]`) has the adapter; unknown counts as no. */
export function runtimeRefSupportsTurns(ref: string | null): boolean {
  const version = imageRefSemver(ref);
  if (!version) return false;
  const have = version.split(".").map(Number);
  const need = AGENTOS_MIN_RUNTIME_VERSION.split(".").map(Number);
  for (let i = 0; i < need.length; i += 1) {
    const diff = (have[i] ?? 0) - (need[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

/**
 * Whether `@`-mentions in a project's discussions (its channel and the
 * discussions beside its tables, pages and apps) run on the turn engine.
 */
export function usesProjectTurnEngine(project: { agent_engine: string } | null | undefined): boolean {
  return project?.agent_engine === "turns";
}

/**
 * Whether `@`-mentions in a ticket's discussion run on the turn engine: on
 * unless the ticket, or the project it was filed in, was switched back to
 * legacy. Mirrors `private.ticket_turns_enabled`.
 */
export function usesTicketTurnEngine(
  ticket: { agent_engine: string },
  project: { agent_engine: string } | null | undefined,
): boolean {
  return ticket.agent_engine === "turns" && (!project || project.agent_engine === "turns");
}
