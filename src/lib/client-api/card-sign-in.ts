import "server-only";

import type { supabaseAdmin } from "@/lib/supabase/server";

import { CARD_LINK_TTL_MS } from "./card-rules";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * For the sign-in's own callback (src/lib/oauth/callback-gate.ts): was this
 * connection started from a connect card? Then the name of whoever pressed it,
 * and of the app they pressed it in.
 *
 * A card starts its connection in the agent computer owner's name, because a
 * connection has to be recorded as somebody's and the person at the card is
 * nobody's member. So the owner's own session says nothing about who started
 * it: the callback must ask every browser to confirm, the owner's included,
 * or a link passed to the owner would connect the owner's account unasked.
 */
export async function cardSignInUnderWay(
  admin: SupabaseAdmin,
  input: { tenantId: string; agentId: string; provider: string },
): Promise<{ openedByName: string | null; appName: string | null } | null> {
  const { data, error } = await admin
    .from("client_card_links")
    .select("client_id, opened_by_name")
    .eq("tenant_id", input.tenantId)
    .eq("agent_id", input.agentId)
    .eq("target", input.provider)
    .not("started_at", "is", null)
    .is("settled_at", null)
    .gt("started_at", new Date(Date.now() - CARD_LINK_TTL_MS).toISOString())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const { data: client } = await admin.from("api_clients").select("name").eq("id", data.client_id).maybeSingle();
  return { openedByName: data.opened_by_name, appName: client?.name ?? null };
}
