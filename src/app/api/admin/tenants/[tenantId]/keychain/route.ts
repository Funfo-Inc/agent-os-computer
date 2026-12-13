import { NextResponse } from "next/server";

import {
  canAccessAgentSignIns,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import {
  deleteBrowserCredential,
  saveBrowserCredential,
} from "@/lib/connections/browser-credentials";
import { getWorkspaceKeychain } from "@/lib/connections/keychain";

/**
 * The workspace Keychain (Settings → Keychain): the cross-agent view over the
 * same encrypted runtime store the per-agent `browser-credential` lane writes.
 *
 *   GET  -> the CALLER'S saved website sign-ins (masked hints + username/site
 *           metadata; values never leave the runtime): sign-ins of agents
 *           they own, and nothing else — agent computer owner/admin included
 *           (`canAccessAgentSignIns`).
 *   POST -> {action: "save"|"remove", agentSlug, label, …} — same predicate:
 *           the agent's owner alone manages its sign-ins, so both actions
 *           need a live agent the caller owns.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

type RouteContext = { params: Promise<{ tenantId: string }> };

export async function GET(_req: Request, ctx: RouteContext) {
  const { tenantId } = await ctx.params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  // Embed-provisioned viewers hold a real member row but are external
  // visitors — the workspace's sign-in inventory (usernames, sites, masked
  // hints) is not for them. Same rule as the runtime-secrets route.
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);
  try {
    const keychain = await getWorkspaceKeychain({ tenantId, userId: guard.userId });
    return NextResponse.json(keychain, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}

export async function POST(req: Request, ctx: RouteContext) {
  const { tenantId } = await ctx.params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  // See GET — external embed viewers may not touch the keychain.
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);

  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const action = body.action === "remove" ? "remove" : "save";
  const agentSlug =
    typeof body.agentSlug === "string" && body.agentSlug.trim() ? body.agentSlug.trim() : null;
  const label = typeof body.label === "string" && body.label.trim() ? body.label.trim() : null;
  if (!agentSlug || !label) return jsonError("agentSlug and label are required", 400);

  try {
    const agent = await resolveConnectionAgent(tenantId, agentSlug);
    // The credential is per agent; keys a deleted agent left behind belong to
    // nobody who can still be asked, so they are not reachable from here.
    if (!agent) return jsonError("agent not found", 404);
    // The same rule that scoped the GET list: the agent's owner alone.
    if (!canAccessAgentSignIns(agent, guard.userId)) {
      return jsonError(
        "sign-ins are private to the agent's owner — only they can manage them",
        403,
      );
    }

    if (action === "remove") {
      await deleteBrowserCredential({ tenantId, agentSlug: agent.slug, label });
    } else {
      const value = typeof body.value === "string" ? body.value : "";
      const result = await saveBrowserCredential({
        tenantId,
        agentSlug: agent.slug,
        label,
        value,
        username: typeof body.username === "string" ? body.username : undefined,
        site: typeof body.site === "string" ? body.site : undefined,
        connectedBy: guard.userId,
      });
      if (!result.ok) return jsonError(result.error, result.status);
    }

    const keychain = await getWorkspaceKeychain({ tenantId, userId: guard.userId });
    return NextResponse.json(keychain, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}
