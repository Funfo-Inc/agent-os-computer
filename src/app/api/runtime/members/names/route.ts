import { NextResponse, type NextRequest } from "next/server";

import { authorizeRuntimeActingUser, runtimeProjectError } from "@/lib/api/runtime-agent-auth";
import { agentSafeNamesForActors } from "@/lib/api/user-display-name";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const MAX_ACTORS = 200;

/**
 * POST /api/runtime/members/names
 *
 * Runtime-only callback behind the `project_history` agent tool. Page versions
 * and Table rows store a person as their email (or user id); the tool swaps
 * each for the display name the roster tools would show — `member_list`'s
 * rule, never the full address — so an agent can say WHO changed something
 * without being handed an address to reprint. Only this agent computer's
 * current members are named; anyone else is left out of the answer.
 *
 * Auth: per-tenant gateway secret; the acting user must be a member (the
 * roster is visible to any member).
 * Body: { tenantId, actingUserId, agentSlug, actors: string[] }
 * Response: { names: { [actor]: name } }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;

  const raw = body?.actors;
  if (!Array.isArray(raw)) return runtimeProjectError("actors must be an array", 400);
  const actors = [
    ...new Set(raw.filter((a): a is string => typeof a === "string" && a.trim().length > 0).map((a) => a.trim())),
  ];
  if (actors.length > MAX_ACTORS) {
    return runtimeProjectError(`at most ${MAX_ACTORS} actors per call`, 400);
  }

  try {
    const names = await agentSafeNamesForActors(authorized.actor.tenantId, actors);
    return NextResponse.json({ names: Object.fromEntries(names) }, { headers: NO_STORE });
  } catch (err) {
    return runtimeProjectError((err as Error).message, 500);
  }
}
