import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { canRunAgent } from "@/lib/agents/run-access";
import type { FeedAccess } from "@/lib/api/feed";
import { getSessionAccess } from "@/lib/chat/session-access";
import { resolveReadAccess } from "@/lib/drive/folder-access";
import { resolveFeedChannelView } from "@/lib/feed/access";
import type { Database } from "@/lib/supabase/types";
import { canAccessTicket } from "@/lib/tasks/access";

import {
  fileTokenLikePattern,
  followsItsAgent,
  postedByItsOwner,
  previewReason,
  type PreviewFile,
  type PreviewReason,
} from "./attachment-preview-rules";

type Admin = SupabaseClient<Database>;
type TenantRole = "owner" | "admin" | "member";

/** How many conversations / posts naming one file are looked at. */
const LOOKUP_LIMIT = 25;

type Caller = { tenantId: string; userId: string; role: TenantRole };

/**
 * The lookups behind `previewReason` (attachment-preview-rules.ts), for one
 * file and one caller who is already known to be a member of the file's agent
 * computer. Null means no rule lets the caller open it.
 *
 * A lookup that fails counts as "no": a preview is refused, never opened, when
 * the database could not be asked.
 */
export async function attachmentPreviewReason(
  admin: Admin,
  caller: Caller,
  file: PreviewFile,
): Promise<PreviewReason | null> {
  const no = () => false;
  return previewReason(file, caller.userId, {
    canUseItsAgent: () => canUseItsAgent(admin, caller, file).catch(no),
    inConversationCallerCanOpen: () => inConversationCallerCanOpen(admin, caller, file).catch(no),
    driveShared: () =>
      resolveReadAccess(admin, { tenantId: caller.tenantId, userId: caller.userId, objectId: file.id })
        .then((result) => result.ok)
        .catch(no),
    inProjectWithOwnerOrAgent: () => inProjectWithOwnerOrAgent(admin, caller, file).catch(no),
    postedWhereCallerCanSee: () => postedWhereCallerCanSee(admin, caller, file).catch(no),
  });
}

async function canUseItsAgent(admin: Admin, caller: Caller, file: PreviewFile): Promise<boolean> {
  if (!file.ownerAgentId) return false;
  const { data: agent } = await admin
    .from("agents")
    .select("id, owner_user_id, run_visibility")
    .eq("tenant_id", caller.tenantId)
    .eq("id", file.ownerAgentId)
    .maybeSingle<{ id: string; owner_user_id: string | null; run_visibility: string | null }>();
  if (!agent || !followsItsAgent(file, agent.owner_user_id)) return false;
  return canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: caller.userId,
    tenantId: caller.tenantId,
    callerRole: caller.role,
  });
}

async function inConversationCallerCanOpen(admin: Admin, caller: Caller, file: PreviewFile): Promise<boolean> {
  const { data: sessions, error } = await admin
    .from("chat_sessions")
    .select("id")
    .eq("tenant_id", caller.tenantId)
    .contains("attachment_ids", [file.id])
    .limit(LOOKUP_LIMIT);
  if (error) throw new Error(error.message);
  for (const session of sessions ?? []) {
    // The read rule, so the agent's owner under "Share chat history" sees the
    // attachments of the transcript they can already read.
    const access = await getSessionAccess(admin, {
      sessionId: session.id as string,
      tenantId: caller.tenantId,
      userId: caller.userId,
      tenantRole: caller.role,
      allowOwnerHistory: true,
    });
    if (access.ok) return true;
  }
  return false;
}

/**
 * Whether the caller is in a Project that also has the file's owner, or the
 * agent that made or received the file. A Page of that Project is where such
 * a picture or video would be embedded.
 */
async function inProjectWithOwnerOrAgent(admin: Admin, caller: Caller, file: PreviewFile): Promise<boolean> {
  const { data: mine, error } = await admin
    .from("project_members")
    .select("project_id")
    .eq("tenant_id", caller.tenantId)
    .eq("member_kind", "user")
    .eq("user_id", caller.userId);
  if (error) throw new Error(error.message);
  const projectIds = (mine ?? []).map((row) => row.project_id as string);
  if (projectIds.length === 0) return false;

  if (file.ownerUserId) {
    const { data: owners, error: ownerError } = await admin
      .from("project_members")
      .select("project_id")
      .eq("tenant_id", caller.tenantId)
      .eq("member_kind", "user")
      .eq("user_id", file.ownerUserId)
      .in("project_id", projectIds)
      .limit(1);
    if (ownerError) throw new Error(ownerError.message);
    if ((owners ?? []).length > 0) return true;
  }

  if (file.ownerAgentId) {
    const { data: agent } = await admin
      .from("agents")
      .select("slug")
      .eq("tenant_id", caller.tenantId)
      .eq("id", file.ownerAgentId)
      .maybeSingle<{ slug: string | null }>();
    if (agent?.slug) {
      const { data: agents, error: agentError } = await admin
        .from("project_members")
        .select("project_id")
        .eq("tenant_id", caller.tenantId)
        .eq("member_kind", "agent")
        .eq("agent_slug", agent.slug)
        .in("project_id", projectIds)
        .limit(1);
      if (agentError) throw new Error(agentError.message);
      if ((agents ?? []).length > 0) return true;
    }
  }
  return false;
}

async function postedWhereCallerCanSee(admin: Admin, caller: Caller, file: PreviewFile): Promise<boolean> {
  const pattern = fileTokenLikePattern(file.id);
  if (!pattern) return false;
  const byOwner = <T extends { author_id: string | null; agent_id: string | null }>(rows: T[] | null): T[] =>
    (rows ?? []).filter((row) => postedByItsOwner({ authorId: row.author_id, agentId: row.agent_id }, file));

  const [groups, discussions, tickets] = await Promise.all([
    admin
      .from("feed_messages")
      .select("channel_id, author_id, agent_id")
      .eq("tenant_id", caller.tenantId)
      .like("body", pattern)
      .limit(LOOKUP_LIMIT),
    admin
      .from("project_comments")
      .select("project_id, author_id, agent_id")
      .eq("tenant_id", caller.tenantId)
      .like("body", pattern)
      .limit(LOOKUP_LIMIT),
    admin
      .from("task_comments")
      .select("ticket_id, author_id, agent_id")
      .eq("tenant_id", caller.tenantId)
      .like("body", pattern)
      .limit(LOOKUP_LIMIT),
  ]);

  const projectIds = new Set(byOwner(discussions.data).map((row) => row.project_id as string));
  if (projectIds.size > 0) {
    const { data: memberships } = await admin
      .from("project_members")
      .select("project_id")
      .eq("tenant_id", caller.tenantId)
      .eq("member_kind", "user")
      .eq("user_id", caller.userId)
      .in("project_id", [...projectIds]);
    if ((memberships ?? []).length > 0) return true;
  }

  // The same question the group's own message list asks.
  const feedAccess: FeedAccess = {
    tenantId: caller.tenantId,
    tenantSlug: "",
    userId: caller.userId,
    userEmail: null,
    role: caller.role,
    isAdmin: caller.role !== "member",
  };
  for (const channelId of new Set(byOwner(groups.data).map((row) => row.channel_id as string))) {
    const view = await resolveFeedChannelView(admin, feedAccess, channelId);
    if (view.ok) return true;
  }

  for (const ticketId of new Set(byOwner(tickets.data).map((row) => row.ticket_id as string))) {
    const access = await canAccessTicket({
      admin,
      tenantId: caller.tenantId,
      ticketId,
      userId: caller.userId,
      role: caller.role,
    });
    if (access.allowed) return true;
  }
  return false;
}
