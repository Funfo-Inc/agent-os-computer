import { redirect } from "next/navigation";

import { AppShellWithOnboarding } from "@/components/onboarding/app-shell-with-onboarding";
import { workspaceForRootRedirect } from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { canCreateWorkspace } from "@/lib/workspace-creation";

export const dynamic = "force-dynamic";

export default async function AppEntryPage() {
  const workspace = await workspaceForRootRedirect();
  if (workspace.ok) {
    redirect(`/${workspace.slug}`);
  }

  if (workspace.status === 401) {
    redirect("/login?next=%2Fapp");
  }

  // Authenticated but has no workspace memberships. Render the onboarding
  // shell here so fresh accounts and users whose last workspace was deleted
  // can create or join a workspace without a redirect loop.
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    redirect("/login?next=%2Fapp");
  }

  const meta = user.user_metadata ?? {};
  const needsUsername = !(
    typeof meta.username === "string" && meta.username.trim().length > 0
  );

  let pendingInvitationCount = 0;
  if (user.email) {
    const admin = supabaseAdmin();
    const { count } = await admin
      .from("tenant_invitations")
      .select("id", { count: "exact", head: true })
      .eq("email", user.email.toLowerCase())
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString());
    pendingInvitationCount = count ?? 0;
  }

  return (
    <AppShellWithOnboarding
      needsOnboarding
      needsUsername={needsUsername}
      email={user.email ?? null}
      locale={normalizeLocale(meta.locale)}
      canCreateWorkspace={canCreateWorkspace(user.email)}
      pendingInvitationCount={pendingInvitationCount}
      showOwnerSetup={false}
      workspaceTenantId=""
    />
  );
}
