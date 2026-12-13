import "server-only";

import { randomBytes } from "node:crypto";
import type { GwsIssuer } from "@/lib/connections/gws-scope";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TablesUpdate } from "@/lib/supabase/types";
import type { EncryptedEnvelope } from "./crypto";

export type GooglePending = { oauth_state: string; client_id?: string; oauth_app?: GwsIssuer };
export type GoogleSignInRow = {
  id: string;
  status: string | null;
  oauth_data_enc: EncryptedEnvelope | null;
  google_oauth_pending: GooglePending | null;
};

export function googleSignInNonce() {
  return `${Date.now()}~${randomBytes(16).toString("base64url")}`;
}

// The nonce is inside the provider's signed state. For older states the callback
// gate uses the original pending row's timestamp.
export function googleSignInTime(nonce: string): { startedAt?: number } {
  const match = /^(\d{13})~/.exec(nonce);
  return match ? { startedAt: Number(match[1]) } : {};
}

export async function startGoogleSignIn(input: {
  tenantId: string;
  provider: string;
  agentId?: string | null;
  ownerUserId: string;
  pending: GooglePending;
}) {
  // Only these columns participate in the upsert. On conflict the live tokens,
  // account, status, and audit stamp stay intact until consent succeeds.
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .upsert(
      {
        tenant_id: input.tenantId,
        provider: input.provider,
        agent_id: input.agentId ?? null,
        owner_user_id: input.agentId ? null : input.ownerUserId,
        google_oauth_pending: input.pending,
      },
      { onConflict: input.agentId ? "tenant_id,provider,agent_id" : "tenant_id,provider,owner_user_id" },
    );
  if (error) throw new Error(`Google sign-in could not start: ${error.message}`);
}

export async function finishGoogleSignIn(
  row: GoogleSignInRow,
  nonce: string,
  patch: TablesUpdate<"tenant_llm_oauth_creds">,
) {
  const query = supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .update({ ...patch, google_oauth_pending: null, updated_at: new Date().toISOString() })
    .eq("id", row.id);
  const current = row.google_oauth_pending
    ? query.eq("google_oauth_pending->>oauth_state", nonce)
    : query
        .is("google_oauth_pending", null)
        .eq("status", "pending")
        .eq("oauth_data_enc->>iv", row.oauth_data_enc?.iv ?? "");
  const { data, error } = await current.select("id");
  if (error) return error.message;
  return data?.length ? null : "This sign-in has been superseded. Connect again.";
}

export async function failGoogleSignIn(row: GoogleSignInRow, nonce: string, message: string) {
  // A declined replacement does not change the working account.
  await finishGoogleSignIn(
    row,
    nonce,
    row.status === "active" ? {} : { status: "error", error: message.slice(0, 400) },
  );
}
