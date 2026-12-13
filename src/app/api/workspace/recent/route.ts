import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { ownerWorkspaceSegments } from "@/lib/api/workspace-file-access";
import {
  canRunAgentSync,
  loadCallerAgentGrants,
} from "@/lib/agents/run-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Newest-first cap on the aggregated listing. */
const MAX_FILES = 50;

/**
 * GET /api/workspace/recent
 *
 * The caller's own workspace files aggregated across every agent they can
 * RUN, newest first — the "Recent" tab of the composer's attach-from-agent-
 * workspace source (mirrors Drive's Recent, but for agent-produced files).
 *
 * Scope is deliberately the caller's own `users/<segment>/workspace/` in
 * each agent — for admins too (this is a personal sourcing view, not the
 * operator panel). Staged `attachments/` copies are skipped: they're
 * inbound duplicates of files the user already had. Reads go through the
 * runtime's passive tree endpoint, so a scaled-to-zero runtime reports
 * `asleep` instead of being woken.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { searchParams } = new URL(request.url);
  const excludeSlug = searchParams.get("exclude") ?? "";

  const { data: agentRows, error: agentsError } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, name, run_visibility, owner_user_id, kind")
    .eq("tenant_id", tenant.tenantId);
  if (agentsError) {
    return NextResponse.json(
      { error: agentsError.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const grantedAgentIds = await loadCallerAgentGrants(tenant.tenantId, tenant.userId);
  const sources = (agentRows ?? []).filter(
    (row) =>
      row.slug &&
      row.slug !== excludeSlug &&
      // Serverless API copies have no runtime workspace.
      row.kind !== "serverless" &&
      // Same rule as the picker's agent list: only agents the member can
      // run — no admin override for other members' private agents.
      canRunAgentSync(row, tenant.userId, grantedAgentIds, tenant.role),
  );

  const segments = [...ownerWorkspaceSegments(tenant.userId, tenant.userEmail)];

  type RecentFile = {
    agentSlug: string;
    agentName: string;
    path: string;
    name: string;
    size: number | null;
    modifiedAt: string | null;
  };
  type TreeEntry = {
    name: string;
    path: string;
    type: "file" | "directory";
    size: number | null;
    modifiedAt: string | null;
    children?: TreeEntry[];
  };

  let asleep = false;
  const files: RecentFile[] = [];

  const collect = (agent: { slug: string; name: string }, entries: TreeEntry[]) => {
    for (const entry of entries) {
      if (entry.type === "directory") {
        // Skip staged chat-attachment copies — inbound duplicates.
        if (entry.name === "attachments") continue;
        collect(agent, entry.children ?? []);
        continue;
      }
      files.push({
        agentSlug: agent.slug,
        agentName: agent.name,
        path: entry.path,
        name: entry.name,
        size: entry.size,
        modifiedAt: entry.modifiedAt,
      });
    }
  };

  await Promise.all(
    sources.flatMap((agent) =>
      segments.map(async (segment) => {
        try {
          const { response } = await tenantRuntimeFetch(
            tenant.tenantId,
            `/admin/workspace/tree?agent=${encodeURIComponent(agent.slug)}&path=${encodeURIComponent(`users/${segment}/workspace`)}`,
          );
          if (response.headers.get("X-Runtime-Asleep") === "1") {
            asleep = true;
            return;
          }
          if (!response.ok) return;
          const body = (await response.json()) as { entries?: TreeEntry[] };
          collect(
            { slug: agent.slug, name: agent.name ?? agent.slug },
            body.entries ?? [],
          );
        } catch {
          // One agent's listing failing (stale image, transient network)
          // shouldn't empty the whole Recent view — skip it.
        }
      }),
    ),
  );

  if (asleep && files.length === 0) {
    return NextResponse.json({ asleep: true }, { status: 503, headers: NO_STORE });
  }

  files.sort((a, b) => {
    const ta = a.modifiedAt ? Date.parse(a.modifiedAt) : 0;
    const tb = b.modifiedAt ? Date.parse(b.modifiedAt) : 0;
    return tb - ta;
  });

  return NextResponse.json(
    { files: files.slice(0, MAX_FILES) },
    { headers: NO_STORE },
  );
}
