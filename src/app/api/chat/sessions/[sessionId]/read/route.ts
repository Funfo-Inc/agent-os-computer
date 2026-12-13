import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = Promise<{ sessionId: string }>;

/**
 * Mark a thread read for the caller — one upsert when the thread is viewed.
 *
 * Clears the sidebar's unread dot (`has_unread` on GET /api/chat/sessions,
 * see `src/lib/chat/unread.ts`). The client calls this when a thread opens,
 * when a run it was watching ends, and when the tab comes back into view
 * with the thread flagged; the send route upserts the same row for the
 * sender so a reply to your own message never starts out unread.
 *
 * Per user, never per thread: the same thread is read by its owner and by
 * every `chat_session_shares` viewer on their own schedules and devices,
 * which is also why this lives on the server and not in browser storage.
 */
export async function POST(_request: NextRequest, { params }: { params: Params }): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { sessionId } = await params;
  const admin = supabaseAdmin();
  const access = await getSessionAccess(admin, {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    tenantRole: tenant.role,
  });
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });
  }

  const lastReadAt = new Date().toISOString();
  const { error } = await admin.from("chat_session_read_state").upsert(
    {
      session_id: sessionId,
      user_id: tenant.userId,
      tenant_id: tenant.tenantId,
      last_read_at: lastReadAt,
    },
    { onConflict: "session_id,user_id" },
  );
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, last_read_at: lastReadAt }, { headers: NO_STORE });
}
