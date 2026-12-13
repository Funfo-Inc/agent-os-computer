import { resolveProjectAccess } from "@/lib/api/projects";
import { loadTurnAt, stopTurnResponse, turnNotFound } from "@/lib/feed/turns/actions";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; turnId: string }> };

/**
 * Stop on a live card in one of a project's discussions (its channel, or one
 * beside a table, page or app). lib/feed/turns/actions.ts has the rules.
 */
export async function POST(_request: Request, { params }: Params) {
  const { id, turnId } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  const { access } = resolved;

  const admin = supabaseAdmin();
  const turn = await loadTurnAt(admin, access.tenantId, { surface: "project", projectId: id }, turnId);
  if (!turn) return turnNotFound();
  return stopTurnResponse(admin, {
    tenantId: access.tenantId,
    userId: access.userId,
    isAdmin: access.tenantRole === "owner" || access.tenantRole === "admin",
    turn,
  });
}
