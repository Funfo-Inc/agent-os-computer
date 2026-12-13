import "server-only";

import { serverEnv } from "@/env";
import { parseGoogleAdsClient } from "@/lib/connections/google-ads-client-parse";
import { supabaseAdmin } from "@/lib/supabase/server";

import { decryptJson, encryptJson, type EncryptedEnvelope } from "./crypto";

/**
 * The Google Ads lane's OLD clients: the per-agent-computer row it kept before
 * Google Ads moved onto the agent computer's own Google app, and the platform
 * client (docs/integrations/google-ads.md, "Bring your own Google app").
 *
 * Since 2026-11-25 a NEW Google Ads connection signs in only through the agent
 * computer's own Google app (`google-own-app.ts`, the `gws-client` row), like
 * X's agents bring their own X app: Google gives each app's project its own
 * Google Ads access level and daily limit, and we have none to share
 * (`googleAdsClientForNewConnection` in google-ads-oauth.ts). The two clients
 * here only REFRESH connections they issued earlier, looked up by the
 * `client_id` each connection records (`googleAdsClientById`): refresh tokens
 * are bound to their client. On a Mac the old row is still the person's own
 * app (it was where the Mac kept it until 2026-11-25), and `ownGoogleApp`
 * reads it there.
 *
 * Storage: one `tenant_llm_oauth_creds` row per tenant with
 * provider='google-ads-client', agent_id NULL AND owner_user_id NULL (the
 * workspace-row shape; partial unique index in 20260910120000). The secret
 * sits in `oauth_data_enc`, the non-secret client id in `account_id` for
 * display, and who pasted it in `connected_by_user_id`. Find-then-write, not
 * upsert: PostgREST's ON CONFLICT cannot name a partial index.
 *
 * Verification: Google's token endpoint answers a refresh with a bogus
 * refresh token differently for a real client (`invalid_grant`) and for an
 * unknown id or wrong secret (`invalid_client`), so a paste is checked live
 * before it is stored — the same paste-then-verify shape as funfo POS. The
 * own Google app is checked the same way.
 */

const PROVIDER = "google-ads-client";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export type GoogleAdsOauthClient = { clientId: string; clientSecret: string };
export type GoogleAdsClientSource = "workspace" | "platform";

type StoredClient = { client_id?: string; client_secret?: string; verified_at?: string };

type ClientRow = {
  id: string;
  account_id: string | null;
  oauth_data_enc: EncryptedEnvelope | null;
  connected_by_user_id: string | null;
  updated_at: string | null;
};

function decrypt(envelope: EncryptedEnvelope | null): StoredClient {
  if (!envelope) return {};
  try {
    return decryptJson<StoredClient>(envelope);
  } catch {
    return {};
  }
}

async function findWorkspaceRow(tenantId: string): Promise<ClientRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id, account_id, oauth_data_enc, connected_by_user_id, updated_at")
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .is("agent_id", null)
    .is("owner_user_id", null)
    .maybeSingle<ClientRow>();
  if (error) throw new Error(`google-ads client lookup failed: ${error.message}`);
  return data ?? null;
}

// --- resolution --------------------------------------------------------------

/**
 * The platform-wide client, when the deployment has one: GOOGLE_ADS_*, else
 * Sam's Workspace client (the unverified project). Never the Business Profile
 * client: that one lives in the verified Google project, where an `adwords`
 * request it was never verified for must not appear
 * (docs/plans/app-verification.md, "Google: two apps").
 */
