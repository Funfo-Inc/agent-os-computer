import { NextResponse } from "next/server";

import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { resolveFeedChannelView } from "@/lib/feed/access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Mark a channel read for the caller — one upsert when the channel is viewed.
 * Powers the sidebar's unread dot: the feed's notifications are quiet by
 * default (docs/plans/hq-channels.md), so the dot is the ambient signal, and
 * this is what clears it.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const admin = supabaseAdmin();
  // A members channel reads as nonexistent to non-members.
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;

  const body = await request.json().catch(() => null) as { message_id?: string; parent_id?: string } | null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!body?.message_id || !uuid.test(body.message_id) || (body.parent_id && !uuid.test(body.parent_id))) {
    return NextResponse.json({ error: "A visible message is required." }, { status: 400, headers: NO_STORE });
  }
  const { error } = await admin.rpc("mark_feed_visible", {
    p_tenant: resolved.access.tenantId, p_user: resolved.access.userId, p_channel: channelId,
    p_message: body.message_id, ...(body.parent_id ? { p_parent: body.parent_id } : {}),
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
