import { redirect } from "next/navigation";

import { AppShellWithOnboarding } from "@/components/onboarding/app-shell-with-onboarding";
import { moduleIdFromSegment } from "@/components/shell/navigation";
import {
  trySetActiveWorkspaceCookie,
  workspaceForRootRedirect,
  workspaceMembershipBySlug,
  workspaceSlugForProject,
} from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import { memberOnboardingEnabled } from "@/lib/onboarding/entry";
import { projectIdFromWorkspacelessPath } from "@/lib/projects/project-link";
import { isPresenceEligibleAccount, memberPresenceEnabledFor } from "@/lib/presence/config";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { canCreateWorkspace } from "@/lib/workspace-creation";

export const dynamic = "force-dynamic";

export default async function WorkspaceAppPage({
  params,
}: {
  params: Promise<{ workspaceSlug: string; slug?: string[] }>;
}) {
  const { workspaceSlug, slug = [] } = await params;

  // A workspace-less module link (`/hq/home`, legacy `/chat/...`): resolve the
  // caller's workspace and re-root the path under it.
  if (moduleIdFromSegment(workspaceSlug)) {
    const path = [workspaceSlug, ...slug].join("/");
    // A project link (what agents hand out) belongs to the project's own agent
    // computer, not whichever one the caller was last active in.
    const projectId = projectIdFromWorkspacelessPath([workspaceSlug, ...slug]);
    const projectHome = projectId ? await workspaceSlugForProject(projectId) : null;
    if (projectHome) redirect(`/${projectHome}/${path}`);
    const workspace = await workspaceForRootRedirect();
    if (workspace.ok) {
      redirect(`/${workspace.slug}/${path}`);
    }
    redirect("/app");
  }

  // Gate on workspace *membership* only — not on runtime provisioning state.
  // Pre-destroy this page used `currentTenantBySlug()`, which 409s when
  // `workspace_runtimes` is missing or its status isn't `active`. After the
  // "Destroy agent computer" flow that row is deliberately gone (the workspace
  // exists but its runtime does not), and the 409 caused this page to
  // `redirect("/app")` while the app entry redirected right back to
  // `/${slug}` — an infinite ping-pong. The Runtime settings panel renders
  // its own empty-state for the absent-runtime case, so the shell should
  // load regardless of runtime status. API routes still enforce
  // `agent computer is not provisioned` via `currentTenant()` and return 409s the
  // client surfaces as in-place errors instead of redirects.
  const workspace = await workspaceMembershipBySlug(workspaceSlug);
  if (!workspace.ok) {
    const fallback = await workspaceForRootRedirect();
    if (fallback.ok && fallback.slug !== workspaceSlug) {
      redirect(`/${fallback.slug}`);
    }
    redirect("/app");
  }

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();

  await trySetActiveWorkspaceCookie(workspace.tenantId, {
    userId: user?.id,
    userMetadata: user?.user_metadata,
  });

  let needsOnboarding = false;
  let needsUsername = false;
  let mayCreateWorkspace = false;
  let pendingInvitationCount = 0;
  let showOwnerSetup = false;
  let locale = normalizeLocale(null);
  if (user) {
    const meta = user.user_metadata ?? {};
    locale = normalizeLocale(meta.locale);
    needsUsername = !(
      typeof meta.username === "string" && meta.username.trim().length > 0
    );

    const { count, error } = await sb
      .from("tenant_members")
      .select("tenant_id", { count: "exact", head: true });
    if (!error) needsOnboarding = (count ?? 0) === 0;

    // Show the owner setup wizard once per (user, agent computer), for the
    // owner only, and never alongside the zero-membership modal or the
    // username prompt. Completion is recorded on `user_metadata.onboarded_workspaces`
    // by POST /api/app/onboarding. Owners who finished the earlier welcome tour
    // are already in that list, so existing agent computers never see it.
    const onboardedWorkspaces = Array.isArray(meta.onboarded_workspaces)
      ? (meta.onboarded_workspaces as unknown[]).filter(
          (v): v is string => typeof v === "string",
        )
      : [];
    showOwnerSetup =
      !needsUsername &&
      !needsOnboarding &&
      workspace.role === "owner" &&
      !onboardedWorkspaces.includes(workspace.tenantId);

    if (user.email) {
      mayCreateWorkspace = canCreateWorkspace(user.email);
      const admin = supabaseAdmin();
      const { count } = await admin
        .from("tenant_invitations")
        .select("id", { count: "exact", head: true })
        .eq("email", user.email.toLowerCase())
        .eq("status", "pending")
        .gt("expires_at", new Date().toISOString());
      pendingInvitationCount = count ?? 0;
    }
  }

  // The tenant flag is stable for this render; account eligibility follows
  // live browser auth so another tab can sign out or switch accounts.
  const memberPresenceEnabled =
    memberPresenceEnabledFor({ tenantId: workspace.tenantId, tenantSlug: workspace.tenantSlug });

  return (
    <AppShellWithOnboarding
      needsOnboarding={needsOnboarding}
      needsUsername={needsUsername}
      email={user?.email ?? null}
      locale={locale}
      canCreateWorkspace={mayCreateWorkspace}
      pendingInvitationCount={pendingInvitationCount}
      showOwnerSetup={showOwnerSetup}
      memberOnboardingEnabled={memberOnboardingEnabled()}
      memberPresenceEnabled={memberPresenceEnabled}
      viewerUserId={user && isPresenceEligibleAccount(user) ? user.id : null}
      workspaceTenantId={workspace.tenantId}
    />
  );
}