export function platformGoogleAdsClient(): GoogleAdsOauthClient | null {
  const env = serverEnv();
  const clientId = env.googleAdsOauthClientId ?? env.googleWorkspaceOauthClientId ?? null;
  const clientSecret =
    env.googleAdsOauthClientSecret ?? env.googleWorkspaceOauthClientSecret ?? null;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The workspace's own client, when it registered one. */
export async function workspaceGoogleAdsClient(
  tenantId: string,
): Promise<(GoogleAdsOauthClient & { verifiedAt: string | null; savedBy: string | null }) | null> {
  const row = await findWorkspaceRow(tenantId);
  if (!row) return null;
  const stored = decrypt(row.oauth_data_enc);
  return stored.client_id && stored.client_secret
    ? { clientId: stored.client_id, clientSecret: stored.client_secret,
        verifiedAt: stored.verified_at ?? row.updated_at, savedBy: row.connected_by_user_id }
    : null;
}

/**
 * The client an OLD connection that recorded no `client_id` was made with:
 * the old row first, else the platform's. Every connection since 2026-09-10
 * records its client, so this only serves rows older than that field. Never
 * used for a new connection (`googleAdsClientForNewConnection`).
 */
export async function resolveGoogleAdsClient(
  tenantId: string,
): Promise<(GoogleAdsOauthClient & { source: GoogleAdsClientSource }) | null> {
  const workspace = await workspaceGoogleAdsClient(tenantId);
  if (workspace) return { ...workspace, source: "workspace" };
  const platform = platformGoogleAdsClient();
  return platform ? { ...platform, source: "platform" } : null;
}

/**
 * The client that ISSUED an existing connection's tokens, by id — refresh
 * tokens are bound to their client, so a refresh must use the matching
 * secret. Null when neither the workspace nor the platform holds that id any
 * more (the workspace swapped or removed its client): the connection has to
 * be redone.
 */
export async function googleAdsClientById(
  tenantId: string,
  clientId: string,
): Promise<GoogleAdsOauthClient | null> {
  const workspace = await workspaceGoogleAdsClient(tenantId);
  if (workspace?.clientId === clientId) return workspace;
  const platform = platformGoogleAdsClient();
  return platform?.clientId === clientId ? platform : null;
}

// --- status ------------------------------------------------------------------

export type GoogleAdsClientStatus = {
  /** Which client new connections would use; null ⇒ nothing configured. */
  source: GoogleAdsClientSource | null;
  /** The workspace's registered client id (non-secret), when it has one. */
  workspaceClientId: string | null;
  /** True when the platform has a client this workspace could fall back to. */
  platformAvailable: boolean;
  verifiedAt: string | null;
  /** Who registered the workspace client (audit; email resolved by the route). */
  registeredByUserId: string | null;
  /** Agents in this workspace with a Google Ads connection — what a swap affects. */
  connectedAgents: number;
};

export async function getGoogleAdsClientStatus(tenantId: string): Promise<GoogleAdsClientStatus> {
  const row = await findWorkspaceRow(tenantId);
  const stored = row ? decrypt(row.oauth_data_enc) : {};
  const platform = platformGoogleAdsClient();
  const { count } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("provider", "google-ads")
    .not("agent_id", "is", null);
  const workspaceClientId = row?.account_id ?? stored.client_id ?? null;
  return {
    source: workspaceClientId ? "workspace" : platform ? "platform" : null,
    workspaceClientId,
    platformAvailable: platform !== null,
    verifiedAt: stored.verified_at ?? row?.updated_at ?? null,
    registeredByUserId: row?.connected_by_user_id ?? null,
    connectedAgents: count ?? 0,
  };
}

// --- verify + set --------------------------------------------------------------

export type GoogleClientProbeResult = { ok: true } | { ok: false; status: 422 | 503; error: string };

/**
 * Prove the id/secret pair is a real Google OAuth client without a user in
 * the loop: a refresh with a junk refresh token comes back `invalid_grant`
 * for a valid client and `invalid_client` for an unknown id or wrong secret.
 * The Workspace lane's own Google app is checked the same way
 * (`google-own-app.ts`).
 */
export async function verifyGoogleOauthClient(
  client: GoogleAdsOauthClient,
): Promise<GoogleClientProbeResult> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: "agent-os-client-probe",
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: `Could not reach Google to verify the client: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    error_description?: string;
  };
  if (body.error === "invalid_grant") return { ok: true };
  if (body.error === "invalid_client" || body.error === "unauthorized_client") {
    return {
      ok: false,
      status: 422,
      error:
        "Google does not recognise this client ID and secret pair. Check both values under APIs & Services → Credentials in the Cloud project (a regenerated secret invalidates the old one).",
    };
  }
  if (res.status >= 500) {
    return { ok: false, status: 503, error: `Google's token endpoint answered ${res.status}.` };
  }
  return {
    ok: false,
    status: 422,
    error: `Google rejected the client: ${body.error ?? `HTTP ${res.status}`}${body.error_description ? ` (${body.error_description})` : ""}.`,
  };
}

