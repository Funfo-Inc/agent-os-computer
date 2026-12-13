import "server-only";

import { canRunAgentSync, loadCallerAgentGrants, type TenantRole } from "@/lib/agents/run-access";
import { ownerWorkspaceSegments } from "@/lib/api/workspace-file-paths";
import type { DriveOriginal } from "@/lib/api/runtime-storage-inspect";
import { supabaseAdmin } from "@/lib/supabase/server";

const ID_CHUNK = 200;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** Drive's rows for the files the copies were made from, keyed by lowercase id. */
export async function loadDriveOriginals(
  tenantId: string,
  ids: Iterable<string>,
): Promise<Map<string, DriveOriginal>> {
  const unique = [...new Set([...ids].map((id) => id.toLowerCase()).filter((id) => UUID.test(id)))];
  const originals = new Map<string, DriveOriginal>();
  for (let i = 0; i < unique.length; i += ID_CHUNK) {
    const { data, error } = await supabaseAdmin()
      .from("drive_objects")
      .select("id, filename, size_bytes, status, trashed_at")
      .eq("tenant_id", tenantId)
      .in("id", unique.slice(i, i + ID_CHUNK));
    // Unknown means not safe: a failed lookup offers (and deletes) no copies.
    if (error) throw new Error(`could not check Drive: ${error.message}`);
    for (const row of data ?? []) originals.set(String(row.id).toLowerCase(), row as DriveOriginal);
  }
  return originals;
}

/**
 * What the dialog may say about each row: the names of agents the viewer can
 * run, and the titles of the viewer's own chats. Nobody else's chat titles or
 * private agents are looked up.
 */
export async function loadCleanupLabels(params: {
  tenantId: string;
  userId: string;
  role: string;
  agentSlugs: Iterable<string>;
  chatSegments: Iterable<string>;
}): Promise<{
  agentNames: Map<string, string>;
  ownChatTitles: Map<string, string>;
  ownSegments: Set<string>;
}> {
  const admin = supabaseAdmin();
  const slugs = [...new Set(params.agentSlugs)];
  const chatIds = [...new Set(params.chatSegments)].filter((s) => UUID.test(s));

  const [{ data: userData }, grants, agentsResult, sessionsResult] = await Promise.all([
    admin.auth.admin.getUserById(params.userId),
    loadCallerAgentGrants(params.tenantId, params.userId),
    slugs.length
      ? admin
          .from("agents")
          .select("id, slug, name, run_visibility, owner_user_id")
          .eq("tenant_id", params.tenantId)
          .in("slug", slugs)
      : Promise.resolve({ data: [] as AgentLabelRow[] }),
    chatIds.length
      ? admin
          .from("chat_sessions")
          .select("id, title")
          .eq("tenant_id", params.tenantId)
          .eq("user_id", params.userId)
          .in("id", chatIds)
      : Promise.resolve({ data: [] as { id: string; title: string | null }[] }),
  ]);

  const agentNames = new Map<string, string>();
  for (const row of (agentsResult.data ?? []) as AgentLabelRow[]) {
    if (!row.slug || !row.name) continue;
    if (!canRunAgentSync(row, params.userId, grants, params.role as TenantRole)) continue;
    agentNames.set(row.slug, row.name);
  }

  const ownChatTitles = new Map<string, string>();
  for (const row of sessionsResult.data ?? []) {
    if (row.title?.trim()) ownChatTitles.set(row.id, row.title.trim());
  }

  return {
    agentNames,
    ownChatTitles,
    ownSegments: ownerWorkspaceSegments(params.userId, userData?.user?.email ?? null),
  };
}

type AgentLabelRow = {
  id: string;
  slug: string | null;
  name: string | null;
  run_visibility: string | null;
  owner_user_id: string | null;
};
