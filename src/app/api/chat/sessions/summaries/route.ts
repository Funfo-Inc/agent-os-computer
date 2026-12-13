import { NextResponse } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import { AGENT_SLUG_RE } from "@/lib/agents/ownership-stamp";
import { THREAD_SUMMARY_BATCH, type ThreadSummary } from "@/lib/chat/thread-summary";
import { isUuid } from "@/lib/client-api/ids";
import { supabaseRequestViewer } from "@/lib/supabase/server";

const headers = { "Cache-Control": "no-store" };

// Status IDs are hints from a poll. Reauthorize the titles in the same query
// that reads them, including when a share was revoked after the poll.
export async function GET(request: Request) {
  const tenant = await currentTenant();
  if (!tenant.ok) return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers });
  const params = new URL(request.url).searchParams;
  const slug = params.get("agent") ?? "";
  const ids = params.get("ids")?.split(",") ?? [];
  if (!AGENT_SLUG_RE.test(slug) || !ids.length || ids.length > THREAD_SUMMARY_BATCH || !ids.every(isUuid)) {
    return NextResponse.json({ error: "invalid thread selection" }, { status: 400, headers });
  }
  const db = await supabaseRequestViewer(request);
  const { data, error } = await db.from("chat_sessions")
    .select("id, title, last_message_at, created_at, agents!inner(), chat_session_shares()")
    .eq("tenant_id", tenant.tenantId)
    .eq("agents.tenant_id", tenant.tenantId)
    .eq("agents.slug", slug)
    .is("channel_platform", null)
    .not("user_id", "is", null)
    .eq("chat_session_shares.user_id", tenant.userId)
    .or(`user_id.eq.${tenant.userId},chat_session_shares.not.is.null`)
    .in("id", ids);
  if (error) return NextResponse.json({ error: "Could not load chats" }, { status: 500, headers });
  const threads: ThreadSummary[] = data.map(row => ({
    id: row.id, title: row.title, activityAt: row.last_message_at ?? row.created_at,
  }));
  return NextResponse.json({ threads }, { headers });
}
