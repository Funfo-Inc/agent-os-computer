import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import { decryptJson, type EncryptedEnvelope } from "./crypto";
import { removeOwnGoogleApp, saveOwnGoogleApp, type GoogleAppKeys } from "./google-own-app";

async function activeGoogleConnections(tenantId: string) {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id, provider, oauth_data_enc")
    .eq("tenant_id", tenantId)
    .eq("status", "active")
    .in("provider", ["gws", "google-ads", "google-analytics"]);
  if (error) throw new Error(`Google connection lookup failed: ${error.message}`);
  return (data ?? []).flatMap((row) => {
    if (!row.oauth_data_enc) return [];
    const envelope = row.oauth_data_enc as EncryptedEnvelope;
    const grant = decryptJson<{ client_id?: string; oauth_app?: string }>(envelope);
    if (!grant.client_id || (row.provider === "gws" && grant.oauth_app !== "own")) return [];
    return [{ id: row.id, clientId: grant.client_id, revision: envelope.iv }];
  });
}

export async function googleAppConnectionCounts(tenantId: string) {
  const counts = new Map<string, number>();
  for (const { clientId } of await activeGoogleConnections(tenantId)) {
    counts.set(clientId, (counts.get(clientId) ?? 0) + 1);
  }
  return counts;
}

async function flagRemovedApp(tenantId: string, clientId: string) {
  const affected = (await activeGoogleConnections(tenantId)).filter((row) => row.clientId === clientId);
  let count = 0;
  for (const row of affected) {
    const { data, error } = await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .update({
        status: "error",
        error: "This connection used a Google Cloud project this agent computer no longer uses. Reconnect.",
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("status", "active")
      .eq("oauth_data_enc->>iv", row.revision)
      .select("id");
    if (error) throw new Error(`Google connection update failed: ${error.message}`);
    count += data?.length ?? 0;
  }
  return count;
}

export async function saveAgentComputerGoogleApp(input: GoogleAppKeys) {
  const saved = await saveOwnGoogleApp(input);
  if (!saved.ok) return saved;
  const reconnectRequired = saved.removedId ? await flagRemovedApp(input.tenantId, saved.removedId) : 0;
  return { ok: true as const, clientId: saved.clientId, reconnectRequired };
}

export async function stopUsingAgentComputerGoogleApp(tenantId: string, clientId?: string) {
  const result = await removeOwnGoogleApp(tenantId, clientId);
  if (!result.ok) return result;
  const reconnectRequired = result.removedId ? await flagRemovedApp(tenantId, result.removedId) : 0;
  return { ok: true as const, reconnectRequired };
}
