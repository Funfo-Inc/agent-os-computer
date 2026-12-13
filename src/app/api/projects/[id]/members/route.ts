import { NextResponse, type NextRequest } from "next/server";

import { canRunAgentBySlug } from "@/lib/agents/run-access";
import { syncAgentProjectMembership } from "@/lib/api/project-membership";
import { NO_STORE, type ProjectRole, resolveProjectAccess } from "@/lib/api/projects";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { ProjectMemberRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };
const ROLES = new Set(["viewer", "contributor", "owner"]);

export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const { data, error } = await supabaseAdmin()
    .from("project_members")
    .select("*")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });

  const members = (data ?? []) as ProjectMemberRow[];
  const agents = await agentProfiles(
    resolved.access.tenantId,
    members.filter((m) => m.member_kind === "agent").map((m) => m.agent_slug),
  );
  // One profile lookup covers the human members AND the owners of the agent
  // members: an agent row names whose it is, and the owner is usually — but
  // not always — already on the project.
  const people = await userProfiles([
    ...members.filter((m) => m.member_kind === "user").map((m) => m.user_id),
    ...[...agents.values()].map((agent) => agent.ownerUserId),
  ]);

  // Each row carries the identity the UI renders: a display name, the secondary
  // line that disambiguates it (email / slug), and an avatar. Agents used to
  // surface their raw slug as the name, which is neither what they're called in
  // chat nor recognizable to whoever is managing the project — and now also
  // say whose they are, since a seeded roster gives every member identically
  // named agents.
  const decorated = members.map((m) => {
    if (m.member_kind === "user") {
      const person = people.get(m.user_id ?? "");
      return {
        ...m,
        label: person?.name ?? person?.email ?? "Unknown user",
        // Only when it isn't already the headline, so the row never says it twice.
        sublabel: person?.name ? person.email : null,
        avatar_url: person?.avatarUrl ?? null,
        missing: false,
      };
    }
    const agent = agents.get(m.agent_slug ?? "");
    const ownerId = agent?.ownerUserId ?? null;
    const owner = ownerId ? people.get(ownerId) : undefined;
    return {
      ...m,
      label: agent?.name || m.agent_slug,
      sublabel: m.agent_slug,
      avatar_url: null,
      // A membership row outlives the agent it points at (deleted, or never
      // created). Say so, rather than rendering a dead row as a live member.
      missing: !agent,
      owner: ownerId
        ? { userId: ownerId, name: owner?.name ?? null, avatarUrl: owner?.avatarUrl ?? null }
        : null,
      shared: agent?.shared ?? false,
    };
  });
  return NextResponse.json({ members: decorated }, { headers: NO_STORE });
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const memberKind = body.member_kind;
  const role = body.role;
  if (memberKind !== "user" && memberKind !== "agent") {
    return NextResponse.json({ error: "member_kind must be 'user' or 'agent'" }, { status: 400, headers: NO_STORE });
  }
  if (typeof role !== "string" || !ROLES.has(role)) {
    return NextResponse.json({ error: "role must be viewer, contributor, or owner" }, { status: 400, headers: NO_STORE });
  }
  const userId = memberKind === "user" ? asString(body.user_id) : null;
  const agentSlug = memberKind === "agent" ? asString(body.agent_slug) : null;
  if (memberKind === "user" && !userId) {
    return NextResponse.json({ error: "user_id is required" }, { status: 400, headers: NO_STORE });
  }
  if (memberKind === "agent" && !agentSlug) {
    return NextResponse.json({ error: "agent_slug is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  // Who is being added comes from the request. A person must be a member of
  // this agent computer: any account id was accepted, and the member list then
  // showed that account's name, email and picture. An agent must be one the
  // caller may run: adding someone's private agent changes what that agent is
  // given in this Project.
  if (memberKind === "user") {
    const { data: member } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", resolved.access.tenantId)
      .eq("user_id", userId as string)
      .maybeSingle();
    if (!member) {
      return NextResponse.json(
        { error: "That person is not a member of this agent computer." },
        { status: 400, headers: NO_STORE },
      );
    }
  } else if (
    !(await canRunAgentBySlug(
      resolved.access.tenantId,
      agentSlug as string,
      resolved.access.userId,
      resolved.access.tenantRole,
    ))
  ) {
    return NextResponse.json(
      { error: "You don't have access to run this agent, so it can't be added." },
      { status: 403, headers: NO_STORE },
    );
  }
  // Add-or-update: the (project, kind, key) identity is unique, so re-adding an
  // existing member just changes their role.
  const identity = admin
    .from("project_members")
    .select("id")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .eq("member_kind", memberKind);
  const { data: existing } = await (memberKind === "user"
    ? identity.eq("user_id", userId as string)
    : identity.eq("agent_slug", agentSlug as string)
  ).maybeSingle();

  if (existing) {
    const { error } = await admin.from("project_members").update({ role: role as ProjectRole }).eq("id", existing.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  } else {
    const { error } = await admin.from("project_members").insert({
      tenant_id: resolved.access.tenantId,
      project_id: id,
      member_kind: memberKind,
      user_id: userId,
      agent_slug: agentSlug,
      role: role as ProjectRole,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  if (agentSlug) await syncAgentProjectMembership(resolved.access.tenantId, [agentSlug]);
  return NextResponse.json({ ok: true }, { status: existing ? 200 : 201, headers: NO_STORE });
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;

  const memberKind = request.nextUrl.searchParams.get("member_kind");
  const userId = request.nextUrl.searchParams.get("user_id");
  const agentSlug = request.nextUrl.searchParams.get("agent_slug");
  if (memberKind !== "user" && memberKind !== "agent") {
    return NextResponse.json({ error: "member_kind must be 'user' or 'agent'" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const query = admin
    .from("project_members")
    .delete()
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .eq("member_kind", memberKind);
  const { error } =
    memberKind === "user"
      ? await query.eq("user_id", userId ?? "")
      : await query.eq("agent_slug", agentSlug ?? "");
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });

  if (memberKind === "agent" && agentSlug) {
    await syncAgentProjectMembership(resolved.access.tenantId, [agentSlug]);
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

type PersonProfile = { name: string | null; email: string | null; avatarUrl: string | null };

/** Display identity per member user id. Mirrors the metadata precedence used by
 * the mention directory and the people picker, so one person reads the same on
 * every Projects surface. */
async function userProfiles(userIds: (string | null)[]): Promise<Map<string, PersonProfile>> {
  const admin = supabaseAdmin();
  const ids = [...new Set(userIds.filter((v): v is string => !!v))];
  const profiles = new Map<string, PersonProfile>();
  await Promise.all(
    ids.map(async (uid) => {
      const { data } = await admin.auth.admin.getUserById(uid);
      const user = data?.user;
      if (!user) return;
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      profiles.set(uid, {
        name:
          stringOrNull(meta.username) ?? stringOrNull(meta.full_name) ?? stringOrNull(meta.name),
        email: user.email ?? null,
        avatarUrl: stringOrNull(meta.avatar_url) ?? stringOrNull(meta.picture),
      });
    }),
  );
  return profiles;
}

type AgentProfile = {
  name: string;
  ownerUserId: string | null;
  /** `run_visibility` other than `private`: the workspace can run it. */
  shared: boolean;
};

/** Display name and ownership per member agent slug. A deleted agent is
 * reported as absent so the row can be flagged rather than silently rendered
 * as a member. */
async function agentProfiles(
  tenantId: string,
  slugs: (string | null)[],
): Promise<Map<string, AgentProfile>> {
  const list = [...new Set(slugs.filter((v): v is string => !!v))];
  if (list.length === 0) return new Map();
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("slug, name, status, owner_user_id, run_visibility")
    .eq("tenant_id", tenantId)
    .in("slug", list);
  const profiles = new Map<string, AgentProfile>();
  for (const row of (data ?? []) as {
    slug: string;
    name: string;
    status: string;
    owner_user_id: string | null;
    run_visibility: string | null;
  }[]) {
    if (row.status === "deleted") continue;
    profiles.set(row.slug, {
      name: row.name,
      ownerUserId: row.owner_user_id,
      shared: (row.run_visibility ?? "public") !== "private",
    });
  }
  return profiles;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
