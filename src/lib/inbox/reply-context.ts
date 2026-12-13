import "server-only";

import {
  discussionNotificationPreview,
  type NotificationReplyContext,
} from "@/lib/inbox/discussion-preview";
import type { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/** The three discussion stores; each row has the same author / body columns. */
export type DiscussionMessageTable = "feed_messages" | "project_comments" | "task_comments";

/**
 * Read the message a notified message answers, for the notification's
 * `replyTo`. Null when there is none to show — no id, the message is gone, or
 * the read failed: a notification without its context still goes out.
 */
export async function loadReplyContext(
  admin: SupabaseAdmin,
  {
    table,
    tenantId,
    messageId,
    names,
  }: {
    table: DiscussionMessageTable;
    tenantId: string;
    messageId: string | null | undefined;
    /** `user:<id>` / `agent:<slug>` → display name, for the preview text. */
    names?: ReadonlyMap<string, string>;
  },
): Promise<NotificationReplyContext | null> {
  if (!messageId) return null;
  try {
    const { data, error } = await admin
      .from(table)
      .select("id, author_id, agent_id, body")
      .eq("tenant_id", tenantId)
      .eq("id", messageId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const preview = discussionNotificationPreview(data.body, names);
    if (!preview) return null;
    return {
      messageId: data.id,
      authorUserId: data.author_id,
      agentId: data.agent_id,
      preview,
    };
  } catch (err) {
    console.error(`[inbox] failed to load the replied-to message from ${table}`, err);
    return null;
  }
}
