import { NextResponse } from "next/server";

import { canEditAgentBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import {
  readExpectedVersion,
  specialistVersionSkewResponse,
} from "@/lib/specialists/version-skew";
import {
  applySpecialistUpdate,
  specialistUserSlug,
  type SpecialistApplyInput,
} from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/agents/specialists/[slug]/apply
 *
 * Apply an admin-approved update to the caller's installed `instant` specialist,
 * IN PLACE (same slug — chat history is preserved). There is NO baseline gating:
 * the body carries EXACTLY the change set the user chose (via the specialist-
 * update skill in admin chat) — which tools/skills to add or drop, and which
 * user-owned fields to adopt from the template's latest copy. Everything not
 * named is left as the user has it.
 *
 * CLI specialists apply through the install stream instead (see `.../reinstall`),
 * so they 409 here.
 *
 * Body: `SpecialistApplyInput & { agentSlug?: string }`. `agentSlug` defaults to
 * the caller's per-member instance slug for this template.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const template = getSpecialistTemplate(slug);
  if (!template) {
    return NextResponse.json({ error: "unknown specialist" }, { status: 404, headers: NO_STORE });
  }
  if (template.provision.kind !== "instant") {
    return NextResponse.json(
      { error: "this specialist updates through the install flow", provision: template.provision.kind },
      { status: 409, headers: NO_STORE },
    );
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const body = (await req.json().catch(() => ({}))) as SpecialistApplyInput & {
    agentSlug?: unknown;
    expectedVersion?: unknown;
  };
  // Before anything is written: refuse an apply aimed at a version this server
  // does not ship (version-skew.ts). Otherwise the write "succeeds" at the old
  // version and reports success for a no-op.
  const skew = specialistVersionSkewResponse(template, readExpectedVersion(body));
  if (skew) return skew;
  const agentSlug =
    typeof body.agentSlug === "string" && body.agentSlug.trim()
      ? body.agentSlug.trim()
      : specialistUserSlug(template, tenant.userId);

  // The agent comes from the body, and an update rewrites its tools, skills
  // and instructions and returns the saved agent. Without this, any member
  // could aim an update at someone else's private agent: read its instructions
  // back, or replace them.
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const asStrings = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined;
  const input: SpecialistApplyInput = {
    addTools: asStrings(body.addTools),
    removeTools: asStrings(body.removeTools),
    addSkills: asStrings(body.addSkills),
    removeSkills: asStrings(body.removeSkills),
    adoptInstructions: body.adoptInstructions === true,
    adoptName: body.adoptName === true,
    adoptDescription: body.adoptDescription === true,
    adoptModel: body.adoptModel === true,
  };

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  const locale = normalizeLocale(user?.user_metadata?.locale);

  try {
    const result = await applySpecialistUpdate(
      template,
      tenant.tenantId,
      agentSlug,
      locale,
      input,
    );
    return NextResponse.json({ ok: true, ...result }, { status: 200, headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}
