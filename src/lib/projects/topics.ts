import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";
import type { ProjectTopicRow } from "@/lib/supabase/types";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Slug and name of the default topic row `ensureDefaultTopic` creates. A storage
 * key only: the topics view is gone, so nothing displays it — the row exists as
 * the project channel's anchor on `project_comments`.
 */
export const DEFAULT_TOPIC_SLUG = "general";

/**
 * The project's default topic, creating it if the project predates topics or
 * was created through a path that doesn't seed one (agent/runtime writes). The
 * unique partial index on `is_default` makes the race benign: a concurrent
 * insert loses, and we re-read the winner.
 */
export async function ensureDefaultTopic(
  admin: SupabaseAdmin,
  tenantId: string,
  projectId: string,
  createdBy: string | null,
): Promise<ProjectTopicRow | null> {
  const { data: existing } = await admin
    .from("project_topics")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("is_default", true)
    .maybeSingle();
  if (existing) return existing as ProjectTopicRow;

  const { data: created } = await admin
    .from("project_topics")
    .insert({
      tenant_id: tenantId,
      project_id: projectId,
      slug: DEFAULT_TOPIC_SLUG,
      name: DEFAULT_TOPIC_SLUG,
      is_default: true,
      created_by: createdBy,
    })
    .select("*")
    .maybeSingle();
  if (created) return created as ProjectTopicRow;

  // Lost the race (or the slug was already taken by a non-default topic) —
  // whatever is there now is the project's default.
  const { data: after } = await admin
    .from("project_topics")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (after as ProjectTopicRow | null) ?? null;
}

/** Load one topic, scoped to its tenant + project. */
export async function loadTopic(
  admin: SupabaseAdmin,
  tenantId: string,
  projectId: string,
  topicId: string,
): Promise<ProjectTopicRow | null> {
  const { data } = await admin
    .from("project_topics")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("id", topicId)
    .maybeSingle();
  return (data as ProjectTopicRow | null) ?? null;
}

/** Bump the topic's activity stamp. Best-effort: it only drives list ordering. */
export async function touchTopic(
  admin: SupabaseAdmin,
  topicId: string,
  at: string,
): Promise<void> {
  await admin.from("project_topics").update({ last_message_at: at }).eq("id", topicId);
}
