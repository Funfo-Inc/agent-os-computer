import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";

import { decryptJson, encryptJson, type EncryptedEnvelope } from "../serverless/crypto";
import {
  exchangeFunfoPosToken,
  fetchFunfoPosMatrix,
  funfoPosConfigured,
  type FunfoPosMatrix,
} from "./client";

/**
 * funfo POS per-agent connection (control-plane half) — the credential that
 * powers the `funfo_pos_daily_sales` runtime tool.
 *
 * Credential scoping (docs/plans/per-agent-auth.md): connections belong to the
 * AGENT — rows keyed (tenant_id, provider='funfo-pos', agent_id). Unlike the
 * OAuth providers this is a credential-PASTE flow (the org's clientId/secret
 * from the POS manager, entered on the agent's Connections tab), verified
 * synchronously against the POS API before the row goes active — so there is
 * no pending state, no callback route, and no legacy member fallback.
 *
 * The credential is org-scoped upstream (one clientId/secret per chain; the
 * access token it mints can read EVERY store), so neither it nor a minted
 * token ever reaches the tenant runtime: the runtime tool proxies through
 * /api/runtime/funfo-pos/matrix, and per-user store scoping is enforced
 * there. Row layout mirrors freee: secrets in `oauth_data_enc` (AES-GCM via
 * encryptJson), the verified orgId in `account_id` (the freee companyId
 * precedent) — a later response naming a different orgId means the
 * credentials were swapped for another chain's, and the row is flagged
 * rather than silently serving the wrong organization's sales.
 */

const PROVIDER = "funfo-pos";

type CredsRow = Database["public"]["Tables"]["tenant_llm_oauth_creds"]["Row"];

export type FunfoPosStoreRosterEntry = { storeEmail: string; storeName: string };

type StoredFunfoPosCreds = {
  client_id?: string;
  client_secret?: string;
  /** Snapshot from the verification probe — display + no-match hints only; live calls decide. */
  store_roster?: FunfoPosStoreRosterEntry[];
  verified_at?: string;
};

function decryptCreds(envelope: EncryptedEnvelope | null): StoredFunfoPosCreds {
  if (!envelope) return {};
  try {
    return decryptJson<StoredFunfoPosCreds>(envelope);
  } catch {
    return {};
  }
}

async function findAgentRow<Fields>(
  tenantId: string,
  agentId: string,
  select: string,
): Promise<Fields | null> {
  const { data, error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .select(select)
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId)
    .maybeSingle<Fields>();
  if (error) throw new Error(`funfo POS connection lookup failed: ${error.message}`);
  return data ?? null;
}

// --- connect (paste + synchronous verify) -----------------------------------

export type FunfoPosConnectResult =
  | { ok: true; orgId: string; storeCount: number }
  | {
      ok: false;
      /** 422 = POS rejected the credentials; 503 = endpoints unreachable/not configured. */
      status: 422 | 503;
      error: string;
    };

/**
 * Verify pasted org credentials against the POS API and store them for the
 * agent. The probe is a same-day org-wide matrix call — it proves the
 * credential works AND captures the orgId + store roster in one round-trip.
 */
