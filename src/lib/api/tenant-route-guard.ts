import "server-only";

import { headers } from "next/headers";

import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { WORKSPACE_SLUG_HEADER } from "@/lib/api/workspace-scope";
import { embedVisitorVerdict } from "@/lib/embed/visitor";
import { hasEmbedMapping } from "@/lib/embed/visitor-server";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Settings-side route guard.
 *
 * The owner-only DELETE check from `/api/admin/tenants/[tenantId]` is
 * duplicated across half a dozen sub-routes (power, secrets, egress, …),
 * so this consolidates it. Returns either a Response (which the route
 * should `return` directly) or a tenant context to keep going with.
 *
 * `requiredRole` defaults to `"member"`. Pass `"owner"` for destructive
 * actions (Destroy, Egress wipe).
 */
export async function requireTenantMember(
  tenantId: string,
  requiredRole: "owner" | "admin" | "member" = "member",
): Promise<
  | {
      ok: true;
      userId: string;
      /** The caller's tenant_members role — "owner" | "admin" | "member". */
      role: string;
      /**
       * The caller is an embed-provisioned member OF THIS agent computer: it
       * has an `embed_chain_members` row here, or `user_metadata.embed` names
       * this slug (see `src/lib/embed/visitor.ts`; the row is the proof, since
       * the account can edit its own metadata).
       * Embed viewers hold a real `role='member'` row but are external
       * visitors; routes that expose other members' identities (emails) should
       * refuse them. The same account invited to another agent computer is an
       * ordinary member there.
       */
      isEmbedViewer: boolean;
      tenantSlug: string;
      runtimeId?: string | null;
      runtimeUrl?: string | null;
      /** A runtime row exists: the agent computer was provisioned at some point. */
      hasRuntime?: boolean;
    }
  | { ok: false; response: Response }
> {
  // Resolves from an Authorization: Bearer <jwt> (team embed) or the session
  // cookie (normal settings UI) — same path as currentTenant().
  const authed = await resolveAuthedUser();
  if (!authed) {
    return {
      ok: false,
      response: jsonError("unauthenticated", 401),
    };
  }
  const user = authed.user;

  const admin = supabaseAdmin();

  const { data: membership, error: membershipError } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) {
    console.error(
      `[tenant-route-guard] membership check failed`,
      membershipError,
    );
    return { ok: false, response: jsonError(membershipError.message, 500) };
  }
  if (!membership) {
    return {
      ok: false,
      response: jsonError("forbidden: not a tenant member", 403),
    };
  }
  // Role precedence: owner > admin > member.
  const ranks: Record<string, number> = { member: 0, admin: 1, owner: 2 };
  if ((ranks[membership.role] ?? 0) < (ranks[requiredRole] ?? 0)) {
    return {
      ok: false,
      response: jsonError(
        `forbidden: ${requiredRole} role required (you are ${membership.role})`,
        403,
      ),
    };
  }

  // The embed mapping is the record of "this account is a visitor here" that
  // the account itself cannot change (src/lib/embed/visitor-server.ts). Read
  // alongside the tenant row so the guard costs no extra round trip in time.
  const [{ data: tenant, error: tenantError }, embedMapping] = await Promise.all([
    admin
      .from("tenants")
      .select(
        `slug,
         workspace_runtimes (
           runtime_provider, provider_runtime_id, runtime_url
         )`,
      )
      .eq("id", tenantId)
      .maybeSingle(),
    hasEmbedMapping(tenantId, user.id).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
  ]);
  if (tenantError) {
    return { ok: false, response: jsonError(tenantError.message, 500) };
  }
  if (!embedMapping.ok) {
    // Never guess here: treating a failed lookup as "not a visitor" would hand
    // a visitor the member-only routes this flag guards.
    console.error(`[tenant-route-guard] embed visitor lookup failed`, embedMapping.error);
    return { ok: false, response: jsonError("could not verify access", 500) };
  }
  if (!tenant) {
    return { ok: false, response: jsonError("tenant not found", 404) };
  }
  // Workspace-scoped calls (`/api/w/<slug>/admin/tenants/<id>/...`) must act
  // on the workspace named in the URL. The old self-proxy enforced this by
  // substituting the path tenant id; with the rewrite the client-supplied id
  // reaches us as-is, so reject a mismatch (a member of two workspaces could
  // otherwise address workspace B through workspace A's URL).
  const headerSlug = (await headers()).get(WORKSPACE_SLUG_HEADER);
  if (headerSlug && headerSlug.trim().toLowerCase() !== tenant.slug) {
    return {
      ok: false,
      response: jsonError("tenant does not belong to this agent computer", 403),
    };
  }
  const runtime = Array.isArray(tenant.workspace_runtimes)
    ? tenant.workspace_runtimes[0] ?? null
    : tenant.workspace_runtimes;

  return {
    ok: true,
    userId: user.id,
    role: membership.role,
    isEmbedViewer: embedVisitorVerdict({
      hasEmbedMapping: embedMapping.value,
      userMetadata: user.user_metadata,
      tenantSlug: tenant.slug,
    }),
    tenantSlug: tenant.slug,
    runtimeId: runtime?.provider_runtime_id ?? null,
    runtimeUrl: runtime?.runtime_url ?? null,
    hasRuntime: runtime != null,
  };
}

export async function requireTenantRuntime(
  tenantId: string,
  requiredRole: "owner" | "admin" | "member" = "member",
): Promise<
  | {
      ok: true;
      userId: string;
      /** The caller's tenant_members role — "owner" | "admin" | "member". */
      role: string;
      /** See requireTenantMember — embed-provisioned members are external visitors. */
      isEmbedViewer: boolean;
      runtimeId: string | null;
      runtimeUrl: string | null;
      tenantSlug: string;
    }
  | { ok: false; response: Response }
> {
  const guard = await requireTenantMember(tenantId, requiredRole);
  if (!guard.ok) return guard;
  if (!guard.hasRuntime) {
    return { ok: false, response: jsonError("agent computer is not provisioned", 409) };
  }
  return {
    ok: true,
    userId: guard.userId,
    role: guard.role,
    isEmbedViewer: guard.isEmbedViewer,
    runtimeId: guard.runtimeId ?? null,
    runtimeUrl: guard.runtimeUrl ?? null,
    tenantSlug: guard.tenantSlug,
  };
}

export function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;
