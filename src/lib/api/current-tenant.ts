import "server-only";

import { cookies, headers } from "next/headers";

import { NO_AGENT_COMPUTER_ERROR } from "@/lib/api/no-agent-computer";
import { WORKSPACE_SLUG_HEADER } from "@/lib/api/workspace-scope";
import { AGENT_COMPUTER_BY_SLUG_SELECT } from "@/lib/supabase/critical-lookups";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

/**
 * Cookie name for the user's currently-active workspace.
 *
 * httpOnly so client JS can't spoof it; same-site lax so it survives the
 * Supabase magic-link redirect chain. One year is fine — invalid/missing
 * cookies fall back to the user's most-recently-joined membership and
 * rewrite themselves.
 */
export const ACTIVE_WORKSPACE_COOKIE = "agent-os.active_workspace_id";

const ACTIVE_WORKSPACE_COOKIE_OPTIONS = {
  httpOnly: true as const,
  sameSite: "lax" as const,
  path: "/",
  // 1 year
  maxAge: 60 * 60 * 24 * 365,
};
const LAST_ACTIVE_WORKSPACE_METADATA_KEY = "last_active_workspace_id";

type CurrentTenantResult =
  | {
      ok: true;
      userId: string;
      userEmail: string | null;
      tenantId: string;
      tenantSlug: string;
      tenantName: string;
      runtimeId: string | null;
      runtimeUrl: string | null;
      role: "owner" | "admin" | "member";
    }
  | {
      ok: false;
      status: 401 | 403 | 404 | 409 | 500;
      error: string;
    };

type TenantMembership = {
  tenant_id: string;
  role: "owner" | "admin" | "member";
};

export type WorkspaceMembershipBySlug = {
  userId: string;
  userEmail: string | null;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  role: "owner" | "admin" | "member";
};

type AuthedUser = {
  id: string;
  email: string | null;
  user_metadata: unknown;
  is_anonymous?: boolean;
};

/** Extract a bearer token from the `Authorization` header, if present. */
async function bearerToken(): Promise<string | null> {
  const auth = (await headers()).get("authorization");
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match ? match[1].trim() : null;
}

/**
 * Resolve the request's authenticated user from **either** an
 * `Authorization: Bearer <jwt>` header **or** the Supabase session cookie.
 *
 * Bearer wins when present: the team embed runs in an iframe on our own origin,
 * so a logged-in operator's first-party Agent OS cookie could otherwise leak their
 * identity over the chain's bearer token. A bearer token that is *present but
 * invalid* fails closed (we do not silently fall back to an ambient cookie).
 *
 * `isBearer` lets cookie-only side effects (writing the active-workspace cookie)
 * be skipped for embed requests, which must never set a cookie.
 */
export async function resolveAuthedUser(): Promise<
  { user: AuthedUser; isBearer: boolean } | null
> {
  const token = await bearerToken();
  if (token) {
    const { data, error } = await supabaseAdmin().auth.getUser(token);
    if (error || !data.user) return null;
    return {
      user: {
        id: data.user.id,
        email: data.user.email ?? null,
        user_metadata: data.user.user_metadata,
        is_anonymous: data.user.is_anonymous,
      },
      isBearer: true,
    };
  }

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return null;
  return {
    user: {
      id: user.id,
      email: user.email ?? null,
      user_metadata: user.user_metadata,
      is_anonymous: user.is_anonymous,
    },
    isBearer: false,
  };
}

/**
 * Resolve the caller's *active* tenant.
 *
 * Pre-multi-workspace this used `tenant_members.maybeSingle()` because the
 * beta enforced 1 tenant per user. Now a user can join N workspaces, so
 * the active one is selected in this order:
 *
 *   1. The `agent-os.active_workspace_id` cookie, if it points at a workspace
 *      the caller is still a member of.
 *   2. The user's saved last-active workspace preference, if it still points
 *      at a workspace the caller is a member of.
 *   3. The most-recently-joined membership (max created_at). The cookie and
 *      account preference are rewritten so subsequent requests skip the lookup.
 *
 * Used by every tenant-scoped route (chat, agents, drive, audit, ...);
 * the return shape is unchanged from the single-tenant era so callers
 * don't need to re-thread tenant ids.
 *
 * Returns:
 *   - `{ ok: true, ... }` when an active membership resolves and the tenant
 *     is `status='active'`
 *   - `{ ok: false, status, error }` for known failure modes
 *     (unauthenticated, no memberships, tenant not yet active). The status
 *     is the HTTP code the route should return.
 */
