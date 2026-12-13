import "server-only";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  parseXKeys,
  verifyXKeys,
  xDmAccessFromSource,
  xHandleFromSource,
  xSourceStamp,
  type FetchLike,
  type XKeys,
} from "@/lib/connections/x-auth-parse";
import { tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent X connection (`x` connection lane) — the four keys of an X
 * developer app that ONE agent's `x_*` tools post and read with
 * (apps/mastra-runtime/src/tools/x.ts).
 *
 * Why per agent and never agent computer-wide: the keys ARE an account. They
 * decide who the posts come from, and X bills that developer account per
 * request, so two agents must never share or fall back to each other's keys.
 * Why the API and not the browser: X suspends accounts it catches automating
 * the website (docs/plans/social-media-talents.md).
 *
 * Storage: the tenant's encrypted runtime secret store, `catalog` namespace, as
 * `X_API_KEY__<SLUG>`, `X_API_SECRET__<SLUG>`, `X_ACCESS_TOKEN__<SLUG>`,
 * `X_ACCESS_TOKEN_SECRET__<SLUG>` (`agentScopedRuntimeSecretKey`). Values never
 * come back out; the access token's `source` stamp carries the connected
 * account's handle for the identity line (`xSourceStamp`).
 *
 * Connect verifies with one `GET /2/users/me` (X bills it to the account,
 * about a cent): it proves the keys sign, names the account, and — through the
 * `x-access-level` header X sends on OAuth 1.0a calls — catches the classic
 * mistake of a token generated while the app was still read-only.
 */

const X_KEY_NAMES: Record<keyof XKeys, string> = {
  apiKey: "X_API_KEY",
  apiSecret: "X_API_SECRET",
  accessToken: "X_ACCESS_TOKEN",
  accessTokenSecret: "X_ACCESS_TOKEN_SECRET",
};

const NAMESPACE = "catalog";

type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
  source?: string;
};

export type XAuthStatus = {
  status: "active" | "disconnected";
  /** Always the agent's own (there is no shared X key); kept for the checklist's identity line. */
  source: "agent" | null;
  /** The connected account, e.g. `@brand` — or the masked API key when unknown. */
  keyHint: string | null;
  accountHandle: string | null;
  /** Whether the keys may read and send DMs (X's "Read, write and Direct Messages"); null when unknown. */
  dmAccess: boolean | null;
  updatedAt: string | null;
  error: string | null;
};

export async function getXAuthStatus(tenantId: string, agentSlug: string): Promise<XAuthStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const row = (field: keyof XKeys) =>
    rows.find((r) => r.key === agentScopedRuntimeSecretKey(X_KEY_NAMES[field], agentSlug));
  const all = (Object.keys(X_KEY_NAMES) as Array<keyof XKeys>).map(row);
  const connected = all.every(Boolean);
  const token = row("accessToken");
  const accountHandle = connected ? xHandleFromSource(token?.source) : null;
  return {
    status: connected ? "active" : "disconnected",
    source: connected ? "agent" : null,
    keyHint: connected ? (accountHandle ?? row("apiKey")?.masked ?? null) : null,
    accountHandle,
    dmAccess: connected ? xDmAccessFromSource(token?.source) : null,
    updatedAt: connected ? (token?.updatedAt ?? null) : null,
    error: null,
  };
}

export type XAuthConnectResult =
  | { ok: true; username: string | null }
  | { ok: false; status: 422 | 502; error: string };

export async function connectXAuth(input: {
  tenantId: string;
  agentSlug: string;
  apiKey: unknown;
  apiSecret: unknown;
  accessToken: unknown;
  accessTokenSecret: unknown;
  connectedBy: string;
  fetchImpl?: FetchLike;
}): Promise<XAuthConnectResult> {
  const parsed = parseXKeys(input);
  if (!parsed.ok) return { ok: false, status: 422, error: parsed.error };
  const verified = await verifyXKeys(parsed.keys, input.fetchImpl);
  if (!verified.ok) return verified;

  const patch: Record<string, string> = {};
  for (const field of Object.keys(X_KEY_NAMES) as Array<keyof XKeys>) {
    patch[agentScopedRuntimeSecretKey(X_KEY_NAMES[field], input.agentSlug)] = parsed.keys[field];
  }
  await patchRuntimeSecrets(
    input.tenantId,
    patch,
    xSourceStamp(input.connectedBy, verified.username, verified.accessLevel),
  );
  return { ok: true, username: verified.username };
}

/** Remove the agent's keys. The X app itself stays; revoke it at console.x.com. */
export async function disconnectXAuth(tenantId: string, agentSlug: string): Promise<void> {
  const patch: Record<string, null> = {};
  for (const name of Object.values(X_KEY_NAMES)) {
    patch[agentScopedRuntimeSecretKey(name, agentSlug)] = null;
  }
  await patchRuntimeSecrets(tenantId, patch, "x-lane:disconnect");
}

async function listRuntimeSecrets(tenantId: string): Promise<RuntimeSecretStatusRow[]> {
  const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatusRow[] }>(
    tenantId,
    "/admin/secrets/runtime",
  );
  return Array.isArray(body?.secrets) ? body.secrets : [];
}

async function patchRuntimeSecrets(
  tenantId: string,
  patch: Record<string, string | null>,
  source: string,
): Promise<void> {
  // One PUT for all four, so a half-written key set never exists.
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace: NAMESPACE, patch, source }),
  });
}
