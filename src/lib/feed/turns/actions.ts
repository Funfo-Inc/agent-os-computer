import "server-only";

import { NextResponse } from "next/server";

import type { FeedAccess } from "@/lib/api/feed";
import type { ProjectAccess } from "@/lib/api/projects";
import { channelMemberAgentSlugs, personMayAskGroupAgents } from "@/lib/feed/access";
import { loadProjectDirectory, runnableMentionAgents } from "@/lib/projects/directory";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";
import type { TaskTenantRole } from "@/lib/tasks/access";
import {
  loadTicketAgentRunAccess,
  loadTicketDirectory,
  runnableTicketAgents,
} from "@/lib/tasks/ticket-directory";

import { canStopTurn, type TurnActionCode } from "./card-display";
import { agentosTurnCancelPath } from "./delivery";
import { scheduleTurnDispatch } from "./kick";
import { cancelTurn, retryTurn } from "./store";

/**
 * Stop and Retry on a live card, for every turn-engine surface (a group, a
 * project's discussions, a ticket). Each route resolves who is asking and
 * where; this module finds the turn there, applies the rules, does the agent
 * computer side of Stop, and words the answer the card's toast reads.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export type ActionTurn = {
  id: string;
  tenant_id: string;
  agent_id: string;
  agent_slug: string;
  status: string;
  requested_by: string | null;
};

/** Where a turn must live for the route asking about it. */
export type TurnPlace =
  | { surface: "group"; channelId: string }
  | { surface: "project"; projectId: string }
  | { surface: "ticket"; ticketId: string };

/** The turn, if it belongs to this place in this tenant. */
export async function loadTurnAt(
  admin: SupabaseAdmin,
  tenantId: string,
  place: TurnPlace,
  turnId: string,
): Promise<ActionTurn | null> {
  const base = admin
    .from("agent_turns")
    .select("id, tenant_id, agent_id, agent_slug, status, requested_by")
    .eq("tenant_id", tenantId)
    .eq("id", turnId)
    .eq("surface", place.surface);
  const query =
    place.surface === "group"
      ? base.eq("channel_id", place.channelId)
      : place.surface === "project"
        ? base.eq("project_id", place.projectId)
        : base.eq("ticket_id", place.ticketId);
  const { data } = await query.maybeSingle();
  return (data as ActionTurn | null) ?? null;
}

export function turnNotFound(): NextResponse {
  return NextResponse.json({ error: "reply not found" }, { status: 404, headers: NO_STORE });
}

function refused(status: number, code: TurnActionCode, error: string): NextResponse {
  return NextResponse.json({ error, code }, { status, headers: NO_STORE });
}

/**
 * Retry asks the agent again, so it takes what a new mention would there:
 * each surface's own mention gate.
 */
export async function canRetryGroupTurn(
  admin: SupabaseAdmin,
  access: FeedAccess,
  channel: FeedChannelRow,
  turn: ActionTurn,
): Promise<boolean> {
  // The agent was added to the group, and the caller is one of its people.
  const inGroup = await channelMemberAgentSlugs(admin, channel).catch(() => new Set<string>());
  if (!inGroup.has(turn.agent_slug)) return false;
  return personMayAskGroupAgents(admin, channel, access.userId).catch(() => false);
}

export async function canRetryProjectTurn(
  admin: SupabaseAdmin,
  access: ProjectAccess,
  projectId: string,
  turn: ActionTurn,
): Promise<boolean> {
  // The agent is in the project's directory, and the caller may run it.
  const directory = await loadProjectDirectory(admin, access.tenantId, projectId).catch(() => null);
  const agent = directory?.agents.find((candidate) => candidate.slug === turn.agent_slug);
  if (!agent) return false;
  return (await runnableMentionAgents([agent], access.tenantId, access.userId)).length > 0;
}

export async function canRetryTicketTurn(
  admin: SupabaseAdmin,
  caller: { tenantId: string; userId: string; role: TaskTenantRole },
  ticketId: string,
  turn: ActionTurn,
): Promise<boolean> {
  // The agent is in the ticket's directory, and the caller may run it.
  const directory = await loadTicketDirectory(admin, caller.tenantId, ticketId).catch(() => null);
  const agent = directory?.agents.find((candidate) => candidate.slug === turn.agent_slug);
  if (!agent) return false;
  const access = await loadTicketAgentRunAccess(admin, caller.tenantId, caller.userId).catch(() => null);
  if (!access) return false;
  return runnableTicketAgents([agent], caller.userId, caller.role, access.grants, access.runFields).length > 0;
}

/**
 * Stop: end the turn (its card stops where it is, and whoever was waiting
 * behind it starts), then ask the agent computer to stop the run. The turn's
 * requester or an owner/admin may; stopping an ended turn is a no-op.
 */
export async function stopTurnResponse(
  admin: SupabaseAdmin,
  input: { tenantId: string; userId: string; isAdmin: boolean; turn: ActionTurn },
): Promise<NextResponse> {
  const { turn } = input;
  if (!canStopTurn({ requestedBy: turn.requested_by, userId: input.userId, isAdmin: input.isAdmin })) {
    return refused(403, "forbidden", "only whoever asked for this reply, or an agent computer owner or admin, can stop it");
  }
  let finish;
  try {
    finish = await cancelTurn(admin, turn.id);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500, headers: NO_STORE },
    );
  }
  // Only a delivered turn has a run on the agent computer to stop.
  if (finish.changed && (turn.status === "delivered" || turn.status === "working")) {
    await cancelTurnOnAgentComputer(input.tenantId, turn.id);
  }
  if (finish.promoted.length > 0 || finish.carried) scheduleTurnDispatch(input.tenantId);
  return NextResponse.json({ status: finish.status, changed: finish.changed }, { headers: NO_STORE });
}

/**
 * Retry: the same messages, answered again by a new turn the caller asked
 * for. Refused while the agent already has a live turn in that conversation
 * — that turn reads the messages anyway.
 */
export async function retryTurnResponse(
  admin: SupabaseAdmin,
  input: { tenantId: string; userId: string; turn: ActionTurn; allowed: boolean },
): Promise<NextResponse> {
  if (!input.allowed) {
    return refused(403, "forbidden", "you can't ask this agent here: it isn't here any more, or you can't run it");
  }
  try {
    const retried = await retryTurn(admin, input.turn.id, input.userId);
    scheduleTurnDispatch(input.tenantId);
    return NextResponse.json({ turn: { id: retried.id, status: retried.status } }, { status: 201, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/agent is busy/.test(message)) return refused(409, "busy", "This agent is already answering here.");
    if (/turn is not retryable/.test(message)) return refused(409, "not_retryable", "This reply can't be retried.");
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}

/** A Retry where nothing can be asked any more (an archived group). */
export function archivedResponse(): NextResponse {
  return refused(409, "archived", "This conversation is archived.");
}

/**
 * Tell the agent computer to stop the turn's run. Best-effort: the turn is
 * already cancelled in Postgres, so the agent computer's writes are refused
 * from here on whether or not it hears this (a sleeping one runs nothing).
 */
export async function cancelTurnOnAgentComputer(tenantId: string, turnId: string): Promise<void> {
  try {
    const { response } = await tenantRuntimeFetch(tenantId, agentosTurnCancelPath(turnId), {
      method: "POST",
      body: "{}",
      signal: AbortSignal.timeout(10_000),
    });
    await response.text().catch(() => "");
  } catch (error) {
    console.error("[feed turns] runtime cancel failed", error instanceof Error ? error.message : error);
  }
}
