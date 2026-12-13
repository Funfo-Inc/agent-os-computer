import { NextResponse, type NextRequest } from "next/server";
import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { isPersistedMessage } from "@/lib/feed/conversation-state";
import {
  FEED_MESSAGE_SELECT,
  visibleFeedChannels,
  withMessagePermissions,
} from "@/lib/feed/message-queries";
import {
  feedSearchCursor,
  normalizeFeedSearchQuery,
  parseFeedSearchCursor,
} from "@/lib/feed/search";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  const q = normalizeFeedSearchQuery(request.nextUrl.searchParams.get("q") ?? "");
  if (!q || q.length > 200)
    return NextResponse.json(
      { results: [], has_more: false },
      { headers: NO_STORE },
    );
  const beforeRaw = request.nextUrl.searchParams.get("before");
  const before = parseFeedSearchCursor(beforeRaw);
  if (beforeRaw && !before)
    return NextResponse.json(
      { error: "Invalid search cursor." },
      { status: 400 },
    );
  const admin = supabaseAdmin();
  try {
    const channels = await visibleFeedChannels(admin, resolved.access);
    const group = request.nextUrl.searchParams.get("group");
    const ids = channels
      .filter((c) => !group || c.id === group)
      .map((c) => c.id);
    if (!ids.length)
      return NextResponse.json(
        { results: [], has_more: false },
        { headers: NO_STORE },
      );
    const author = request.nextUrl.searchParams.get("author");
    let authorKind: "user" | "agent" | undefined;
    let authorId: string | undefined;
    if (author) {
      const [kind, id, extra] = author.split(":");
      if (
        (kind !== "user" && kind !== "agent") ||
        !isPersistedMessage(id ?? "") || extra !== undefined
      )
        return NextResponse.json({ error: "Invalid author." }, { status: 400 });
      authorKind = kind;
      authorId = id;
    }
    const { data, error } = await admin.rpc("search_feed_messages", {
      p_tenant: resolved.access.tenantId,
      p_user: resolved.access.userId,
      p_channels: ids,
      p_query: q,
      p_author_kind: authorKind,
      p_author: authorId,
      p_before_rank: before?.rank,
      p_before: before?.createdAt,
      p_before_id: before?.id,
    });
    if (error) throw new Error(error.message);
    const hits = (data ?? []).slice(0, 30);
    const { data: found, error: messageError } = hits.length
      ? await admin.from("feed_messages").select(FEED_MESSAGE_SELECT)
          .eq("tenant_id", resolved.access.tenantId).in("channel_id", ids)
          .in("id", hits.map((hit) => hit.id))
      : { data: [], error: null };
    if (messageError) throw new Error(messageError.message);
    const byId = new Map((found ?? []).map((message) => [message.id, message]));
    const rows = hits.flatMap((hit) => {
      const message = byId.get(hit.id);
      return message ? [message] : [];
    });
    const messages = await withMessagePermissions(admin, resolved.access, rows);
    return NextResponse.json(
      {
        results: messages.map((message) => ({
          message,
          channel: channels.find((c) => c.id === message.channel_id),
        })),
        has_more: (data?.length ?? 0) > 30,
        next_before: hits.length ? feedSearchCursor(hits[hits.length - 1]) : null,
      },
      { headers: NO_STORE },
    );
  } catch {
    return NextResponse.json(
      { error: "Could not search messages." },
      { status: 500, headers: NO_STORE },
    );
  }
}
