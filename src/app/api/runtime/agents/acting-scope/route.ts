import { NextResponse, type NextRequest } from "next/server";

import {
  canEditAgentSync,
  DEFAULT_AGENT_GRANT_ROLE,
  isAgentGrantRole,
  type AgentGrantRole,
} from "@/lib/agents/edit-access";
import { canReadAgentConfig } from "@/lib/agents/read-access";
import type { TenantRole } from "@/lib/agents/run-access";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

type AgentGrant = { userId: string; role: AgentGrantRole };

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agents/acting-scope
 *
 * Runtime-only callback: the agent-admin tools (`agent_update` / `agent_get` /
 * `agent_list`) resolve what the ACTING USER may touch before mutating or
 * reading agent configs. The runtime editor store has no ownership or role
 * data (`owner_user_id` / `run_visibility` / `tenant_members` /
 * `agent_members` are control-plane-only), so the runtime asks here and
 * enforces the answer tool-side. Gateway secret authenticates the runtime; the
 * acting user id comes from the chat request context.
 *
 * One rule for every role: an agent is readable when the caller owns it, holds
 * an `agent_members` grant on it, it is shared (public, or 管理者 for
 * owners/admins), or its owner shared the blueprint (`cloneable`); editable
 * per `canEditAgentSync`. A tenant role never opens another member's private
 * agent — its prompt and connections are that member's.
 *
 * Owners/admins still receive `all: true`, because the runtime's
 * agent-computer-wide reports (`agent_report`, `volume_report`,
 * `security_report`) key off it, with the exceptions listed:
 *   - `uneditableSlugs` — agents they may not rewrite (runtime ≥ the #205
 *     carve-out honors it).
 *   - `unreadableSlugs` — other members' private agents they may not inspect
 *     at all (runtime ≥ 0.177.0 honors it; older images still read them from
 *     chat until the fleet updates — every control-plane surface is already
 *     closed).
 * Members get `all: false` with explicit `editableSlugs` / `readableSlugs`.
 *
 * Besides the slug scopes, the response carries per-agent ownership metadata
 * (`agents`) for every agent the caller may read, so the tools can tell the
 * model WHO owns each agent and whether it is workspace-public — not just
 * silently filter. Owners/admins also get it for the agents they can't read:
 * the runtime lists those as name, owner and model only, because their model
 * is the one thing an admin may still change (`canChangeAgentModelSync`).
 * Grant lists ride along only where the caller manages them (owners/admins:
 * every readable agent; members: their own).
 *
 * Body: { tenantId, actingUserId }
 * 200:  { role, all, editableSlugs, readableSlugs, uneditableSlugs?, unreadableSlugs?,
 *         agents: [{ slug, ownerUserId, ownerName, runVisibility, owned, granted }] }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const actingUserId = stringValue(body.actingUserId);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!actingUserId) {
    return NextResponse.json({ error: "actingUserId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  const { data: memberRow, error: memberError } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId)
    .maybeSingle();
  if (memberError) {
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }

  const role = (memberRow?.role as string | undefined) ?? null;
  if (!role) {
    return NextResponse.json(
      { role: null, all: false, editableSlugs: [], readableSlugs: [], agents: [] },
      { headers: NO_STORE },
    );
  }

  const { data: agents, error: agentsError } = await admin
    .from("agents")
    .select("id, slug, owner_user_id, run_visibility, cloneable")
    .eq("tenant_id", tenantId);
  if (agentsError) {
    return NextResponse.json({ error: agentsError.message }, { status: 500, headers: NO_STORE });
  }
  const rows = (agents ?? []).filter((agent) => Boolean(agent.slug));

  const { data: grants, error: grantsError } = await admin
    .from("agent_members")
    .select("agent_id, role")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId);
  if (grantsError) {
    return NextResponse.json({ error: grantsError.message }, { status: 500, headers: NO_STORE });
  }
  const grantedAgentIds = new Set((grants ?? []).map((row) => row.agent_id));
  const editorAgentIds = new Set(
    (grants ?? []).filter((row) => row.role === "editor").map((row) => row.agent_id),
  );

  const tenantRole = role as TenantRole;
  const isAdmin = tenantRole === "owner" || tenantRole === "admin";
  const readable = rows.filter((agent) =>
    canReadAgentConfig(agent, actingUserId, grantedAgentIds, tenantRole),
  );
  const readableIds = new Set(readable.map((agent) => agent.id as string));
  const editableSlugs = rows
    .filter((agent) => canEditAgentSync(agent, actingUserId, editorAgentIds, tenantRole))
    .map((agent) => agent.slug as string);
  const readableSlugs = readable.map((agent) => agent.slug as string);

  const grantListIds = readable
    .filter((agent) => isAdmin || agent.owner_user_id === actingUserId)
    .map((agent) => agent.id as string);
  const grantsByAgent = await grantsForAgents(admin, tenantId, grantListIds);
  if (grantsByAgent instanceof NextResponse) return grantsByAgent;
  const grantListIdSet = new Set(grantListIds);

  const scopeAgents = await withOwnerNames(
    admin,
    (isAdmin ? rows : readable).map((agent) => ({
      slug: agent.slug as string,
      ownerUserId: agent.owner_user_id ?? null,
      runVisibility: agent.run_visibility ?? "public",
      owned: agent.owner_user_id === actingUserId,
      granted: grantedAgentIds.has(agent.id),
      ...(grantListIdSet.has(agent.id as string)
        ? {
            grantedUserIds: (grantsByAgent.get(agent.id as string) ?? []).map(
              (grant) => grant.userId,
            ),
          }
        : {}),
    })),
  );

  if (isAdmin) {
    const editable = new Set(editableSlugs);
    return NextResponse.json(
      {
        role,
        all: true,
        editableSlugs,
        readableSlugs,
        uneditableSlugs: rows
          .map((agent) => agent.slug as string)
          .filter((slug) => !editable.has(slug)),
        unreadableSlugs: rows
          .filter((agent) => !readableIds.has(agent.id as string))
          .map((agent) => agent.slug as string),
        agents: scopeAgents,
      },
      { headers: NO_STORE },
    );
  }

  return NextResponse.json(
    { role, all: false, editableSlugs, readableSlugs, agents: scopeAgents },
    { headers: NO_STORE },
  );
}

type AgentScopeEntry = {
  slug: string;
  ownerUserId: string | null;
  runVisibility: string;
  owned: boolean;
  granted: boolean;
  /** Explicit agent_members grants — only present for agents the CALLER may
   * manage (owners/admins: every agent they may read; members: their own), so
   * a member never reads another owner's grant list. */
  grantedUserIds?: string[];
};

/**
 * Hydrate each entry with the owner's human-readable name (same fallback chain
 * as the members endpoint: username → full_name → name → email). One
 * getUserById per DISTINCT owner; lookup failures degrade to a null name.
 */
async function withOwnerNames(
  admin: ReturnType<typeof supabaseAdmin>,
  entries: AgentScopeEntry[],
): Promise<
  Array<
    AgentScopeEntry & {
      ownerName: string | null;
      grantedMembers?: Array<{ userId: string; name: string | null }>;
    }
  >
> {
  const ownerIds = [
    ...new Set(
      entries
        .flatMap((e) => [e.ownerUserId, ...(e.grantedUserIds ?? [])])
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const names = new Map<string, string | null>();
  await Promise.all(
    ownerIds.map(async (userId) => {
      try {
        const { data } = await admin.auth.admin.getUserById(userId);
        const user = data?.user;
        if (!user) {
          names.set(userId, null);
          return;
        }
        const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
        names.set(
          userId,
          (typeof meta.username === "string" ? meta.username : null) ??
            (typeof meta.full_name === "string" ? meta.full_name : null) ??
            (typeof meta.name === "string" ? meta.name : null) ??
            user.email ??
            null,
        );
      } catch {
        names.set(userId, null);
      }
    }),
  );
  return entries.map((entry) => ({
    ...entry,
    ownerName: entry.ownerUserId ? (names.get(entry.ownerUserId) ?? null) : null,
    ...(entry.grantedUserIds
      ? {
          grantedMembers: entry.grantedUserIds.map((userId) => ({
            userId,
            name: names.get(userId) ?? null,
          })),
        }
      : {}),
  }));
}

/** agent_id → its grants (user id + what the grant confers). Empty map for []. */
async function grantsForAgents(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  agentIds: string[],
): Promise<Map<string, AgentGrant[]> | NextResponse> {
  const byAgent = new Map<string, AgentGrant[]>();
  if (agentIds.length === 0) return byAgent;
  const { data, error } = await admin
    .from("agent_members")
    .select("agent_id, user_id, role")
    .eq("tenant_id", tenantId)
    .in("agent_id", agentIds);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  for (const row of data ?? []) {
    const list = byAgent.get(row.agent_id as string) ?? [];
    list.push({
      userId: row.user_id as string,
      role: isAgentGrantRole(row.role) ? row.role : DEFAULT_AGENT_GRANT_ROLE,
    });
    byAgent.set(row.agent_id as string, list);
  }
  return byAgent;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
