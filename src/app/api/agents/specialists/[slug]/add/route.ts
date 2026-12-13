import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import { ensureReceptionProject, loadReceptionAgent } from "@/lib/reception/project";
import { specialistInstanceBelongsToSomeoneElse } from "@/lib/specialists/instance-owner";
import { ensureSpecialistAgent, specialistUserSlug } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/agents/specialists/[slug]/add
 *
 * "Add a specialist" for an `instant`-provision specialist: create the managed
 * agent with its preset identity/tools and pre-create any pending MCP
 * connections, in the caller's language. CLI-provisioned specialists (Lark,
 * Browser) are added through the runtime-tool install flow instead, so they 409.
 *
 * Adding a specialist always puts it on the CALLER's team: ANY member may add
 * one and it becomes their own private instance (slug `<template>-<shortHash>`,
 * owner = caller, `run_visibility='private'`). Idempotent per (member, template).
 * Connection-bearing specialists (`freee`) get per-member connections — the MCP
 * row is stamped with the caller and freee REST is authorized per-member in the
 * detail page — so each member's instance acts under that member's own account.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const template = getSpecialistTemplate(slug);
  if (!template) {
    return NextResponse.json({ error: "unknown specialist" }, { status: 404, headers: NO_STORE });
  }
  if (template.provision.kind !== "instant") {
    return NextResponse.json(
      { error: "this specialist is added through the install flow", provision: template.provision.kind },
      { status: 409, headers: NO_STORE },
    );
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  // Adding a specialist always creates a per-user instance on the caller's team
  // — any member may add their own. Connection-bearing specialists (freee) get
  // per-member connections (Phase 4b), so each member acts under their own
  // account.
  const userSlug = specialistUserSlug(template, tenant.userId);
  if (await specialistInstanceBelongsToSomeoneElse(tenant.tenantId, userSlug, tenant.userId)) {
    return NextResponse.json(
      { error: "This agent now belongs to someone else." },
      { status: 409, headers: NO_STORE },
    );
  }
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  const locale = normalizeLocale(user?.user_metadata?.locale);

  try {
    const agent = await ensureSpecialistAgent(
      template,
      tenant.tenantId,
      locale,
      { ownerUserId: tenant.userId },
    );
    // The receptionist's first chat walks the owner through filling in its
    // Reception guide, so the project must exist before that chat opens.
    // Best-effort: connecting a number, or the first message, retries it.
    if (template.slug === "receptionist") {
      try {
        const reception = await loadReceptionAgent(supabaseAdmin(), tenant.tenantId, agent.slug);
        if (reception) await ensureReceptionProject({ tenantId: tenant.tenantId, agent: reception, locale });
      } catch (error) {
        console.warn("[specialists/add] Reception project setup failed", error);
      }
    }
    return NextResponse.json(
      { ok: true, slug: agent.slug, id: agent.id ?? null },
      { status: 201, headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}