export type SetGoogleAdsClientResult =
  | { ok: true; clientId: string; reconnectRequired: number }
  | { ok: false; status: 400 | 422 | 503; error: string };

/**
 * Validate, verify against Google, and store the workspace client. Existing
 * per-agent Google Ads connections issued by a DIFFERENT client are flagged
 * for reconnect: their refresh tokens are bound to the old client and cannot
 * be refreshed under the new one.
 */
export async function setGoogleAdsWorkspaceClient(input: {
  tenantId: string;
  userId: string;
  clientId: string;
  clientSecret: string;
}): Promise<SetGoogleAdsClientResult> {
  const parsed = parseGoogleAdsClient({ clientId: input.clientId, clientSecret: input.clientSecret });
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const client = { clientId: parsed.clientId, clientSecret: parsed.clientSecret };
  const probe = await verifyGoogleOauthClient(client);
  if (!probe.ok) return { ok: false, status: probe.status, error: probe.error };

  const admin = supabaseAdmin();
  const now = new Date().toISOString();
  const payload = {
    connected_by_user_id: input.userId,
    oauth_data_enc: encryptJson({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      verified_at: now,
    } satisfies StoredClient),
    account_id: client.clientId,
    account_email: null,
    status: "active" as const,
    error: null,
    updated_at: now,
  };
  const existing = await findWorkspaceRow(input.tenantId);
  const { error } = existing
    ? await admin.from("tenant_llm_oauth_creds").update(payload).eq("id", existing.id)
    : await admin.from("tenant_llm_oauth_creds").insert({
        tenant_id: input.tenantId,
        agent_id: null,
        owner_user_id: null,
        provider: PROVIDER,
        ...payload,
      });
  if (error) throw new Error(`google-ads client save failed: ${error.message}`);

  const reconnectRequired = await flagConnectionsNotIssuedBy(input.tenantId, client.clientId);
  return { ok: true, clientId: client.clientId, reconnectRequired };
}

export async function removeGoogleAdsWorkspaceClient(tenantId: string): Promise<void> {
  const existing = await findWorkspaceRow(tenantId);
  if (!existing) return;
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("id", existing.id);
  if (error) throw new Error(`google-ads client remove failed: ${error.message}`);
  // Connections minted under the removed client cannot be refreshed any more;
  // if the platform has a client of its own, those issued by it keep working.
  await flagConnectionsNotIssuedBy(tenantId, platformGoogleAdsClient()?.clientId ?? null);
}

/**
 * Mark every per-agent Google Ads connection in the tenant whose tokens were
 * NOT issued by `keepClientId` as needing reconnect. Returns how many were
 * flagged. The envelope's `client_id` is stamped at exchange time
 * (google-ads-oauth.ts); rows without one predate the field and are flagged
 * too — refreshing them under an unknown client would only fail later.
 */
async function flagConnectionsNotIssuedBy(
  tenantId: string,
  keepClientId: string | null,
): Promise<number> {
  const admin = supabaseAdmin();
  const { data: rows, error } = await admin
    .from("tenant_llm_oauth_creds")
    .select("id, oauth_data_enc, status")
    .eq("tenant_id", tenantId)
    .eq("provider", "google-ads")
    .not("agent_id", "is", null);
  if (error) throw new Error(`google-ads connection scan failed: ${error.message}`);
  const stale = (rows ?? []).filter((row) => {
    if (row.status !== "active") return false;
    const stored = decrypt(row.oauth_data_enc as EncryptedEnvelope | null) as {
      client_id?: string;
    };
    return !keepClientId || stored.client_id !== keepClientId;
  });
  if (stale.length === 0) return 0;
  const { error: flagError } = await admin
    .from("tenant_llm_oauth_creds")
    .update({
      status: "error",
      error:
        "The agent computer's Google Cloud client changed; this connection was issued under the previous one. Reconnect.",
      updated_at: new Date().toISOString(),
    })
    .in(
      "id",
      stale.map((row) => row.id),
    );
  if (flagError) throw new Error(`google-ads reconnect flag failed: ${flagError.message}`);
  return stale.length;
}
