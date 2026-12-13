import { NextResponse, type NextRequest } from "next/server";

import { ensureMemberAgents } from "@/lib/agents/member-agents";
import { syncAgentProjectMembership } from "@/lib/api/project-membership";
import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import { normalizeLocale } from "@/lib/i18n/locales";
import { projectManagerSlug } from "@/lib/mastra/agent-slugs";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Resolve the caller's Project Manager for a "create with agent" chat handoff:
 * return the agent's identity and make sure it can actually work inside this
 * Project when the conversation starts.
 *
 * Project/Table tools attach to an agent through Project *membership* (the
 * runtime auto-attaches `PROJECT_MEMBER_WRITE_TOOLS` per contributor/owner
 * membership), so a Project Manager that isn't a member of THIS Project could
 * chat about the table but never create it. This route closes that gap before
 * the client deep-links into chat.
 *
 * Access is `write`, not `manage` like the general members route: the only
 * membership this can grant is the caller's OWN Project Manager as a
 * contributor — an agent acting on behalf of a user who already holds write
 * access — never an arbitrary agent or role.
 */
export async function POST(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "write");
  if (!resolved.ok) return resolved.response;
  const { tenantId, userId } = resolved.access;

  const slug = projectManagerSlug(userId);
  const admin = supabaseAdmin();

  let agent = await findAgent(tenantId, slug);
  // The slug is made from this member's id, but a manager handed to someone
  // else keeps it: adding it here would put another person's private agent in
  // this Project without them.
  if (agent && agent.ownerUserId && agent.ownerUserId !== userId) {
    return NextResponse.json(
      { error: "Your Project Manager was handed over to someone else, so it can't be added to this Project." },
      { status: 409, headers: NO_STORE },
    );
  }
  if (!agent) {
    // A member of an older workspace may predate the per-member agent pair.
    // `ensureMemberAgents` is idempotent, so seed it on demand (in the
    // member's own locale) instead of dead-ending the handoff.
    const { data } = await admin.auth.admin.getUserById(userId);
    const locale = normalizeLocale(data?.user?.user_metadata?.locale);
    try {
      await ensureMemberAgents(tenantId, userId, locale);
    } catch (err) {
      return NextResponse.json(
        { error: `could not seed the Project Manager: ${(err as Error).message}` },
        { status: 502, headers: NO_STORE },
      );
    }
    agent = await findAgent(tenantId, slug);
    if (!agent || (agent.ownerUserId && agent.ownerUserId !== userId)) {
      return NextResponse.json(
        { error: "Project Manager agent not found" },
        { status: 404, headers: NO_STORE },
      );
    }
  }

  const { data: membership, error: membershipError } = await admin
    .from("project_members")
    .select("id, role")
    .eq("tenant_id", tenantId)
    .eq("project_id", id)
    .eq("member_kind", "agent")
    .eq("agent_slug", slug)
    .maybeSingle();
  if (membershipError) {
    return NextResponse.json({ error: membershipError.message }, { status: 500, headers: NO_STORE });
  }

  if (!membership) {
    const { error } = await admin.from("project_members").insert({
      tenant_id: tenantId,
      project_id: id,
      member_kind: "agent",
      user_id: null,
      agent_slug: slug,
      role: "contributor",
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  } else if (membership.role === "viewer") {
    // A viewer membership only attaches the read tools — lift it to
    // contributor so `table_create` is available. An owner row is left alone.
    const { error } = await admin
      .from("project_members")
      .update({ role: "contributor" })
      .eq("id", membership.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  // Push the membership snapshot to the runtime now — the user lands in chat
  // right after this response, so the tools must be attached before the first
  // turn, not on the next boot-time refresh.
  await syncAgentProjectMembership(tenantId, [slug]);

  return NextResponse.json(
    { agent: { slug: agent.slug, name: agent.name } },
    { status: membership ? 200 : 201, headers: NO_STORE },
  );
}

async function findAgent(
  tenantId: string,
  slug: string,
): Promise<{ slug: string; name: string; ownerUserId: string | null } | null> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("slug, name, status, owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .neq("status", "deleted")
    .maybeSingle();
  // A failed lookup is not "no agent": that path seeds one under this slug.
  if (error) throw new Error(`could not look up ${slug}: ${error.message}`);
  return data
    ? { slug: data.slug as string, name: data.name as string, ownerUserId: (data.owner_user_id as string | null) ?? null }
    : null;
}
