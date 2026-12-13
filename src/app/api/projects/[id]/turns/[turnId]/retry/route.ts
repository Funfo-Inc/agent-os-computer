import { resolveProjectAccess } from "@/lib/api/projects";
import { canRetryProjectTurn, loadTurnAt, retryTurnResponse, turnNotFound } from "@/lib/feed/turns/actions";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; turnId: string }> };

/**
 * Retry on a live card that didn't finish, in one of a project's discussions.
 * Takes what a new mention there would (the comments route's gate);
 * lib/feed/turns/actions.ts has the rest.
 */
export async function POST(_request: Request, { params }: Params) {
  const { id, turnId } = await params;
  // The same access posting a comment here takes.
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;
  const { access } = resolved;

  const admin = supabaseAdmin();
  const turn = await loadTurnAt(admin, access.tenantId, { surface: "project", projectId: id }, turnId);
  if (!turn) return turnNotFound();
  return retryTurnResponse(admin, {
    tenantId: access.tenantId,
    userId: access.userId,
    turn,
    allowed: await canRetryProjectTurn(admin, access, id, turn),
  });
}
