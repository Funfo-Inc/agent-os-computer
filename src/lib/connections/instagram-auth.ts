import "server-only";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  connectInstagramAccount,
  instagramAccountFromSource,
  instagramSourceStamp,
  instagramTokenExpiry,
  parseInstagramToken,
  type FetchLike,
  type InstagramAccountType,
} from "@/lib/connections/instagram-auth-parse";
import { tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent Instagram connection (`instagram` connection lane): the Instagram
 * professional account ONE agent's `instagram_*` tools post as and read,
 * through a Meta app the customer owns (apps/mastra-runtime/src/tools/instagram.ts).
 *
 * Why per agent and never agent computer-wide: the token IS the account the
 * posts appear on, so two agents must never share or fall back to each other's.
 *
 * Storage: the tenant's encrypted runtime secret store, `catalog` namespace, as
 * `INSTAGRAM_USER_ID__<SLUG>` and `INSTAGRAM_TOKEN__<SLUG>`
 * (`agentScopedRuntimeSecretKey`). The agent computer renews the token in
 * place (instagram-token.ts), so the token row's `updatedAt` is when it was
 * last renewed. Values never come back out; the `source` stamp on the account
 * id carries the @username for the card (`instagramSourceStamp`).
 */

const INSTAGRAM_KEY_NAMES = {
  userId: "INSTAGRAM_USER_ID",
  token: "INSTAGRAM_TOKEN",
} as const;

const NAMESPACE = "catalog";

type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
  source?: string;
};

export type InstagramAuthStatus = {
  status: "active" | "disconnected";
  /** Always the agent's own (there is no shared Instagram connection); kept for the checklist's identity line. */
  source: "agent" | null;
  /** "@username", for the identity line. */
  keyHint: string | null;
  userId: string | null;
  username: string | null;
  accountType: InstagramAccountType | null;
  /** Whether the token may read and answer comments; null when unknown. */
  commentsAccess: boolean | null;
  /** Whether the token may read and answer direct messages; null when unknown. */
  messagesAccess: boolean | null;
  /** When the token was stored or last renewed. */
  renewedAt: string | null;
  /** When the token runs out unless the agent computer renews it first. */
  expiresAt: string | null;
  updatedAt: string | null;
  error: string | null;
};

export async function getInstagramAuthStatus(tenantId: string, agentSlug: string): Promise<InstagramAuthStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const row = (name: string) => rows.find((r) => r.key === agentScopedRuntimeSecretKey(name, agentSlug));
  const idRow = row(INSTAGRAM_KEY_NAMES.userId);
  const tokenRow = row(INSTAGRAM_KEY_NAMES.token);
  const connected = Boolean(idRow && tokenRow);
  const stamp = connected ? instagramAccountFromSource(idRow?.source) : null;
  return {
    status: connected ? "active" : "disconnected",
    source: connected ? "agent" : null,
    keyHint: stamp?.username ? `@${stamp.username}` : null,
    userId: stamp?.userId ?? null,
    username: stamp?.username ?? null,
    accountType: stamp?.accountType ?? null,
    commentsAccess: stamp ? stamp.commentsAccess : null,
    messagesAccess: stamp ? stamp.messagesAccess : null,
    renewedAt: connected ? (tokenRow?.updatedAt ?? null) : null,
    expiresAt: connected ? instagramTokenExpiry(tokenRow?.source, tokenRow?.updatedAt) : null,
    updatedAt: connected ? (idRow?.updatedAt ?? null) : null,
    error: null,
  };
}

export type InstagramAuthConnectResult = { ok: true; username: string } | { ok: false; status: 422 | 502; error: string };

export async function connectInstagramAuth(input: {
  tenantId: string;
  agentSlug: string;
  accessToken: unknown;
  connectedBy: string;
  fetchImpl?: FetchLike;
}): Promise<InstagramAuthConnectResult> {
  const parsed = parseInstagramToken(input.accessToken);
  if (!parsed.ok) return { ok: false, status: 422, error: parsed.error };
  const result = await connectInstagramAccount(parsed.token, input.fetchImpl);
  if (!result.ok) return result;

  await patchRuntimeSecrets(
    input.tenantId,
    {
      [agentScopedRuntimeSecretKey(INSTAGRAM_KEY_NAMES.userId, input.agentSlug)]: result.account.userId,
      [agentScopedRuntimeSecretKey(INSTAGRAM_KEY_NAMES.token, input.agentSlug)]: result.token,
    },
    instagramSourceStamp(input.connectedBy, result.account, result),
  );
  return { ok: true, username: result.account.username };
}

/** Remove the agent's connection. The Meta app itself stays; remove it at developers.facebook.com. */
export async function disconnectInstagramAuth(tenantId: string, agentSlug: string): Promise<void> {
  const patch: Record<string, null> = {};
  for (const name of Object.values(INSTAGRAM_KEY_NAMES)) {
    patch[agentScopedRuntimeSecretKey(name, agentSlug)] = null;
  }
  await patchRuntimeSecrets(tenantId, patch, "instagram-lane:disconnect");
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
  // One PUT for both, so a half-written pair never exists.
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace: NAMESPACE, patch, source }),
  });
}
