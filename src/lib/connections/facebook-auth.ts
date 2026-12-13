import "server-only";

import { agentScopedRuntimeSecretKey } from "@/lib/api/runtime-secret-keys";
import {
  connectFacebookPage,
  facebookPageFromSource,
  facebookSourceStamp,
  parseFacebookKeys,
  type FacebookPageChoice,
  type FetchLike,
} from "@/lib/connections/facebook-auth-parse";
import { tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Per-agent Facebook connection (`facebook` connection lane): the Facebook
 * Page ONE agent's `facebook_*` tools post on, through a Meta app the customer
 * owns (apps/mastra-runtime/src/tools/facebook.ts).
 *
 * Why per agent and never agent computer-wide: the Page token IS the Page the
 * posts appear on, so two agents must never share or fall back to each other's.
 * Why a Page and the API: Meta offers no way to post to a personal profile,
 * and forbids automating facebook.com (docs/plans/social-media-talents.md).
 *
 * Storage: the tenant's encrypted runtime secret store, `catalog` namespace, as
 * `FACEBOOK_APP_ID__<SLUG>`, `FACEBOOK_APP_SECRET__<SLUG>`,
 * `FACEBOOK_PAGE_ID__<SLUG>`, `FACEBOOK_PAGE_TOKEN__<SLUG>`
 * (`agentScopedRuntimeSecretKey`). The pasted user token is swapped for the
 * Page token and never stored. Values never come back out; the `source` stamp
 * carries the Page's name for the card (`facebookSourceStamp`).
 */

const FACEBOOK_KEY_NAMES = {
  appId: "FACEBOOK_APP_ID",
  appSecret: "FACEBOOK_APP_SECRET",
  pageId: "FACEBOOK_PAGE_ID",
  pageToken: "FACEBOOK_PAGE_TOKEN",
} as const;

const NAMESPACE = "catalog";

type RuntimeSecretStatusRow = {
  namespace?: string;
  key?: string;
  masked?: string;
  updatedAt?: string;
  source?: string;
};

export type FacebookAuthStatus = {
  status: "active" | "disconnected";
  /** Always the agent's own (there is no shared Facebook connection); kept for the checklist's identity line. */
  source: "agent" | null;
  /** The connected Page's name, for the identity line. */
  keyHint: string | null;
  pageId: string | null;
  pageName: string | null;
  /** Whether the token may read and answer comments; null when unknown. */
  commentsAccess: boolean | null;
  /** Whether the token may change the Page's info, cover and profile picture; null when unknown. */
  settingsAccess: boolean | null;
  updatedAt: string | null;
  error: string | null;
  /** Set only by a connect whose token manages several Pages: the person picks one. */
  pages?: FacebookPageChoice[];
};

export async function getFacebookAuthStatus(tenantId: string, agentSlug: string): Promise<FacebookAuthStatus> {
  const rows = await listRuntimeSecrets(tenantId);
  const row = (name: string) => rows.find((r) => r.key === agentScopedRuntimeSecretKey(name, agentSlug));
  const all = Object.values(FACEBOOK_KEY_NAMES).map(row);
  const connected = all.every(Boolean);
  const stamp = connected ? facebookPageFromSource(row(FACEBOOK_KEY_NAMES.pageToken)?.source) : null;
  return {
    status: connected ? "active" : "disconnected",
    source: connected ? "agent" : null,
    keyHint: connected ? (stamp?.pageName || null) : null,
    pageId: stamp?.pageId ?? null,
    pageName: stamp?.pageName || null,
    commentsAccess: stamp ? stamp.commentsAccess : null,
    settingsAccess: stamp ? stamp.settingsAccess : null,
    updatedAt: connected ? (row(FACEBOOK_KEY_NAMES.pageToken)?.updatedAt ?? null) : null,
    error: null,
  };
}

export type FacebookAuthConnectResult =
  | { ok: true; pageName: string }
  | { ok: "choose"; pages: FacebookPageChoice[] }
  | { ok: false; status: 422 | 502; error: string };

export async function connectFacebookAuth(input: {
  tenantId: string;
  agentSlug: string;
  appId: unknown;
  appSecret: unknown;
  userToken: unknown;
  pageId: unknown;
  connectedBy: string;
  fetchImpl?: FetchLike;
}): Promise<FacebookAuthConnectResult> {
  const parsed = parseFacebookKeys(input);
  if (!parsed.ok) return { ok: false, status: 422, error: parsed.error };
  const pageId = typeof input.pageId === "string" && /^\d{1,25}$/.test(input.pageId.trim()) ? input.pageId.trim() : null;
  const result = await connectFacebookPage(parsed.keys, pageId, input.fetchImpl);
  if (result.ok === "choose") return result;
  if (!result.ok) return result;

  const patch: Record<string, string> = {
    [agentScopedRuntimeSecretKey(FACEBOOK_KEY_NAMES.appId, input.agentSlug)]: parsed.keys.appId,
    [agentScopedRuntimeSecretKey(FACEBOOK_KEY_NAMES.appSecret, input.agentSlug)]: parsed.keys.appSecret,
    [agentScopedRuntimeSecretKey(FACEBOOK_KEY_NAMES.pageId, input.agentSlug)]: result.page.id,
    [agentScopedRuntimeSecretKey(FACEBOOK_KEY_NAMES.pageToken, input.agentSlug)]: result.pageToken,
  };
  await patchRuntimeSecrets(
    input.tenantId,
    patch,
    facebookSourceStamp(input.connectedBy, result.page, result),
  );
  return { ok: true, pageName: result.page.name };
}

/** Remove the agent's connection. The Meta app itself stays; remove it at developers.facebook.com. */
export async function disconnectFacebookAuth(tenantId: string, agentSlug: string): Promise<void> {
  const patch: Record<string, null> = {};
  for (const name of Object.values(FACEBOOK_KEY_NAMES)) {
    patch[agentScopedRuntimeSecretKey(name, agentSlug)] = null;
  }
  await patchRuntimeSecrets(tenantId, patch, "facebook-lane:disconnect");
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
  // One PUT for all four, so a half-written set never exists.
  await tenantRuntimeApi<unknown>(tenantId, "/admin/secrets/runtime", {
    method: "PUT",
    body: JSON.stringify({ namespace: NAMESPACE, patch, source }),
  });
}
