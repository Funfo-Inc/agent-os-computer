import { resolveFeedAccess } from "@/lib/api/feed";
import { resolveFeedChannelView } from "@/lib/feed/access";
import { loadTurnAt, stopTurnResponse, turnNotFound } from "@/lib/feed/turns/actions";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string; turnId: string }> };

/** Stop on a group's live card (lib/feed/turns/actions.ts has the rules). */
export async function POST(_request: Request, { params }: Params) {
  const { channelId, turnId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  const { access } = resolved;

  const admin = supabaseAdmin();
  // A members group reads as nonexistent to non-members.
  const view = await resolveFeedChannelView(admin, access, channelId);
  if (!view.ok) return view.response;
  const turn = await loadTurnAt(admin, access.tenantId, { surface: "group", channelId }, turnId);
  if (!turn) return turnNotFound();
  return stopTurnResponse(admin, {
    tenantId: access.tenantId,
    userId: access.userId,
    isAdmin: access.isAdmin,
    turn,
  });
}
