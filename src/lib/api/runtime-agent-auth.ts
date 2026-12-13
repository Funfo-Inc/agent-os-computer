import "server-only";

import { NextResponse } from "next/server";

import {
  grantsProjectNeed,
  NO_STORE,
  projectCapabilitiesForUser,
  type ProjectCapabilities,
} from "@/lib/api/projects";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Shared door for the runtime-initiated callbacks that act on a workspace
 * concept on a user's behalf — `/api/runtime/projects/*` (behind
 * `project_manage` / `project_member_*`) and `/api/runtime/tasks/*` (behind
 * `task_manage` and `task_assign`). See docs/architecture/projects.md §9.1.
 *
 * The trust model matches the other agent→control-plane tools (`member_list`,
 * `agent_share`): **the acting human's authority is the gate and the agent is
 * the conduit.** An agent can only reach as far as the user it is talking to
 * could reach through the UI, so a worker agent cannot quietly grant itself
 * access to a Project its operator does not administer, nor schedule a run of
 * an agent its operator cannot run. The calling agent's own membership is
 * deliberately NOT part of the check — the Leader is the workspace
 * administrator and must be able to manage Projects it was never added to,
 * exactly as it manages agents it does not own.
 *
 * Two layers, both fail closed:
 *  1. the per-tenant gateway secret proves the call came from that tenant's
 *     runtime;
 *  2. `actingUserId` must be a member of that tenant, and — for Project-scoped
 *     calls — hold the required read/write/manage capability on the Project.
 *     Ticket-scoped callers layer `canAccessTicket` (creator / assignee /
 *     workspace admin) on top of step 1 the same way.
 */

export type RuntimeProjectActor = {
  tenantId: string;
  actingUserId: string;
  /** Slug of the agent that invoked the tool; null when the runtime omitted it. */
  agentSlug: string | null;
  tenantRole: "owner" | "admin" | "member";
};

export type RuntimeProjectAuthResult =
  | { ok: true; actor: RuntimeProjectActor }
  | { ok: false; response: NextResponse };

export type RuntimeProjectAccessResult =
  | {
      ok: true;
      actor: RuntimeProjectActor;
      /** The validated `body.projectId`, so handlers don't re-parse it. */
      projectId: string;
      capabilities: ProjectCapabilities;
    }
  | { ok: false; response: NextResponse };

export function runtimeProjectError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Layer 1 + the tenant-membership half of layer 2: verify the gateway secret
 * and resolve the acting user's tenant role. Every `/api/runtime/projects/*`
 * handler starts here.
 */
export async function authorizeRuntimeActingUser(
  request: Request,
  body: Record<string, unknown> | null,
): Promise<RuntimeProjectAuthResult> {
  const tenantId = stringValue(body?.tenantId);
  const actingUserId = stringValue(body?.actingUserId);
  const agentSlug = stringValue(body?.agentSlug);

  if (!tenantId) return { ok: false, response: runtimeProjectError("tenantId is required", 400) };
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return { ok: false, response: runtimeProjectError("unauthorized", 401) };
  }
  if (!actingUserId) {
    return { ok: false, response: runtimeProjectError("actingUserId is required", 400) };
  }

  const { data: membership, error } = await supabaseAdmin()
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId)
    .maybeSingle();
  if (error) return { ok: false, response: runtimeProjectError(error.message, 500) };
  if (!membership) {
    return {
      ok: false,
      response: runtimeProjectError("actingUserId is not a member of this agent computer", 403),
    };
  }

  return {
    ok: true,
    actor: {
      tenantId,
      actingUserId,
      agentSlug,
      tenantRole: (membership.role ?? "member") as "owner" | "admin" | "member",
    },
  };
}

/**
 * Layer 1 + both halves of layer 2 for a Project-scoped call: everything
 * `authorizeRuntimeActingUser` does, plus the acting user's capability on
 * `body.projectId`.
 */
export async function authorizeRuntimeProjectAccess(
  request: Request,
  body: Record<string, unknown> | null,
  need: "read" | "write" | "manage",
): Promise<RuntimeProjectAccessResult> {
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized;

  const projectId = stringValue(body?.projectId);
  if (!projectId) {
    return { ok: false, response: runtimeProjectError("projectId is required", 400) };
  }

  let capabilities: ProjectCapabilities | null;
  try {
    capabilities = await projectCapabilitiesForUser({
      tenantId: authorized.actor.tenantId,
      userId: authorized.actor.actingUserId,
      projectId,
    });
  } catch (err) {
    return { ok: false, response: runtimeProjectError((err as Error).message, 500) };
  }
  if (!capabilities) {
    return { ok: false, response: runtimeProjectError("project not found", 404) };
  }
  if (!grantsProjectNeed(capabilities, need)) {
    return {
      ok: false,
      response: runtimeProjectError(
        capabilities.canRead
          ? `the person you are helping needs the Project ${need === "manage" ? "owner" : "contributor"} role to do this`
          : "the person you are helping is not a member of this Project",
        403,
      ),
    };
  }

  return { ok: true, actor: authorized.actor, projectId, capabilities };
}
