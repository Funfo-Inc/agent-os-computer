import { NextResponse } from "next/server";
import { ensureMemberAgents } from "@/lib/agents/member-agents";
import { normalizeLocale } from "@/lib/i18n/locales";
import { NO_STORE, projectCapabilitiesForUser } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, runtimeProjectError } from "@/lib/api/runtime-agent-auth";
import { currentSetup, resolveDashboardSetup, writableSetupProject } from "@/lib/api/specialist-setup";
import { projectManagerSlug } from "@/lib/mastra/agent-slugs";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const auth = await authorizeRuntimeActingUser(request, body);
  if (!auth.ok) return auth.response;
  const { tenantId, actingUserId, agentSlug, tenantRole } = auth.actor;
  const { action, projectId, revision } = body;
  const manager = projectManagerSlug(actingUserId);
  const db = supabaseAdmin();
  // The slug is made from the caller's id, but a Project Manager handed to
  // someone else keeps it: theirs now, neither the caller's to set up with nor
  // one to name as the caller's manager.
  const managerRow = await db
    .from("agents")
    .select("id, owner_user_id, status")
    .eq("tenant_id", tenantId)
    .eq("slug", manager)
    .maybeSingle();
  if (managerRow.error) return runtimeProjectError(managerRow.error.message, 500);
  const managerOwner = managerRow.data?.status === "deleted" ? null : managerRow.data?.owner_user_id;
  if (managerOwner && managerOwner !== actingUserId) {
    return runtimeProjectError("Your Project Manager was handed over to someone else, so setup can't use it.", 403);
  }
  const preparing = action === "prepare" || action === "publish";
  if (preparing && agentSlug !== manager)
    return runtimeProjectError("Your Project Manager is required for setup.", 403);
  const slug = preparing ? body.specialist : agentSlug;
  if (typeof slug !== "string") return runtimeProjectError("Missing specialist", 400);
  const specialist = await resolveDashboardSetup(tenantId, actingUserId, tenantRole, slug);
  if (!specialist) return runtimeProjectError("Specialist unavailable", 403);
  const { agentId, namespace, page } = specialist;
  // Paid measurement authorization belongs to the AI visibility workflow.
  if (action === "measure" && specialist.templateId !== "ai-visibility")
    return runtimeProjectError("Measurements are unavailable for this specialist.", 403);
  if (action === "status" || action === "measure") {
    if (action === "status") {
      if (!managerRow.data) {
        const member = await db.auth.admin.getUserById(actingUserId);
        await ensureMemberAgents(
          tenantId,
          actingUserId,
          normalizeLocale(member.data.user?.user_metadata?.locale),
          { createMissingOnly: true },
        );
      }
    }
    const binding = await currentSetup(tenantId, actingUserId, agentId, slug);
    if (
      action === "measure" &&
      (!binding?.canWrite || binding.projectId !== projectId || binding.revision !== revision)
    ) {
      return runtimeProjectError(
        "Project access or the tracking plan changed. Reopen setup before measuring.",
        403,
      );
    }
    return NextResponse.json({ manager, specialist: slug, namespace, page, binding }, { headers: NO_STORE });
  }
  if (!preparing || typeof projectId !== "string" || !/^[a-f0-9]{24}$/.test(revision ?? "")) {
    return runtimeProjectError("Invalid setup request", 400);
  }
  const access = await projectCapabilitiesForUser({ tenantId, userId: actingUserId, projectId });
  if (!access?.canManage || !(await writableSetupProject(tenantId, projectId, slug))) {
    return runtimeProjectError(
      "Choose an active Project the person owns and add the specialist as a contributor first.",
      403,
    );
  }
  if (action === "publish") {
    const { error } = await supabaseAdmin().from("specialist_setup_projects").upsert(
      {
        tenant_id: tenantId,
        user_id: actingUserId,
        agent_id: agentId,
        project_id: projectId,
        revision,
      },
      { onConflict: "tenant_id,user_id,agent_id" },
    );
    if (error) return runtimeProjectError(error.message, 500);
    const tenant = await supabaseAdmin().from("tenants").select("slug").eq("id", tenantId).single();
    if (tenant.error) return runtimeProjectError(tenant.error.message, 500);
    return NextResponse.json(
      {
        namespace,
        page,
        dashboard: `/${encodeURIComponent(tenant.data.slug)}/projects/${projectId}/pages/${page}`,
      },
      { headers: NO_STORE },
    );
  }
  return NextResponse.json({ namespace, page }, { headers: NO_STORE });
}
