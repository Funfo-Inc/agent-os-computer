import { NextResponse, type NextRequest } from "next/server";
import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import {
  commentCursor,
  parseCommentCursor,
} from "@/lib/discussion/comment-pagination";
import {
  FEED_MESSAGE_SELECT,
  visibleFeedChannels,
  withMessagePermissions,
} from "@/lib/feed/message-queries";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  const beforeRaw = request.nextUrl.searchParams.get("before");
  const before = parseCommentCursor(beforeRaw);
  if (beforeRaw && !before)
    return NextResponse.json(
      { error: "Invalid thread cursor." },
      { status: 400 },
    );
  try {
    const admin = supabaseAdmin();
    const channels = await visibleFeedChannels(admin, resolved.access);
    const { data, error } = await admin.rpc("feed_thread_inbox", {
      p_tenant: resolved.access.tenantId,
      p_user: resolved.access.userId,
      p_channels: channels.map((c) => c.id),
      ...(before ? { p_before: before.createdAt, p_before_id: before.id } : {}),
    });
    if (error) throw error;
    const states = (data ?? []).slice(0, 30);
    if (!states.length)
      return NextResponse.json(
        { results: [], has_more: false },
        { headers: NO_STORE },
      );
    const { data: roots, error: rootError } = await admin
      .from("feed_messages")
      .select(FEED_MESSAGE_SELECT)
      .eq("tenant_id", resolved.access.tenantId)
      .in(
        "channel_id",
        channels.map((c) => c.id),
      )
      .in(
        "id",
        states.map((s) => s.id),
      );
    if (rootError) throw rootError;
    const messages = await withMessagePermissions(
      admin,
      resolved.access,
      roots ?? [],
    );
    const last = states[states.length - 1];
    return NextResponse.json(
      {
        results: states.flatMap((state) => {
          const message = messages.find((m) => m.id === state.id);
          return message
            ? [
                {
                  message,
                  channel: channels.find((c) => c.id === state.channel_id),
                  ...state,
                },
              ]
            : [];
        }),
        has_more: (data?.length ?? 0) > 30,
        next_before: commentCursor({
          id: last.id,
          created_at: last.last_activity_at,
        }),
      },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json(
      { error: "Could not load threads." },
      { status: 500, headers: NO_STORE },
    );
  }
}