export async function currentTenant(): Promise<CurrentTenantResult> {
  // Workspace-scoped API calls (`/api/w/<slug>/*`) arrive with the slug in a
  // request header set by the proxy rewrite — the URL names the workspace, so
  // it wins over the active-workspace cookie (which may point at another
  // workspace open in a different tab). Membership is validated the same way
  // as every other path; a forged header can only ever reach workspaces the
  // caller is already a member of.
  const headerSlug = (await headers()).get(WORKSPACE_SLUG_HEADER);
  if (headerSlug) {
    const membership = await workspaceMembershipBySlug(headerSlug);
    if (!membership.ok) return membership;
    return tenantFromMembership({
      admin: supabaseAdmin(),
      userId: membership.userId,
      userEmail: membership.userEmail,
      membership: {
        tenant_id: membership.tenantId,
        role: membership.role,
      },
      logPrefix: "[current-tenant-header]",
    });
  }

  const authed = await resolveAuthedUser();
  if (!authed) {
    return { ok: false, status: 401, error: "unauthenticated" };
  }
  const { user, isBearer } = authed;

  const admin = supabaseAdmin();
  const cookieStore = await cookies();
  const requestedTenantId =
    cookieStore.get(ACTIVE_WORKSPACE_COOKIE)?.value ?? null;

  let membership: TenantMembership | null = null;

  if (requestedTenantId) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("tenant_id, role")
      .eq("user_id", user.id)
      .eq("tenant_id", requestedTenantId)
      .maybeSingle();
    if (error) {
      console.error("[current-tenant] cookie membership lookup failed", error);
      return { ok: false, status: 500, error: error.message };
    }
    if (data) {
      membership = {
        tenant_id: data.tenant_id,
        role: (data.role ?? "member") as "owner" | "admin" | "member",
      };
    }
  }

  // Account-level preference. This is only a remembered UI choice; it is
  // always validated against tenant_members before use.
  if (!membership) {
    const preferredTenantId = lastActiveWorkspaceId(user.user_metadata);
    if (preferredTenantId) {
      const { data, error } = await admin
        .from("tenant_members")
        .select("tenant_id, role")
        .eq("user_id", user.id)
        .eq("tenant_id", preferredTenantId)
        .maybeSingle();
      if (error) {
        console.error("[current-tenant] preferred membership lookup failed", error);
        return { ok: false, status: 500, error: error.message };
      }
      if (data) {
        membership = {
          tenant_id: data.tenant_id,
          role: (data.role ?? "member") as "owner" | "admin" | "member",
        };
        if (!isBearer) {
          try {
            cookieStore.set(
              ACTIVE_WORKSPACE_COOKIE,
              membership.tenant_id,
              ACTIVE_WORKSPACE_COOKIE_OPTIONS,
            );
          } catch {
            // Server Component context where Next refuses cookie writes.
          }
        }
      }
    }
  }

  // Cookie missing or stale (workspace deleted / user removed). Pick the
  // most recently joined membership and refresh the cookie.
  if (!membership) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("tenant_id, role, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("[current-tenant] fallback membership lookup failed", error);
      return { ok: false, status: 500, error: error.message };
    }
    if (!data) {
      return { ok: false, status: 409, error: NO_AGENT_COMPUTER_ERROR };
    }
    membership = {
      tenant_id: data.tenant_id,
      role: (data.role ?? "member") as "owner" | "admin" | "member",
    };
    if (!isBearer) {
      try {
        cookieStore.set(
          ACTIVE_WORKSPACE_COOKIE,
          membership.tenant_id,
          ACTIVE_WORKSPACE_COOKIE_OPTIONS,
        );
      } catch {
        // Server Component context where Next refuses cookie writes; the
        // next route handler invocation will rewrite it.
      }
    }
    await rememberActiveWorkspaceForUser(user.id, membership.tenant_id, user.user_metadata);
  }

  return tenantFromMembership({
    admin,
    userId: user.id,
    userEmail: user.email ?? null,
    membership,
    logPrefix: "[current-tenant]",
  });
}

export async function currentTenantBySlug(
  workspaceSlug: string,
): Promise<CurrentTenantResult> {
  const membership = await workspaceMembershipBySlug(workspaceSlug);
  if (!membership.ok) return membership;

  const result = await tenantFromMembership({
    admin: supabaseAdmin(),
    userId: membership.userId,
    userEmail: membership.userEmail,
    membership: {
      tenant_id: membership.tenantId,
      role: membership.role,
    },
    logPrefix: "[current-tenant-by-slug]",
  });
  if (result.ok) {
    await rememberActiveWorkspaceForUser(membership.userId, result.tenantId);
  }
  return result;
}

export async function workspaceMembershipBySlug(
  workspaceSlug: string,
): Promise<
  | ({ ok: true } & WorkspaceMembershipBySlug)
  | { ok: false; status: 401 | 404 | 500; error: string }
> {
  const normalizedSlug = workspaceSlug.trim().toLowerCase();
  if (!normalizedSlug) {
    return { ok: false, status: 404, error: "agent computer not found" };
  }

  // Resolves from the bearer token (team embed) or the session cookie (app).
  const authed = await resolveAuthedUser();
  if (!authed) {
    return { ok: false, status: 401, error: "unauthenticated" };
  }
  return workspaceMembershipForUser(authed.user, normalizedSlug);
}

