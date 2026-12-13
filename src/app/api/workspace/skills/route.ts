import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  parseRuntimeSkillList,
  readWorkspaceSkillIndex,
  reconcileWorkspaceSkills,
} from "@/lib/api/workspace-skills";
import { tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/workspace/skills
 *
 * The `workspace_skills` provenance index, straight from Postgres — who
 * authored each skill, through which agent, and when.
 *
 * Deliberately NOT `/api/agents/skills`: that route proxies the runtime to
 * get the authoritative skill list and reconciles the index against it, which
 * wakes a scaled-to-zero container and tolerates ~28s of 502-retry while it
 * boots. The agents page only wants "whose skills are these" as a secondary
 * section, so it reads the mirror and stays as fast as the rest of that page.
 *
 * Member-readable: the index is a directory of the team's capabilities, and
 * every write path stays owner/admin-gated at its own route.
 *
 * `?reconcile=1` fills the index from the runtime's list first, the way a
 * visit to the Skills page does, and returns the same shape. The index only
 * learns about default and imported skills from such a read, so on an agent
 * computer where nobody has opened the Skills page it holds a handful of rows.
 * The chat composer asks for this when the index is missing a skill the agent
 * carries (`use-composer-skills.ts`). The response still carries only the
 * index rows, never the skill bodies the runtime list holds. A sleeping,
 * booting or outdated runtime is left alone: the index is served as it is.
 *
 * (Also not `/api/agents/skills/index` — a static segment there would shadow
 * the sibling `[skillId]` route for a skill legitimately named `index`.)
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (request.nextUrl.searchParams.get("reconcile") === "1") {
    try {
      // A plain GET is a passive read: it never wakes a sleeping runtime.
      const body = await tenantRuntimeApi<{ skills?: unknown }>(
        tenant.tenantId,
        "/admin/skills",
      );
      const skills = parseRuntimeSkillList(body.skills);
      // Reconciling prunes index rows the runtime no longer lists, and their
      // provenance with them. Every agent computer ships default skills, so an
      // empty list is a runtime that isn't ready, not a library to mirror.
      if (skills.length > 0) {
        const meta = await reconcileWorkspaceSkills(tenant.tenantId, skills);
        return NextResponse.json({ meta }, { headers: NO_STORE });
      }
    } catch {
      // Fall through to the index as it stands.
    }
  }
  const meta = await readWorkspaceSkillIndex(tenant.tenantId);
  return NextResponse.json({ meta }, { headers: NO_STORE });
}
