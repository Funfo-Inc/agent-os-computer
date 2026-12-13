import "server-only";

import { createHash } from "node:crypto";
import { canRunAgent, type TenantRole } from "@/lib/agents/run-access";
import { projectCapabilitiesForUser } from "@/lib/api/projects";
import { postWorkspaceFileRequest } from "@/lib/api/workspace-file-http";
import { sanitizeWorkspaceSegment } from "@/lib/api/workspace-file-paths";
import type { WorkspaceFileResponse } from "@/lib/api/workspace-file-read";
import { dashboardSetupOptions, setupChecklistProgress } from "@/lib/specialists/dashboard-setup";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import type { SetupChecklistStep } from "@/lib/specialists/types";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function resolveDashboardSetup(tenantId: string, userId: string, role: TenantRole, slug: string) {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, template_id, owner_user_id, run_visibility")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const template = data?.template_id ? getSpecialistTemplate(data.template_id) : null;
  const dashboard = dashboardSetupOptions(template?.setup);
  if (!data || !template || !dashboard) return null;
  if (
    !(await canRunAgent({
      agentId: data.id,
      tenantId,
      userId,
      callerRole: role,
      ownerUserId: data.owner_user_id,
      runVisibility: data.run_visibility,
    }))
  )
    return null;
  const key = createHash("sha256")
    .update(userId + "/" + data.id)
    .digest("hex")
    .slice(0, 16);
  const namespace = (dashboard.namespacePrefix ?? "setup") + "-" + key;
  return { agentId: data.id, templateId: template.slug, dashboard, namespace, page: `pages/${namespace}.md` };
}

export async function writableSetupProject(tenantId: string, projectId: string, agentSlug: string) {
  const db = supabaseAdmin();
  const [member, project] = await Promise.all([
    db
      .from("project_members")
      .select("role")
      .eq("tenant_id", tenantId)
      .eq("project_id", projectId)
      .eq("member_kind", "agent")
      .eq("agent_slug", agentSlug)
      .maybeSingle(),
    db
      .from("task_projects")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("id", projectId)
      .is("archived_at", null)
      .maybeSingle(),
  ]);
  if (member.error || project.error) throw new Error((member.error ?? project.error)!.message);
  return Boolean(project.data && member.data && ["contributor", "owner"].includes(member.data.role));
}

export async function currentSetup(tenantId: string, userId: string, agentId: string, slug: string) {
  const { data, error } = await supabaseAdmin()
    .from("specialist_setup_projects")
    .select("project_id, revision")
    .match({ tenant_id: tenantId, user_id: userId, agent_id: agentId })
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const [access, writable] = await Promise.all([
    projectCapabilitiesForUser({ tenantId, userId, projectId: data.project_id }),
    writableSetupProject(tenantId, data.project_id, slug),
  ]);
  return access?.canRead && writable
    ? { projectId: data.project_id, revision: data.revision, canWrite: access.canWrite }
    : null;
}

/** Called only for the member's verified setup session while their checklist is open. */
export async function readSetupChecklistProgress(
  tenant: { tenantId: string; userId: string; userEmail: string | null },
  slug: string,
  sessionId: string,
  steps: readonly SetupChecklistStep[],
) {
  const person = sanitizeWorkspaceSegment(tenant.userEmail ?? tenant.userId);
  const folder = `users/${person}/workspace/${sessionId}`;
  const file = await postWorkspaceFileRequest<WorkspaceFileResponse>(
    tenant.tenantId,
    slug,
    "read",
    { path: `${folder}/.todos.json`, confinedTo: folder },
    { passive: true, signal: AbortSignal.timeout(5000) },
  );
  if (file?.error === "file not found") return null;
  if (!file?.content || file.error || file.truncated) throw new Error("Setup checklist unavailable");
  return setupChecklistProgress(steps, JSON.parse(file.content));
}
