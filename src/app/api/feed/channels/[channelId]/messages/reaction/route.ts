import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import {
  isReactableEmoji,
  parseReactions,
  toggleReaction,
} from "@/lib/discussion/reactions";
import { resolveFeedChannelView } from "@/lib/feed/access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Toggle the caller's emoji reaction on a feed message — the feed-lane twin of
 * the project and ticket reaction routes.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const messageId = typeof body.message_id === "string" ? body.message_id : null;
  const emoji = typeof body.emoji === "string" ? body.emoji : null;
  if (!messageId || !emoji || !isReactableEmoji(emoji)) {
    return NextResponse.json(
      { error: "message_id and a valid emoji are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  // A members channel reads as nonexistent to non-members.
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;

  const { data: message, error: readError } = await admin
    .from("feed_messages")
    .select("id, reactions")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId)
    .eq("id", messageId)
    .maybeSingle();
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500, headers: NO_STORE });
  }
  if (!message) {
    return NextResponse.json({ error: "message not found" }, { status: 404, headers: NO_STORE });
  }

  const reactions = toggleReaction(
    parseReactions(message.reactions),
    emoji,
    resolved.access.userId,
  );
  const { error: writeError } = await admin
    .from("feed_messages")
    .update({ reactions })
    .eq("tenant_id", resolved.access.tenantId)
    .eq("id", messageId);
  if (writeError) {
    return NextResponse.json({ error: writeError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ reactions }, { headers: NO_STORE });
}