/**
 * `workspaceMembershipBySlug` for a caller the route has already resolved —
 * saves a second auth-server round trip when the route needs to inspect the
 * user (bearer / anonymous / embed) before checking membership.
 */
export async function workspaceMembershipForUser(
  user: { id: string; email: string | null },
  workspaceSlug: string,
): Promise<
  | ({ ok: true } & WorkspaceMembershipBySlug)
  | { ok: false; status: 404 | 500; error: string }
> {
  const normalizedSlug = workspaceSlug.trim().toLowerCase();
  if (!normalizedSlug) {
    return { ok: false, status: 404, error: "agent computer not found" };
  }

  const admin = supabaseAdmin();
  // The select names its foreign key and is checked after every migration:
  // see src/lib/supabase/critical-lookups.ts.
  const { data: membership, error } = await admin
    .from("tenant_members")
    .select(AGENT_COMPUTER_BY_SLUG_SELECT)
    .eq("user_id", user.id)
    .eq("tenants.slug", normalizedSlug)
    .maybeSingle();
  if (error) {
    console.error("[current-tenant] slug membership lookup failed", error);
    return { ok: false, status: 500, error: error.message };
  }
  if (!membership) {
    return {
      ok: false,
      status: 404,
      error: "agent computer not found or you are not a member",
    };
  }

  const tenant = Array.isArray(membership.tenants)
    ? membership.tenants[0]
    : membership.tenants;
  if (!tenant) {
    return { ok: false, status: 404, error: "agent computer not found" };
  }

  return {
    ok: true,
    userId: user.id,
    userEmail: user.email ?? null,
    tenantId: membership.tenant_id,
    tenantSlug: tenant.slug,
    tenantName: tenant.name ?? tenant.slug,
    role: (membership.role ?? "member") as "owner" | "admin" | "member",
  };
}

/**
 * The slug of the agent computer that owns `projectId`, when the signed-in
 * user is a member of it — where a workspace-less `/projects/<id>/…` link
 * belongs (`projectIdFromWorkspacelessPath`). Null when there is no user, no
 * such project, or the user isn't a member there; the caller then falls back
 * to `workspaceForRootRedirect`.
 */
export async function workspaceSlugForProject(projectId: string): Promise<string | null> {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return null;

  const admin = supabaseAdmin();
  const { data: project } = await admin
    .from("task_projects")
    .select("tenant_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) return null;

  const { data: membership } = await admin
    .from("tenant_members")
    .select("tenant_id, tenants:tenant_id (slug)")
    .eq("user_id", user.id)
    .eq("tenant_id", project.tenant_id)
    .maybeSingle();
  const tenant = membership
    ? Array.isArray(membership.tenants)
      ? membership.tenants[0]
      : membership.tenants
    : null;
  return tenant?.slug ?? null;
}

export async function workspaceForRootRedirect(): Promise<
  | { ok: true; slug: string; tenantId: string }
  | { ok: false; status: 401 | 409 | 500; error: string }
> {
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return { ok: false, status: 401, error: "unauthenticated" };
  }

  const admin = supabaseAdmin();
  const cookieStore = await cookies();
  const requestedTenantId =
    cookieStore.get(ACTIVE_WORKSPACE_COOKIE)?.value ?? null;

  if (requestedTenantId) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("tenant_id, tenants:tenant_id (slug)")
      .eq("user_id", user.id)
      .eq("tenant_id", requestedTenantId)
      .maybeSingle();
    if (error) {
      return { ok: false, status: 500, error: error.message };
    }
    const tenant = data
      ? Array.isArray(data.tenants)
        ? data.tenants[0]
        : data.tenants
      : null;
    if (data && tenant?.slug) {
      await rememberActiveWorkspaceForUser(user.id, data.tenant_id, user.user_metadata);
      return { ok: true, slug: tenant.slug, tenantId: data.tenant_id };
    }
  }

  const preferredTenantId = lastActiveWorkspaceId(user.user_metadata);
  if (preferredTenantId) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("tenant_id, tenants:tenant_id (slug)")
      .eq("user_id", user.id)
      .eq("tenant_id", preferredTenantId)
      .maybeSingle();
    if (error) {
      return { ok: false, status: 500, error: error.message };
    }
    const tenant = data
      ? Array.isArray(data.tenants)
        ? data.tenants[0]
        : data.tenants
      : null;
    if (data && tenant?.slug) {
      try {
        cookieStore.set(
          ACTIVE_WORKSPACE_COOKIE,
          data.tenant_id,
          ACTIVE_WORKSPACE_COOKIE_OPTIONS,
        );
      } catch {
        // Server Component context where Next refuses cookie writes.
      }
      return { ok: true, slug: tenant.slug, tenantId: data.tenant_id };
    }
  }

  const { data: fallback, error: fallbackError } = await admin
    .from("tenant_members")
    .select("tenant_id, created_at, tenants:tenant_id (slug)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (fallbackError) {
    return { ok: false, status: 500, error: fallbackError.message };
  }
  const tenant = fallback
    ? Array.isArray(fallback.tenants)
      ? fallback.tenants[0]
      : fallback.tenants
    : null;
  if (!fallback || !tenant?.slug) {
    return { ok: false, status: 409, error: "no workspace" };
  }

  await rememberActiveWorkspaceForUser(user.id, fallback.tenant_id, user.user_metadata);
  return { ok: true, slug: tenant.slug, tenantId: fallback.tenant_id };
}

