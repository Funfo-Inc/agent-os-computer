import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import { ensureDefaultTopic } from "@/lib/projects/topics";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { ProjectTopicRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * A project's discussion topics — which, since the topics view was retired
 * (docs/plans/artifact-discussion.md, phase 3), means one row: the default
 * topic, the storage anchor of the project channel that the Overview, the
 * Tasks board and the create-with-agent docks open. Read-only: topics are no
 * longer created, renamed or archived, and the client only needs the anchor's
 * id (`useProjectChannel`).
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const admin = supabaseAdmin();
  // Self-heal: projects that predate topics (or were created by the runtime)
  // get their default topic on first read, so the channel is never missing.
  await ensureDefaultTopic(admin, resolved.access.tenantId, id, resolved.access.userId);

  const { data, error } = await admin
    .from("project_topics")
    .select("*")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .is("archived_at", null)
    .order("is_default", { ascending: false })
    .order("slug", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ topics: (data ?? []) as ProjectTopicRow[] }, { headers: NO_STORE });
}
