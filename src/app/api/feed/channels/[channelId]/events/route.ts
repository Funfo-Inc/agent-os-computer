import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { resolveFeedChannelView } from "@/lib/feed/access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string }> };

const PAGE_SIZE = 200;

/**
 * Catch-up for a group's live view: every event after `after`, in sequence
 * order. A client applies Broadcast events as they arrive and asks here after
 * any gap (a reconnect, a skipped number), so it never misses or double-counts
 * a change. `reset` means the log no longer reaches back that far (events are
 * pruned after a week): reload the group instead.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const afterParam = request.nextUrl.searchParams.get("after") ?? "0";
  const after = /^\d{1,15}$/.test(afterParam) ? Number(afterParam) : null;
  if (after === null) {
    return NextResponse.json({ error: "after must be a sequence number" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  // A members group reads as nonexistent to non-members.
  const view = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!view.ok) return view.response;

  const [{ data: counter }, { data: events, error }] = await Promise.all([
    admin.from("feed_channel_seqs").select("last_seq").eq("channel_id", channelId).maybeSingle(),
    admin
      .from("feed_events")
      .select("seq, type, message_id, turn_id, payload, created_at")
      .eq("tenant_id", resolved.access.tenantId)
      .eq("channel_id", channelId)
      .gt("seq", after)
      .order("seq", { ascending: true })
      .limit(PAGE_SIZE + 1),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });

  const lastSeq = counter?.last_seq ?? 0;
  const page = (events ?? []).slice(0, PAGE_SIZE);
  // Sequence numbers are contiguous per group (one counter row, taken in the
  // writing transaction), so a first event past `after + 1` means pruned.
  const reset = after < lastSeq && (page.length === 0 || page[0].seq > after + 1);
  return NextResponse.json(
    {
      events: reset ? [] : page,
      last_seq: lastSeq,
      has_more: !reset && (events ?? []).length > PAGE_SIZE,
      reset,
    },
    { headers: NO_STORE },
  );
}
