import { NextResponse } from "next/server";
import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { resolveFeedChannelView } from "@/lib/feed/access";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  const admin = supabaseAdmin();
  const view = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!view.ok) return view.response;
  const body = (await request.json().catch(() => null)) as {
    mode?: string;
  } | null;
  if (!body?.mode || !["all", "mentions", "mute"].includes(body.mode))
    return NextResponse.json(
      { error: "Invalid notification preference." },
      { status: 400 },
    );
  const { error } = await admin
    .from("feed_notification_preferences")
    .upsert({
      tenant_id: resolved.access.tenantId,
      user_id: resolved.access.userId,
      channel_id: channelId,
      mode: body.mode,
    });
  if (error)
    return NextResponse.json(
      { error: "Could not save notification preference." },
      { status: 500, headers: NO_STORE },
    );
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
