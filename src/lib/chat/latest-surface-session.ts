import type { ChatSurface } from "@/lib/chat/chat-surface";
import type { supabaseAdmin } from "@/lib/supabase/server";

/** The newest surviving private thread this member started on this surface. */
export function latestSurfaceSession(
  admin: ReturnType<typeof supabaseAdmin>,
  tenant: { tenantId: string; userId: string },
  agentId: string,
  surface: ChatSurface,
) {
  return admin
    .from("background_agent_runs")
    .select("session_id, chat_sessions!background_agent_runs_session_id_fkey!inner(id)")
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_id", agentId)
    .eq("created_by", tenant.userId)
    .eq("trigger_kind", "chat")
    .eq("metadata->>surface", surface)
    .eq("chat_sessions.tenant_id", tenant.tenantId)
    .eq("chat_sessions.user_id", tenant.userId)
    .is("chat_sessions.channel_platform", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
}
