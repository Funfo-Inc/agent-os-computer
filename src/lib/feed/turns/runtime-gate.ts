import "server-only";

import type { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

import { runtimeRefSupportsTurns, usesTurnEngine } from "./engine";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Whether the tenant's agent computer runs an image with the `agentos`
 * adapter. Until it does, a turn-engine group answers mentions the old way:
 * the old engine's replies are plain message inserts, which the group's
 * event log records like any other, so the group stays live either way. An
 * agent computer whose image is unknown counts as not ready.
 */
export async function tenantRuntimeSupportsTurns(admin: SupabaseAdmin, tenantId: string): Promise<boolean> {
  const { data } = await admin
    .from("workspace_runtimes")
    .select("runtime_image_ref")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return runtimeRefSupportsTurns((data as { runtime_image_ref?: string | null } | null)?.runtime_image_ref ?? null);
}

/** Whether a mention in this group runs on the turn engine right now. */
export async function turnEngineActive(
  admin: SupabaseAdmin,
  channel: Pick<FeedChannelRow, "agent_engine" | "tenant_id">,
): Promise<boolean> {
  return usesTurnEngine(channel) && (await tenantRuntimeSupportsTurns(admin, channel.tenant_id));
}