export async function connectFunfoPos(input: {
  tenantId: string;
  agentId: string;
  /** Who pasted the credentials — audit stamp, same as the OAuth providers. */
  connectedBy: string;
  clientId: string;
  clientSecret: string;
}): Promise<FunfoPosConnectResult> {
  if (!funfoPosConfigured()) {
    return {
      ok: false,
      status: 503,
      error:
        "The POS API endpoints are not configured on this deployment (FUNFO_POS_TOKEN_URL / FUNFO_POS_MATRIX_URL).",
    };
  }
  const exchanged = await exchangeFunfoPosToken(input.clientId, input.clientSecret);
  if (!exchanged.ok) {
    const rejected = exchanged.retCode !== null && exchanged.retCode < 500;
    return {
      ok: false,
      status: rejected ? 422 : 503,
      error: rejected
        ? `The POS system rejected these credentials: ${exchanged.error}`
        : `Could not reach the POS system: ${exchanged.error}`,
    };
  }
  const today = new Date().toISOString().slice(0, 10);
  const probe = await fetchFunfoPosMatrix(exchanged.accessToken, {
    beginDate: today,
    endDate: today,
  });
  if (!probe.ok) {
    const rejected = probe.retCode !== null && probe.retCode < 500;
    return {
      ok: false,
      status: rejected ? 422 : 503,
      error: rejected
        ? `The POS system rejected the verification call: ${probe.error}`
        : `Could not verify against the POS system: ${probe.error}`,
    };
  }

  const roster: FunfoPosStoreRosterEntry[] = probe.matrix.rows.map((row) => ({
    storeEmail: row.storeEmail,
    storeName: row.storeName,
  }));
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .upsert(
      {
        tenant_id: input.tenantId,
        agent_id: input.agentId,
        // Legacy per-member key — always NULL for per-agent rows (freee precedent).
        owner_user_id: null,
        connected_by_user_id: input.connectedBy,
        provider: PROVIDER,
        oauth_data_enc: encryptJson({
          client_id: input.clientId,
          client_secret: input.clientSecret,
          store_roster: roster,
          verified_at: new Date().toISOString(),
        } satisfies StoredFunfoPosCreds),
        account_id: probe.matrix.orgId,
        account_email: null,
        plan_type: null,
        status: "active",
        error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "tenant_id,provider,agent_id" },
    );
  if (error) throw new Error(`funfo POS connect failed: ${error.message}`);
  return { ok: true, orgId: probe.matrix.orgId, storeCount: roster.length };
}

// --- status ------------------------------------------------------------------

export type FunfoPosStatus = {
  status: "disconnected" | "active" | "error";
  orgId: string | null;
  storeCount: number | null;
  /** The viewer's store, when their email matches the roster snapshot. */
  matchedStore: FunfoPosStoreRosterEntry | null;
  error: string | null;
  connectedAt: string | null;
};

export async function getFunfoPosStatus(
  tenantId: string,
  agentId: string,
  viewerEmail: string | null,
): Promise<FunfoPosStatus> {
  const row = await findAgentRow<
    Pick<CredsRow, "status" | "account_id" | "error" | "oauth_data_enc" | "updated_at">
  >(tenantId, agentId, "status, account_id, error, oauth_data_enc, updated_at");
  if (!row) {
    return {
      status: "disconnected",
      orgId: null,
      storeCount: null,
      matchedStore: null,
      error: null,
      connectedAt: null,
    };
  }
  const roster = decryptCreds(row.oauth_data_enc as EncryptedEnvelope | null).store_roster ?? [];
  const viewer = viewerEmail?.trim().toLowerCase() ?? null;
  return {
    status: row.status === "error" ? "error" : "active",
    orgId: row.account_id,
    storeCount: roster.length,
    matchedStore: viewer
      ? (roster.find((s) => s.storeEmail.toLowerCase() === viewer) ?? null)
      : null,
    error: row.error,
    connectedAt: row.updated_at,
  };
}

// --- disconnect ----------------------------------------------------------------

export async function disconnectFunfoPos(tenantId: string, agentId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("tenant_llm_oauth_creds")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("provider", PROVIDER)
    .eq("agent_id", agentId);
  if (error) throw new Error(`funfo POS disconnect failed: ${error.message}`);
}

// --- authorized POS calls (the general engine) ---------------------------------

// One org credential authorizes EVERY funfo POS API (the payment matrix
// today; more endpoints share the same token later), so the auth mechanics
// live here exactly once: credential resolution, token caching, 401
// re-exchange, and the orgId consistency guard. A new POS endpoint = a
// client function in ./client.ts + a thin wrapper over
// `funfoPosCallForAgent` — no new auth code.

// Access tokens live only in this per-lambda cache — never in the DB, never on
// the runtime. TTL is a guess (upstream TTL is an open question with Agent OS);
// a 401 drops the entry and re-exchanges once, so a shorter real TTL only
// costs one retry.
const TOKEN_CACHE_TTL_MS = 10 * 60_000;
const tokenCache = new Map<string, { accessToken: string; fetchedAt: number }>();

export type FunfoPosFailureOutcome = {
  ok: false;
  code: "not_connected" | "org_mismatch" | "upstream" | "not_configured";
  error: string;
};

export type FunfoPosOutcome<T> =
  | { ok: true; orgId: string | null; roster: FunfoPosStoreRosterEntry[]; data: T }
  | FunfoPosFailureOutcome;

