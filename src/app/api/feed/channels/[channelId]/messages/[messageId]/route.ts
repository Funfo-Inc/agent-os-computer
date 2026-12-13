import { NextResponse } from "next/server";
import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { resolveFeedChannelView } from "@/lib/feed/access";
import { isPersistedMessage } from "@/lib/feed/conversation-state";
import {
  FEED_MESSAGE_SELECT,
  loadFeedReplies,
  withMessagePermissions,
} from "@/lib/feed/message-queries";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Direct lookup works for old notification/search links, independent of loaded pages. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ channelId: string; messageId: string }> },
) {
  const { channelId, messageId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  const absent = () =>
    NextResponse.json(
      { error: "Message unavailable." },
      { status: 404, headers: NO_STORE },
    );
  if (!isPersistedMessage(channelId) || !isPersistedMessage(messageId))
    return absent();
  const admin = supabaseAdmin();
  const view = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!view.ok) return view.response;
  const base = () =>
    admin
      .from("feed_messages")
      .select(FEED_MESSAGE_SELECT)
      .eq("tenant_id", resolved.access.tenantId)
      .eq("channel_id", channelId);
  const { data: target, error: targetError } = await base()
    .eq("id", messageId)
    .maybeSingle();
  if (targetError)
    return NextResponse.json(
      { error: "Could not load message." },
      { status: 500, headers: NO_STORE },
    );
  if (!target) return absent();
  const root = target.parent_id ?? target.id;
  const [rootResult, replyResult] = await Promise.all([
    base().eq("id", root).maybeSingle(),
    loadFeedReplies(admin, resolved.access.tenantId, channelId, [root]),
  ]);
  if (rootResult.error || replyResult.error)
    return NextResponse.json(
      { error: "Could not load thread." },
      { status: 500, headers: NO_STORE },
    );
  if (!rootResult.data) return absent();
  const messages = await withMessagePermissions(admin, resolved.access, [
    rootResult.data,
    ...(replyResult.data ?? []),
  ]);
  const { data: read } = await admin
    .from("feed_thread_read_state")
    .select("last_read_at")
    .eq("parent_id", root)
    .eq("user_id", resolved.access.userId)
    .maybeSingle();
  return NextResponse.json(
    { messages, root_id: root, last_read_at: read?.last_read_at ?? null },
    { headers: NO_STORE },
  );
}
