import "server-only";

import { notifyProjectComment } from "@/lib/projects/notifications";
import { ensureDefaultTopic, touchTopic } from "@/lib/projects/topics";
import type { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Post into the Reception project's discussion as the agent. A top-level post
 * notifies every person in the project (Inbox and email), which is how a
 * phone message reaches the team — same insert as an agent's topic reply.
 */
export async function postReceptionComment(
  admin: SupabaseAdmin,
  input: { tenantId: string; projectId: string; agentId: string; body: string; createdBy: string | null },
): Promise<boolean> {
  const topic = await ensureDefaultTopic(admin, input.tenantId, input.projectId, input.createdBy);
  if (!topic) return false;
  const { data, error } = await admin
    .from("project_comments")
    .insert({
      tenant_id: input.tenantId,
      project_id: input.projectId,
      anchor_kind: "topic",
      anchor_ref: topic.id,
      parent_id: null,
      agent_id: input.agentId,
      body: input.body,
    })
    .select("id, created_at")
    .maybeSingle();
  if (error || !data) {
    console.error("[reception] failed to post to the Reception discussion", error);
    return false;
  }
  const comment = data as { id: string; created_at: string };
  await touchTopic(admin, topic.id, comment.created_at);
  await notifyProjectComment({
    admin,
    tenantId: input.tenantId,
    projectId: input.projectId,
    commentId: comment.id,
    anchorKind: "topic",
    anchorRef: topic.id,
    topicId: topic.id,
    parentId: null,
    authorUserId: null,
    agentId: input.agentId,
    body: input.body,
  });
  return true;
}
