import "server-only";

import type { NextResponse } from "next/server";

import { authorizeRuntimeFeedAgent, runtimeFeedError, type RuntimeFeedActor } from "@/lib/api/runtime-feed";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Calls from the `agentos` adapter about one turn. The body names the tenant
 * and the calling agent like every other runtime feed route (the gateway
 * secret proves the tenant); the turn must belong to that tenant AND that
 * agent, so one agent can never write into another agent's turn.
 */

export type RuntimeTurn = {
  id: string;
  tenant_id: string;
  surface: string;
  agent_id: string;
  agent_slug: string;
  channel_id: string | null;
  project_id: string | null;
  anchor_kind: string | null;
  anchor_ref: string | null;
  ticket_id: string | null;
  mention_depth: number;
  requested_by: string | null;
  status: string;
  locale: string | null;
  reply_message_id: string | null;
  /** The message that asked — what the reply answers, quoted in its notification. */
  trigger_message_id: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The turn columns runtime routes and reply effects read. */
export const RUNTIME_TURN_COLUMNS =
  "id, tenant_id, surface, agent_id, agent_slug, channel_id, project_id, anchor_kind, anchor_ref, ticket_id, mention_depth, requested_by, status, locale, reply_message_id, trigger_message_id";

export async function loadRuntimeTurn(
  admin: ReturnType<typeof supabaseAdmin>,
  turnId: string,
): Promise<RuntimeTurn | null> {
  const { data } = await admin.from("agent_turns").select(RUNTIME_TURN_COLUMNS).eq("id", turnId).maybeSingle();
  return (data as RuntimeTurn | null) ?? null;
}

export async function authorizeRuntimeTurn(
  request: Request,
  payload: Record<string, unknown> | null,
  turnId: string,
): Promise<{ ok: true; actor: RuntimeFeedActor; turn: RuntimeTurn } | { ok: false; response: NextResponse }> {
  const authorized = await authorizeRuntimeFeedAgent(request, payload);
  if (!authorized.ok) return authorized;
  if (!UUID.test(turnId)) return { ok: false, response: runtimeFeedError("turn not found", 404) };
  const { data, error } = await supabaseAdmin()
    .from("agent_turns")
    .select(RUNTIME_TURN_COLUMNS)
    .eq("id", turnId)
    .eq("tenant_id", authorized.actor.tenantId)
    .maybeSingle();
  if (error) return { ok: false, response: runtimeFeedError(error.message, 500) };
  if (!data || data.agent_id !== authorized.actor.agent.id) {
    return { ok: false, response: runtimeFeedError("turn not found", 404) };
  }
  return { ok: true, actor: authorized.actor, turn: data };
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export async function readRuntimePayload(request: Request): Promise<Record<string, unknown> | null> {
  const payload = (await request.json().catch(() => null)) as unknown;
  return payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null;
}
