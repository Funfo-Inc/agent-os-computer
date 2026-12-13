import { NextResponse, type NextRequest } from "next/server";

import { cloneAgent } from "@/lib/api/agent-clone";
import { resolveAuthedUser } from "@/lib/api/current-tenant";
import { getEmbedConfigBySlug } from "@/lib/embed/config";
import { listAddablePublicAgents } from "@/lib/embed/public-agents";
import { hasEmbedMapping } from "@/lib/embed/visitor-server";

/**
 * Embed agent add — clone a workspace PUBLIC agent for an embed member.
 *
 *   POST /api/embed/team/agents {slug} → clone the chosen public agent into a
 *                                        per-member PRIVATE copy (owner=member).
 *
 * Called by the direct-agent embed's intro dialog on "agree". "Adding" clones
 * the public agent (via cloneAgent) so each member gets their own instance.
 *
 * Bearer-authed (the embed has no cookie); reached via the workspace rewrite
 * `/api/w/<slug>/embed/team/agents` so the proxy doesn't bounce it to /login.
 * Source + tenant are derived from the member's `user_metadata.embed`, not from
 * the request, and the member must hold an embed mapping row in that agent
 * computer, so a member can only ever touch their own workspace's agents.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type EmbedCtx = {
  userId: string;
  tenantId: string;
};

async function resolveEmbedContext(): Promise<EmbedCtx | null> {
  const authed = await resolveAuthedUser();
  if (!authed) return null;
  // The stamp only says WHICH agent computer to look in. It lives in the
  // account's own metadata, which the account can edit, so on its own it would
  // let any signed-in account name any embed-enabled agent computer and clone
  // agents into it. The proof is the embed mapping row the control plane wrote
  // when it provisioned this visitor there.
  const meta = (authed.user.user_metadata ?? {}) as Record<string, unknown>;
  const source = typeof meta.embed === "string" ? meta.embed : "";
  const config = source ? await getEmbedConfigBySlug(source) : null;
  if (!config || !config.enabled) return null;
  if (!(await hasEmbedMapping(config.tenantId, authed.user.id))) return null;
  return { userId: authed.user.id, tenantId: config.tenantId };
}

export async function POST(request: NextRequest): Promise<Response> {
  const ctx = await resolveEmbedContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });

  const body = (await request.json().catch(() => null)) as { slug?: string } | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400, headers: NO_STORE });

  // The slug must be one of this workspace's addable public agents — never a
  // private agent, another member's copy, or the Leader.
  const addable = await listAddablePublicAgents(ctx.tenantId);
  if (!addable.some((a) => a.slug === slug)) {
    return NextResponse.json(
      { error: "not an addable public agent in this agent computer" },
      { status: 403, headers: NO_STORE },
    );
  }

  // The member never sees the workspace's source agent side by side with their
  // copy, so keep the exact name (no "(copy)" suffix). cloneAgent's default
  // slug hint (`<source>-<member-hash>`, the personal-assistant pattern)
  // already gives the clone a recognizable per-member slug.
  const result = await cloneAgent(ctx.tenantId, ctx.userId, slug, {
    keepSourceName: true,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, slug: result.agent.slug }, { status: 201, headers: NO_STORE });
}
