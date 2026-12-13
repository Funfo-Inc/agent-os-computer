import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { deleteAgentWithCleanup } from "@/lib/data-deletion";
import { specialistInstanceBelongsToSomeoneElse } from "@/lib/specialists/instance-owner";
import { specialistUserSlug } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Waking a sleeping agent computer can take minutes, and the delete must not
// be cut off between "the agent is gone" and "its data is recorded as owed".
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * DELETE /api/agents/specialists/[slug]
 *
 * "Remove from team": delete the CALLER's own per-member specialist instance
 * (`<template>-<shortUserHash>`) and everything it left (docs/data-deletion.md). Any member may
 * remove their own — there is no owner/admin gate, because each member only ever
 * deletes their own instance.
 *
 * Works for both `instant` and `cli` specialists. For a CLI specialist (Lark,
 * Reviews, Browser) this removes only the member's agent (and their per-agent
 * Lark/Google login); the shared runtime BINARY is left installed for the rest
 * of the workspace — a full binary teardown is the separate owner/admin
 * runtime-tool uninstall flow. Tenant/per-member connections (the freee MCP
 * client / receipts OAuth) are left in place so a later re-add reuses them
 * without forcing a re-authorization.
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const template = getSpecialistTemplate(slug);
  if (!template) {
    return NextResponse.json({ error: "unknown specialist" }, { status: 404, headers: NO_STORE });
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  // The caller's own instance. Resolved the same way the add/provision paths
  // mint it, so we always target the right per-member agent.
  const userSlug = specialistUserSlug(template, tenant.userId);
  if (await specialistInstanceBelongsToSomeoneElse(tenant.tenantId, userSlug, tenant.userId)) {
    return NextResponse.json(
      { error: "This agent now belongs to someone else." },
      { status: 409, headers: NO_STORE },
    );
  }

  const deleted = await deleteAgentWithCleanup({
    tenantId: tenant.tenantId,
    agentSlug: userSlug,
    requestedBy: tenant.userId,
    reason: "specialist_removed",
  });
  if (!deleted.ok) {
    return NextResponse.json({ error: deleted.error }, { status: 502, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, deleted: deleted.deleted, cleanup: deleted.cleanup, slug: userSlug }, { headers: NO_STORE });
}
