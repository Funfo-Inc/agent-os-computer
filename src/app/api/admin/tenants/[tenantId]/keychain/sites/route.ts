import { NextResponse } from "next/server";

import {
  canAccessAgentSignIns,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { changeBrowserCredentialSites } from "@/lib/connections/browser-credentials";
import { signInSiteHost } from "@/lib/connections/browser-signin-sites";

/**
 * The sites a website sign-in may be typed on
 * (docs/security/shared-key-approval.md, "Website sign-ins: allowed sites").
 *
 *   POST {agentSlug, label, action: "allow" | "remove", site}
 *     -> {ok, label, sites}
 *
 * Allow on the chat card (browser-site-allow-card.tsx) and the allowed-sites
 * list in Settings → Keychain both come here. Only the agent's owner may
 * change the list, whatever their role (`canAccessAgentSignIns`): not an
 * admin, not another member, not an embed visitor. The list is then written
 * by the agent computer's own route (`PUT /admin/browser-signins/sites`,
 * gateway secret only), which no agent tool or command can reach.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

type RouteContext = { params: Promise<{ tenantId: string }> };

export async function POST(req: Request, ctx: RouteContext) {
  const { tenantId } = await ctx.params;
  const guard = await requireTenantMember(tenantId, "member");
  if (!guard.ok) return guard.response;
  // Embed-provisioned viewers hold a real member row but are external visitors.
  if (guard.isEmbedViewer) return jsonError("forbidden", 403);

  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const action = body.action === "allow" ? "allow" : body.action === "remove" ? "remove" : null;
  const agentSlug =
    typeof body.agentSlug === "string" && body.agentSlug.trim() ? body.agentSlug.trim() : null;
  const label = typeof body.label === "string" && body.label.trim() ? body.label.trim() : null;
  if (!action || !agentSlug || !label || typeof body.site !== "string") {
    return jsonError("action, agentSlug, label and site are required", 400);
  }
  const host = signInSiteHost(body.site);
  if (!host) return jsonError("That isn't a website address.", 422);

  try {
    const agent = await resolveConnectionAgent(tenantId, agentSlug);
    if (!agent) return jsonError("agent not found", 404);
    if (!canAccessAgentSignIns(agent, guard.userId)) {
      return jsonError("Only the agent's owner can choose the sites its sign-ins are typed on.", 403);
    }
    const result = await changeBrowserCredentialSites({
      tenantId,
      agentSlug: agent.slug,
      label,
      ...(action === "allow" ? { add: [host] } : { remove: [host] }),
    });
    if (!result.ok) return jsonError(result.error, result.status);
    return NextResponse.json({ ok: true, label, sites: result.sites }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : String(err), 502);
  }
}
