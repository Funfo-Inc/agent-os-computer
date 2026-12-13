import "server-only";

import { getSessionAccess } from "@/lib/chat/session-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskTenantRole } from "@/lib/tasks/access";

/**
 * Who may open a link to an agent's browser, sent under a chat-app reply by
 * `browser_link` (apps/mastra-runtime/src/tools/browser-link.ts):
 * `/app/browser/<thread>`, the agent's browser live, as it is in that one
 * conversation.
 *
 * The thread is the conversation's id in Agent OS (a chat-app conversation is
 * mirrored into `chat_sessions` under its memory thread id), so the link
 * carries no key: it is an address, and this is the lock. The person must be
 * signed in, a member of the agent computer the conversation is on, and one
 * who may open that conversation in the web app (`getSessionAccess`: for a
 * chat-app conversation, a member who may run the agent). The token route
 * checks the same again before a picture flows
 * (src/app/api/agents/[agentId]/browser/takeover-token/route.ts).
 *
 * Someone who may not open it learns nothing about it, as with a file link:
 * the same "no access" for a conversation on another agent computer, one on
 * theirs they may not open, and an agent without a browser.
 */
export type BrowserLinkAccess =
  | { kind: "sign_in" }
  /** Not a conversation id, or not one Agent OS knows (yet: a chat app's first message lands a moment later). */
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | {
      kind: "ok";
      workspaceSlug: string;
      agentSlug: string;
      agentName: string;
      threadId: string;
      title: string | null;
    };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validBrowserLinkThread(threadId: string): boolean {
  return UUID_RE.test(threadId);
}

export async function browserLinkAccess(threadId: string, userId: string | null): Promise<BrowserLinkAccess> {
  if (!validBrowserLinkThread(threadId)) return { kind: "not_found" };
  if (!userId) return { kind: "sign_in" };
  const admin = supabaseAdmin();
  const session = await admin
    .from("chat_sessions")
    .select("id, tenant_id")
    .eq("id", threadId)
    .maybeSingle<{ id: string; tenant_id: string }>();
  if (session.error) throw new Error(session.error.message);
  if (!session.data) return { kind: "not_found" };
  const tenantId = session.data.tenant_id;

  const membership = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle<{ role: string }>();
  if (membership.error) throw new Error(membership.error.message);
  if (!membership.data) return { kind: "forbidden" };

  const access = await getSessionAccess(admin, {
    sessionId: threadId,
    tenantId,
    userId,
    tenantRole: membership.data.role as TaskTenantRole,
  });
  if (!access.ok) {
    if (access.status === 500) throw new Error(access.error);
    return { kind: "forbidden" };
  }

  const [agent, tenant] = await Promise.all([
    admin
      .from("agents")
      .select("slug, name, tool_names")
      .eq("tenant_id", tenantId)
      .eq("slug", access.access.agentSlug)
      .maybeSingle<{ slug: string; name: string | null; tool_names: string[] | null }>(),
    admin.from("tenants").select("slug").eq("id", tenantId).maybeSingle<{ slug: string }>(),
  ]);
  if (agent.error) throw new Error(agent.error.message);
  if (tenant.error) throw new Error(tenant.error.message);
  if (!agent.data || !tenant.data) return { kind: "not_found" };
  if (!(agent.data.tool_names ?? []).some((name) => name.startsWith("browser_"))) return { kind: "forbidden" };

  return {
    kind: "ok",
    workspaceSlug: tenant.data.slug,
    agentSlug: agent.data.slug,
    agentName: agent.data.name?.trim() || agent.data.slug,
    threadId,
    title: access.access.title ?? null,
  };
}