async function tenantFromMembership({
  admin,
  userId,
  userEmail,
  membership,
  logPrefix,
}: {
  admin: ReturnType<typeof supabaseAdmin>;
  userId: string;
  userEmail: string | null;
  membership: TenantMembership;
  logPrefix: string;
}): Promise<CurrentTenantResult> {
  const { data: tenant, error: tenantError } = await admin
    .from("tenants")
    .select(
      `id, slug, name,
       workspace_runtimes (
         runtime_provider, provider_runtime_id, runtime_url, status
       )`,
    )
    .eq("id", membership.tenant_id)
    .maybeSingle();
  if (tenantError) {
    console.error(`${logPrefix} tenants lookup failed`, tenantError);
    return { ok: false, status: 500, error: tenantError.message };
  }
  if (!tenant) {
    return { ok: false, status: 500, error: "tenant row missing" };
  }
  const runtime = Array.isArray(tenant.workspace_runtimes)
    ? tenant.workspace_runtimes[0] ?? null
    : tenant.workspace_runtimes;
  if (!runtime) {
    return { ok: false, status: 409, error: "agent computer is not provisioned" };
  }
  if (runtime.status !== "active") {
    return {
      ok: false,
      status: 409,
      error: `runtime is not active (status=${runtime.status})`,
    };
  }

  return {
    ok: true,
    userId,
    userEmail,
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantName: tenant.name ?? tenant.slug,
    runtimeId: runtime.provider_runtime_id ?? null,
    runtimeUrl: runtime.runtime_url ?? null,
    role: membership.role,
  };
}

/**
 * Persist a new active workspace selection in the request's cookies.
 *
 * Caller is responsible for verifying the user is a member of `tenantId`
 * before calling this — typically via `requireTenantMember()`.
 */
export async function setActiveWorkspaceCookie(tenantId: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(
    ACTIVE_WORKSPACE_COOKIE,
    tenantId,
    ACTIVE_WORKSPACE_COOKIE_OPTIONS,
  );
}

export async function trySetActiveWorkspaceCookie(
  tenantId: string,
  options: { userId?: string | null; userMetadata?: unknown } = {},
): Promise<void> {
  try {
    await setActiveWorkspaceCookie(tenantId);
  } catch {
    // Server Component contexts can refuse cookie writes. Route handlers
    // and server actions will persist the last-workspace hint when possible.
  }
  if (options.userId) {
    await rememberActiveWorkspaceForUser(
      options.userId,
      tenantId,
      options.userMetadata,
    );
  }
}

export async function rememberActiveWorkspaceForUser(
  userId: string,
  tenantId: string,
  userMetadata?: unknown,
): Promise<void> {
  try {
    const admin = supabaseAdmin();
    let metadata = metadataRecord(userMetadata);
    if (metadata[LAST_ACTIVE_WORKSPACE_METADATA_KEY] === tenantId) return;

    const { data } = await admin.auth.admin.getUserById(userId);
    metadata = metadataRecord(data.user?.user_metadata);
    if (metadata[LAST_ACTIVE_WORKSPACE_METADATA_KEY] === tenantId) return;

    await admin.auth.admin.updateUserById(userId, {
      user_metadata: {
        ...metadata,
        [LAST_ACTIVE_WORKSPACE_METADATA_KEY]: tenantId,
      },
    });
  } catch (err) {
    console.warn("[current-tenant] failed to persist last active agent computer", err);
  }
}

function lastActiveWorkspaceId(metadata: unknown): string | null {
  const value = metadataRecord(metadata)[LAST_ACTIVE_WORKSPACE_METADATA_KEY];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function metadataRecord(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? { ...(metadata as Record<string, unknown>) }
    : {};
}

/**
 * Clear the active workspace cookie. Useful for sign-out and for forcing
 * the next request to re-pick a default membership (e.g. after a user
 * leaves their currently-active workspace).
 */
export async function clearActiveWorkspaceCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(ACTIVE_WORKSPACE_COOKIE);
}
