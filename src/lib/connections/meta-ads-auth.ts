import "server-only";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  META_ADS_TOKEN_KEY,
  askMetaAdsServer,
  fetchMetaAdsTokenDetails,
  judgeMetaAdsAnswer,
  metaAdsAccessFrom,
  metaAdsInfoFromSource,
  metaAdsSourceStamp,
  metaAdsTokenExpired,
  normalizeMetaAdsToken,
  type FetchLike,
  type MetaAdsAccess,
} from "@/lib/connections/meta-ads-auth-parse";
import { tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent Meta Ads connection (`meta-ads` connection lane): the access token
 * ONE agent hands to Meta's own ads server, from a Meta app the customer owns
 * (apps/mastra-runtime/src/tools/meta-ads.ts attaches that server's tools).
 *
 * Why per agent and never agent computer-wide: the token IS the ad accounts
 * the agent reaches and whether it may change them, so two agents must never
 * share or fall back to each other's (a read-only reporter next to one that
 * may raise budgets).
 * Why a pasted token and no sign-in window: Meta's sign-in server registers no
 * client it doesn't already know and gives no refresh token, and a system
 * user's token is the one Meta documents for this and never expires
 * (docs/integrations/meta-ads.md).
 *
 * Storage: the tenant's encrypted runtime secret store, `catalog` namespace,
 * as `META_ADS_TOKEN__<SLUG>` (`agentScopedRuntimeSecretKey`). The value never
 * comes back out; the `source` stamp carries what the card shows
 * (`metaAdsSourceStamp`).
 *
 * Connect tries the token on Meta's ads server first, the same handshake an
 * agent's turn makes, and saves nothing Meta refused.
 */

const NAMESPACE = "catalog";

type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
  source?: string;
};

export type MetaAdsAuthStatus = {
  /** `error` = a token is saved and its recorded expiry has passed. */
  status: "active" | "error" | "disconnected";
  /** Always the agent's own (there is no shared Meta Ads connection). */
  source: "agent" | null;
  /** The runtime's masked hint of the token. */
  keyHint: string | null;
  /** Reports only, or reports and changes; null when unknown. */
  access: MetaAdsAccess | null;
  /** When the token stops working (ISO); null = it doesn't expire, or Meta didn't say. */
  expiresAt: string | null;
  /** True when Meta said the token never expires. */
  neverExpires: boolean;
  /** How many tools Meta's server offered when the token was connected. */
  toolCount: number | null;
  updatedAt: string | null;
  error: string | null;
};

export async function getMetaAdsAuthStatus(
  tenantId: string,
  agentSlug: string,
  nowMs: number = Date.now(),
): Promise<MetaAdsAuthStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const row = rows.find((r) => r.key === agentScopedRuntimeSecretKey(META_ADS_TOKEN_KEY, agentSlug));
  if (!row) {
    return {
      status: "disconnected",
      source: null,
      keyHint: null,
      access: null,
      expiresAt: null,
      neverExpires: false,
      toolCount: null,
      updatedAt: null,
      error: null,
    };
  }
  const info = metaAdsInfoFromSource(row.source);
  const expired = metaAdsTokenExpired(info?.expiresAt ?? null, nowMs);
  return {
    status: expired ? "error" : "active",
    source: "agent",
    keyHint: row.masked ?? null,
    access: info?.access ?? null,
    expiresAt: info?.expiresAt ? new Date(info.expiresAt * 1000).toISOString() : null,
    neverExpires: info?.expiresAt === 0,
    toolCount: info?.toolCount ?? null,
    updatedAt: row.updatedAt ?? null,
    error: expired ? "This token has expired. Generate a new one and replace it." : null,
  };
}

export type MetaAdsAuthConnectResult =
  | { ok: true; access: MetaAdsAccess; toolCount: number }
  | { ok: false; status: 422 | 502; error: string };

export async function connectMetaAdsAuth(input: {
  tenantId: string;
  agentSlug: string;
  token: unknown;
  /** Who pasted it: recorded in the secret's `source`, an audit stamp. */
  connectedBy: string;
  fetchImpl?: FetchLike;
}): Promise<MetaAdsAuthConnectResult> {
  const parsed = normalizeMetaAdsToken(input.token);
  if (!parsed.ok) return { ok: false, status: 422, error: parsed.error };

  const check = judgeMetaAdsAnswer(await askMetaAdsServer(parsed.token, input.fetchImpl));
  if (!check.ok) return check;
  const details = await fetchMetaAdsTokenDetails(parsed.token, input.fetchImpl);
  const access = metaAdsAccessFrom({ scopes: details.scopes, changeToolCount: check.changeToolCount });

  await patchRuntimeSecrets(
    input.tenantId,
    { [agentScopedRuntimeSecretKey(META_ADS_TOKEN_KEY, input.agentSlug)]: parsed.token },
    metaAdsSourceStamp(input.connectedBy, { access, expiresAt: details.expiresAt, toolCount: check.toolCount }),
  );
  return { ok: true, access, toolCount: check.toolCount };
}

/** Forget the agent's token. The token itself stays valid at Meta until its system user's tokens are revoked there. */
export async function disconnectMetaAdsAuth(tenantId: string, agentSlug: string): Promise<void> {
  await patchRuntimeSecrets(
    tenantId,
    { [agentScopedRuntimeSecretKey(META_ADS_TOKEN_KEY, agentSlug)]: null },
    "meta-ads-lane:disconnect",
  );
}

async function listRuntimeSecrets(tenantId: string): Promise<RuntimeSecretStatusRow[]> {
  const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatusRow[] }>(tenantId, "/admin/secrets/runtime");
  return Array.isArray(body?.secrets) ? body.secrets : [];
}

async function patchRuntimeSecrets(
  tenantId: string,
  patch: Record<string, string | null>,
  source: string,
): Promise<void> {
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace: NAMESPACE, patch, source }),
  });
}
