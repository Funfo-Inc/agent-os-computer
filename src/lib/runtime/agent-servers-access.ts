import "server-only";

import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { watchThreadId } from "@/lib/browser/watch-gate";
import { getSessionAccess } from "@/lib/chat/session-access";
import { programChat, programsForChat, type PreviewProgram } from "@/lib/local/preview-programs";
import { readRuntimePrograms } from "@/lib/runtime/agent-servers";
import { supabaseAdmin } from "@/lib/supabase/server";

/** More other chats than this in one list are not looked up: their servers are left out. */
const OTHER_CHATS_LOOKED_UP = 10;

export type ChatServersAccess =
  | { ok: true; tenantId: string; userId: string; agentSlug: string; threadId: string }
  | { ok: false; status: number; error: string };

/**
 * Who may see and stop the servers in a chat's Browser tab, in the cloud: a
 * person who may run the agent (as for its browser, takeover-token/route.ts)
 * and may open the chat, which must be with this agent. The same bar as
 * watching the agent's browser in that chat, which can open those servers.
 */
export async function chatServersAccess(agentRef: string, thread: unknown): Promise<ChatServersAccess> {
  const tenant = await currentTenant();
  if (!tenant.ok) return { ok: false, status: tenant.status, error: tenant.error };
  const threadId = watchThreadId(thread);
  if (!threadId) return { ok: false, status: 400, error: "which chat's servers to list is missing" };
  const admin = supabaseAdmin();
  const { data: agent } = await admin
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id")
    .eq("tenant_id", tenant.tenantId)
    .or(agentRefFilter(agentRef))
    .maybeSingle<{ id: string; slug: string; run_visibility: string | null; owner_user_id: string | null }>();
  if (!agent) return { ok: false, status: 404, error: "agent not found" };
  const allowed = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: tenant.userId,
    tenantId: tenant.tenantId,
    callerRole: tenant.role,
  });
  if (!allowed) return { ok: false, status: 403, error: "you don't have access to run this agent" };
  const session = await getSessionAccess(admin, { sessionId: threadId, tenantId: tenant.tenantId, userId: tenant.userId });
  if (!session.ok) return { ok: false, status: session.status, error: session.error };
  if (session.access.agentSlug !== agent.slug) return { ok: false, status: 403, error: "this chat is with another agent" };
  return { ok: true, tenantId: tenant.tenantId, userId: tenant.userId, agentSlug: agent.slug, threadId };
}

/**
 * The servers a chat's Browser tab lists in the cloud: the agent's own, that
 * this person may see (`programsForChat`). A server in another of the agent's
 * chats is listed when the person may open that chat too.
 */
export async function chatServers(
  access: Extract<ChatServersAccess, { ok: true }>,
  options: { awake?: boolean } = {},
): Promise<{
  supported: boolean;
  programs: PreviewProgram[];
}> {
  const { supported, programs } = await readRuntimePrograms(access.tenantId, options);
  const listed: PreviewProgram[] = programs
    .filter((program) => program.agentSlug === access.agentSlug)
    .map((program) => ({
      port: program.port,
      // Only the agent's browser reaches it: there is no port on the person's computer.
      macPort: null,
      name: program.name,
      command: program.command,
      cwd: program.cwd,
      agentSlug: program.agentSlug,
      agentName: null,
      startedAt: program.startedAt,
      threadId: programChat(program),
      memoryBytes: program.memoryBytes,
      idleStopAt: program.idleStopAt,
    }));
  const others = [
    ...new Set(listed.flatMap((program) => (program.threadId && program.threadId !== access.threadId ? [program.threadId] : []))),
  ].slice(0, OTHER_CHATS_LOOKED_UP);
  const admin = supabaseAdmin();
  const opened = await Promise.all(
    others.map(async (id) => {
      const session = await getSessionAccess(admin, { sessionId: id, tenantId: access.tenantId, userId: access.userId });
      return session.ok && session.access.agentSlug === access.agentSlug ? id : null;
    }),
  );
  const openChats = new Set(opened.filter((id): id is string => id !== null));
  return { supported, programs: programsForChat(listed, { agentSlug: access.agentSlug, threadId: access.threadId, openChats }) };
}
