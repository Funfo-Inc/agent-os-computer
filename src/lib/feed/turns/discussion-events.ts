import "server-only";

import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/supabase/server";

import { catchUpPage, DISCUSSION_EVENTS_PAGE_SIZE, parseEventCursor } from "./events-page";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The catch-up response for one discussion stream, after the caller checked
 * access to the project or ticket the stream belongs to.
 */
export async function discussionEventsResponse(input: {
  tenantId: string;
  stream: string;
  after: string | null;
}): Promise<NextResponse> {
  const after = parseEventCursor(input.after);
  if (after === null) {
    return NextResponse.json({ error: "after must be a sequence number" }, { status: 400, headers: NO_STORE });
  }
  const admin = supabaseAdmin();
  const [{ data: counter }, { data: events, error }] = await Promise.all([
    admin.from("discussion_event_seqs").select("last_seq").eq("stream", input.stream).maybeSingle(),
    admin
      .from("discussion_events")
      .select("seq, type, message_id, turn_id, payload, created_at")
      .eq("tenant_id", input.tenantId)
      .eq("stream", input.stream)
      .gt("seq", after)
      .order("seq", { ascending: true })
      .limit(DISCUSSION_EVENTS_PAGE_SIZE + 1),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  return NextResponse.json(catchUpPage(events ?? [], after, counter?.last_seq ?? 0), { headers: NO_STORE });
}
