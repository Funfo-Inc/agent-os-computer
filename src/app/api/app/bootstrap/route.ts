import { NextResponse, type NextRequest } from "next/server";

import { navModules, type ModuleId } from "@/components/shell/navigation";
import {
  currentTenantBySlug,
  trySetActiveWorkspaceCookie,
  workspaceForRootRedirect,
} from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { canCreateWorkspace } from "@/lib/workspace-creation";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const LEGACY_MODULE_IDS = new Set<ModuleId>(navModules.map((module) => module.id));

export async function GET(request: NextRequest) {
  const requestedSlug =
    request.nextUrl.searchParams.get("workspaceSlug")?.trim().toLowerCase() ??
    "";
  const requestedPath =
    request.nextUrl.searchParams.get("path")?.replace(/^\/+/, "") ?? "";

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();

  if (!user) {
    return NextResponse.json(
      {
        authenticated: false,
        redirectTo: loginRedirect(request),
      },
      { status: 401, headers: NO_STORE },
    );
  }

  if (requestedSlug && LEGACY_MODULE_IDS.has(requestedSlug as ModuleId)) {
    const workspace = await workspaceForRootRedirect();
    return NextResponse.json(
      {
        authenticated: true,
        redirectTo: workspace.ok
          ? `/${workspace.slug}/${[requestedSlug, requestedPath].filter(Boolean).join("/")}`
          : "/app",
      },
      { headers: NO_STORE },
    );
  }

  const workspace = requestedSlug
    ? await currentTenantBySlug(requestedSlug)
    : await workspaceForRootRedirect();

  if (!workspace.ok) {
    const fallback = await workspaceForRootRedirect();
    const pendingInvitations = await pendingInvitationCount(user.email);
    return NextResponse.json(
      {
        authenticated: true,
        user: userPayload(user),
        workspace: null,
        needsUsername: needsUsername(user.user_metadata),
        needsOnboarding: !fallback.ok && fallback.status === 409,
        canCreateWorkspace: canCreateWorkspace(user.email),
        pendingInvitationCount: pendingInvitations,
        unreadInboxCount: pendingInvitations,
        redirectTo: fallback.ok
          ? `/${fallback.slug}`
          : fallback.status === 401
            ? loginRedirect(request)
            : "/app",
        error: workspace.error,
      },
      { headers: NO_STORE },
    );
  }

  await trySetActiveWorkspaceCookie(workspace.tenantId, {
    userId: user.id,
    userMetadata: user.user_metadata,
  });

  const membershipCount = await userMembershipCount(sb);
  const pendingInvitations = await pendingInvitationCount(user.email);
  const unreadInboxNotifications = await unreadInboxNotificationCount(
    workspace.tenantId,
    user.id,
  );

  const resolvedWorkspace = workspacePayload(workspace);
  const canonicalPath = requestedSlug
    ? null
    : `/${resolvedWorkspace?.slug ?? ""}${requestedPath ? `/${requestedPath}` : ""}`;

  return NextResponse.json(
    {
      authenticated: true,
      user: userPayload(user),
      workspace: resolvedWorkspace,
      needsUsername: needsUsername(user.user_metadata),
      needsOnboarding: membershipCount === 0,
      canCreateWorkspace: canCreateWorkspace(user.email),
      pendingInvitationCount: pendingInvitations,
      unreadInboxCount: pendingInvitations + unreadInboxNotifications,
      redirectTo: canonicalPath,
    },
    { headers: NO_STORE },
  );
}

function loginRedirect(request: NextRequest): string {
  const next = request.nextUrl.searchParams.get("next");
  return next && next.startsWith("/")
    ? `/login?next=${encodeURIComponent(next)}`
    : "/login";
}

function userPayload(user: { email?: string | null; user_metadata?: unknown }) {
  const metadata =
    user.user_metadata && typeof user.user_metadata === "object"
      ? user.user_metadata
      : {};
  return {
    email: user.email ?? null,
    locale: normalizeLocale((metadata as { locale?: unknown }).locale),
  };
}

function workspacePayload(
  workspace:
    | Awaited<ReturnType<typeof currentTenantBySlug>>
    | Awaited<ReturnType<typeof workspaceForRootRedirect>>,
) {
  if (!workspace.ok) return null;
  if ("tenantSlug" in workspace) {
    return {
      tenantId: workspace.tenantId,
      slug: workspace.tenantSlug,
      name: workspace.tenantName,
      role: workspace.role,
    };
  }
  return {
    tenantId: workspace.tenantId,
    slug: workspace.slug,
    name: workspace.slug,
    role: null,
  };
}

function needsUsername(metadata: unknown): boolean {
  return !(
    metadata &&
    typeof metadata === "object" &&
    typeof (metadata as { username?: unknown }).username === "string" &&
    (metadata as { username: string }).username.trim().length > 0
  );
}

async function userMembershipCount(
  sb: Awaited<ReturnType<typeof supabaseServer>>,
): Promise<number> {
  const { count, error } = await sb
    .from("tenant_members")
    .select("tenant_id", { count: "exact", head: true });
  return error ? 0 : count ?? 0;
}

async function pendingInvitationCount(email?: string | null): Promise<number> {
  if (!email) return 0;
  const { count } = await supabaseAdmin()
    .from("tenant_invitations")
    .select("id", { count: "exact", head: true })
    .eq("email", email.toLowerCase())
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString());
  return count ?? 0;
}

async function unreadInboxNotificationCount(
  tenantId: string,
  userId: string,
): Promise<number> {
  const { count } = await supabaseAdmin()
    .from("inbox_notifications")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .is("read_at", null)
    .is("dismissed_at", null);
  return count ?? 0;
}
