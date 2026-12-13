import { resolveFeedAccess } from "@/lib/api/feed";
import { resolveFeedChannelView } from "@/lib/feed/access";
import {
  archivedResponse,
  canRetryGroupTurn,
  loadTurnAt,
  retryTurnResponse,
  turnNotFound,
} from "@/lib/feed/turns/actions";
import { usesTurnEngine } from "@/lib/feed/turns/engine";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string; turnId: string }> };

/** Retry on a group's live card that didn't finish (lib/feed/turns/actions.ts has the rules). */
export async function POST(_request: Request, { params }: Params) {
  const { channelId, turnId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  const { access } = resolved;

  const admin = supabaseAdmin();
  const view = await resolveFeedChannelView(admin, access, channelId);
  if (!view.ok) return view.response;
  const { channel } = view.view;
  if (channel.archived_at) return archivedResponse();
  if (!usesTurnEngine(channel)) return turnNotFound();
  const turn = await loadTurnAt(admin, access.tenantId, { surface: "group", channelId }, turnId);
  if (!turn) return turnNotFound();
  return retryTurnResponse(admin, {
    tenantId: access.tenantId,
    userId: access.userId,
    turn,
    allowed: await canRetryGroupTurn(admin, access, channel, turn),
  });
}
