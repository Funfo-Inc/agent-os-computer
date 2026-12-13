import "server-only";

import { editableAgentIds } from "@/lib/api/agent-edit-guard";
import type { FeedAccess } from "@/lib/api/feed";
import { commentMutationFlags } from "@/lib/discussion/comment-access";
import { userMembersChannelRoles } from "@/lib/feed/access";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedMessageRow } from "@/lib/supabase/types";
import {
  commentCursor,
  parseCommentCursor,
} from "@/lib/discussion/comment-pagination";

type Admin = ReturnType<typeof supabaseAdmin>;
export const FEED_MESSAGE_SELECT =
  "*, agent:agents!feed_messages_agent_id_fkey(id, slug, name)";

/** Page internally so PostgREST's row cap cannot silently drop a long thread. */
export async function loadFeedReplies(
  admin: Admin,
  tenantId: string,
  channelId: string,
  roots: string[],
) {
  type Joined = FeedMessageRow & {
    agent: { id: string; slug: string; name: string } | null;
  };
  const replies: Joined[] = [];
  let cursor: ReturnType<typeof parseCommentCursor> = null;
  for (;;) {
    let query = admin
      .from("feed_messages")
      .select(FEED_MESSAGE_SELECT)
      .eq("tenant_id", tenantId)
      .eq("channel_id", channelId)
      .in("parent_id", roots)
      .order("created_at")
      .order("id")
      .limit(500);
    if (cursor)
      query = query.or(
        `created_at.gt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.gt.${cursor.id})`,
      );
    const { data, error } = await query;
    if (error) return { data: null, error };
    const page = data ?? [];
    replies.push(...page);
    if (page.length < 500) return { data: replies, error: null };
    cursor = parseCommentCursor(commentCursor(page[page.length - 1]));
    if (!cursor) throw new Error("Invalid stored message cursor");
  }
}

export async function visibleFeedChannels(
  admin: Admin,
  access: FeedAccess,
  archived = false,
) {
  let query = admin
    .from("feed_channels")
    .select("*")
    .eq("tenant_id", access.tenantId);
  if (!archived) query = query.is("archived_at", null);
  const [{ data, error }, roles] = await Promise.all([
    query,
    userMembersChannelRoles(admin, access.tenantId, access.userId),
  ]);
  if (error) throw new Error(error.message);
  return (data ?? []).filter(
    (c) => c.visibility === "public" || roles.has(c.id),
  );
}

export async function withMessagePermissions<T extends FeedMessageRow>(
  admin: Admin,
  access: FeedAccess,
  rows: T[],
) {
  const agents = await editableAgentIds({
    tenantId: access.tenantId,
    agentIds: rows.map((r) => r.agent_id),
    userId: access.userId,
    callerRole: access.role,
  });
  return rows.map((row) => ({
    ...row,
    ...commentMutationFlags(row, access.userId, agents),
  }));
}
