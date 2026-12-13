import "server-only";

import { headers } from "next/headers";

import { workspaceMembershipForUser } from "@/lib/api/current-tenant";
import { WORKSPACE_SLUG_HEADER } from "@/lib/api/workspace-scope";
import { supabaseServer } from "@/lib/supabase/server";

import { resolvePresenceUser } from "./auth";

export type PresenceCaller = {
  userId: string;
  tenantId: string;
  tenantSlug: string;
};

/**
 * The membership-only guard for `/api/member-presence`.
 *
 * Deliberately NOT `currentTenant()`: that also requires an active runtime row
 * (presence must work while the agent computer is asleep, failed, or absent)
 * and falls back to the active-workspace cookie, which another tab may have
 * changed. Presence is always for the agent computer named in the page URL, so
 * the `/api/w/<slug>/…` scope header is required here.
 *
 * Only a regular human member passes: bearer callers (the team embed),
 * anonymous accounts, and embed-provisioned visitors are refused. Membership
 * failures keep `workspaceMembershipBySlug`'s non-enumerating 404, and
 * database errors never reach the response body.
 */
export async function presenceCaller(): Promise<
  { ok: true; caller: PresenceCaller } | { ok: false; status: 400 | 401 | 403 | 404 | 500 | 503; error: string }
> {
  const requestHeaders = await headers();
  const slug = requestHeaders.get(WORKSPACE_SLUG_HEADER)?.trim().toLowerCase() ?? "";
  if (!slug) {
    return { ok: false, status: 400, error: "agent computer scope required" };
  }

  // Presence uses browser cookies only, never an embed's bearer identity.
  if (requestHeaders.has("authorization")) {
    return { ok: false, status: 403, error: "presence is not available for this account" };
  }
  const authed = await resolvePresenceUser(async () => (await supabaseServer()).auth.getUser());
  if (!authed.ok) return authed;

  const membership = await workspaceMembershipForUser(authed.user, slug);
  if (!membership.ok) {
    if (membership.status === 500) {
      console.error("[member-presence] membership lookup failed", membership.error);
      return { ok: false, status: 500, error: "presence is temporarily unavailable" };
    }
    return membership;
  }

  return {
    ok: true,
    caller: {
      userId: membership.userId,
      tenantId: membership.tenantId,
      tenantSlug: membership.tenantSlug,
    },
  };
}
