import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { removeWorkspaceSkill, stampWorkspaceSkill } from "@/lib/api/workspace-skills";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Mirrors the runtime's SKILL_ID_PATTERN (skill-editor.ts).
const SKILL_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * POST /api/runtime/skills/event
 *
 * Runtime → control-plane provenance events for the `workspace_skills`
 * index (docs/plans/skill-sharing.md phase 4b). The runtime reports the
 * skill changes only it can see — an agent calling `skill_upsert` mid-chat
 * ("upserted", with the acting user/agent from the chat requestContext) and
 * agent-driven deletes ("deleted"). Control-plane uploads/deletes stamp the
 * index synchronously in their own routes and do not flow through here.
 *
 * Best-effort on both ends: the runtime fires and forgets, and a missed
 * event only leaves a skill provenance-unknown until reconciliation.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret, same shape as
 * /api/runtime/channel-threads.
 *
 * Body: {
 *   tenantId: string,
 *   kind: "upserted" | "deleted",
 *   skillId: string,
 *   name?, description?, activeVersionNumber?, versionCount?,   // upserted
 *   agentSlug?: string,   // authoring agent
 *   userId?: string,      // acting user (UUID; non-UUID resource ids dropped)
 * }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    kind?: unknown;
    skillId?: unknown;
    name?: unknown;
    description?: unknown;
    activeVersionNumber?: unknown;
    versionCount?: unknown;
    agentSlug?: unknown;
    userId?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  if (!tenantId) {
    return NextResponse.json(
      { error: "tenantId is required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const kind = stringValue(body.kind);
  const skillId = stringValue(body.skillId);
  if (!skillId || !SKILL_ID_PATTERN.test(skillId)) {
    return NextResponse.json({ error: "invalid skill id" }, { status: 400, headers: NO_STORE });
  }

  if (kind === "deleted") {
    await removeWorkspaceSkill(tenantId, skillId);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }
  if (kind !== "upserted") {
    return NextResponse.json({ error: `unknown kind ${kind}` }, { status: 400, headers: NO_STORE });
  }

  // The acting "user" is the chat requestContext's user_id; channel-originated
  // runs carry platform resource ids (e.g. "lark:<open_id>") that aren't
  // Agent OS accounts — attribute those to the agent alone.
  const rawUserId = stringValue(body.userId);
  const userId = rawUserId && UUID_RE.test(rawUserId) ? rawUserId : null;
  const agentSlug = stringValue(body.agentSlug);

  await stampWorkspaceSkill(
    tenantId,
    {
      id: skillId,
      name: stringValue(body.name),
      description: stringValue(body.description),
      activeVersionNumber:
        typeof body.activeVersionNumber === "number" ? body.activeVersionNumber : null,
      versionCount: typeof body.versionCount === "number" ? body.versionCount : null,
    },
    {
      source: "chat",
      createdByUserId: userId,
      createdByAgentSlug: agentSlug ?? null,
    },
  );
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