/**
 * Run one POS API call with the agent's stored credential. `call` receives a
 * working access token and returns the endpoint's typed result — plus the
 * `orgId` its response carried when it carries one, which feeds the
 * credential-swap guard. Data/store scoping is the CALLER's job (the runtime
 * proxy routes) — this layer only owns auth.
 */
export async function funfoPosCallForAgent<T>(
  tenantId: string,
  agentId: string,
  call: (
    accessToken: string,
  ) => Promise<
    { ok: true; data: T; orgId?: string } | { ok: false; retCode: number | null; error: string }
  >,
): Promise<FunfoPosOutcome<T>> {
  if (!funfoPosConfigured()) {
    return {
      ok: false,
      code: "not_configured",
      error: "The POS API endpoints are not configured on this deployment.",
    };
  }
  const row = await findAgentRow<Pick<CredsRow, "id" | "account_id" | "oauth_data_enc" | "status">>(
    tenantId,
    agentId,
    "id, account_id, oauth_data_enc, status",
  );
  if (!row) {
    return { ok: false, code: "not_connected", error: "This agent has no funfo POS connection." };
  }
  const creds = decryptCreds(row.oauth_data_enc as EncryptedEnvelope | null);
  if (!creds.client_id || !creds.client_secret) {
    return {
      ok: false,
      code: "not_connected",
      error: "The stored POS credentials are unreadable — reconnect from the agent's page.",
    };
  }

  const cached = tokenCache.get(row.id);
  let accessToken =
    cached && Date.now() - cached.fetchedAt < TOKEN_CACHE_TTL_MS ? cached.accessToken : null;
  if (!accessToken) {
    const exchanged = await exchangeFunfoPosToken(creds.client_id, creds.client_secret);
    if (!exchanged.ok) {
      return { ok: false, code: "upstream", error: `POS token exchange failed: ${exchanged.error}` };
    }
    accessToken = exchanged.accessToken;
    tokenCache.set(row.id, { accessToken, fetchedAt: Date.now() });
  }

  let result = await call(accessToken);
  if (!result.ok && result.retCode === 401) {
    // Cached token expired upstream — re-exchange once and retry.
    tokenCache.delete(row.id);
    const exchanged = await exchangeFunfoPosToken(creds.client_id, creds.client_secret);
    if (!exchanged.ok) {
      return { ok: false, code: "upstream", error: `POS token exchange failed: ${exchanged.error}` };
    }
    tokenCache.set(row.id, { accessToken: exchanged.accessToken, fetchedAt: Date.now() });
    result = await call(exchanged.accessToken);
  }
  if (!result.ok) {
    return { ok: false, code: "upstream", error: result.error };
  }

  if (row.account_id && result.orgId && result.orgId !== row.account_id) {
    // The credential now answers for a DIFFERENT organization — every stored
    // assumption (roster, user→store mapping) is invalid. Fail loudly and
    // flag the row; the card shows "needs re-verification".
    await supabaseAdmin()
      .from("tenant_llm_oauth_creds")
      .update({
        status: "error",
        error: `Organization changed (was ${row.account_id}, now ${result.orgId}) — re-verify the connection.`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    return {
      ok: false,
      code: "org_mismatch",
      error:
        "The POS credentials now belong to a different organization than when they were verified. Reconnect from the agent's page.",
    };
  }

  return {
    ok: true,
    orgId: result.orgId ?? row.account_id,
    roster: creds.store_roster ?? [],
    data: result.data,
  };
}

// --- matrix fetch (first consumer of the engine) --------------------------------

export type FunfoPosMatrixOutcome =
  | { ok: true; orgId: string; roster: FunfoPosStoreRosterEntry[]; matrix: FunfoPosMatrix }
  | FunfoPosFailureOutcome;

export async function funfoPosMatrixForAgent(
  tenantId: string,
  agentId: string,
  request: { beginDate: string; endDate: string; storeEmails?: string[] },
): Promise<FunfoPosMatrixOutcome> {
  const outcome = await funfoPosCallForAgent(tenantId, agentId, async (accessToken) => {
    const result = await fetchFunfoPosMatrix(accessToken, request);
    return result.ok
      ? { ok: true as const, data: result.matrix, orgId: result.matrix.orgId }
      : result;
  });
  if (!outcome.ok) return outcome;
  return {
    ok: true,
    orgId: outcome.data.orgId,
    roster: outcome.roster,
    matrix: outcome.data,
  };
}
