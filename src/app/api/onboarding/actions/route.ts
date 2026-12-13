import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  memberOnboardingEnabled,
  onboardingCaller,
} from "@/lib/onboarding/entry";
import { getMemberOnboarding } from "@/lib/onboarding/setup";
import { serializeMemberOnboarding } from "@/lib/onboarding/status";
import {
  generateOnboardingWorkbook,
  onboardingOfficeIdentity,
} from "@/lib/onboarding/workbook";
import {
  ensureSpecialistAgent,
  specialistUserSlug,
} from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;
const headers = { "Cache-Control": "no-store" };
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const caller = await onboardingCaller();
  if (!caller.ok)
    return NextResponse.json(
      { error: caller.error },
      { status: caller.status, headers },
    );
  if (!memberOnboardingEnabled())
    return NextResponse.json(
      { error: "onboarding_unavailable" },
      { status: 503, headers },
    );
  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    requestId?: unknown;
  } | null;
  if (
    !body ||
    typeof body.action !== "string" ||
    !["add_office", "generate_workbook", "finish", "dismiss"].includes(
      body.action,
    ) ||
    typeof body.requestId !== "string" ||
    !UUID.test(body.requestId)
  ) {
    return NextResponse.json(
      { error: "invalid_action" },
      { status: 400, headers },
    );
  }
  try {
    let row = await getMemberOnboarding(caller);
    if (!row)
      return NextResponse.json(
        { error: "onboarding_not_found" },
        { status: 404, headers },
      );
    const admin = supabaseAdmin();
    if (body.action === "generate_workbook") {
      row = await generateOnboardingWorkbook(row, body.requestId);
    } else if (body.action === "add_office") {
      if (row.setup_state !== "ready") throw new Error("onboarding_not_ready");
      const template = getSpecialistTemplate("office");
      if (!template) throw new Error("office_unavailable");
      const slug = specialistUserSlug(template, caller.userId);
      const token = randomUUID();
      const at = new Date();
      const acquired = await admin
        .from("member_onboardings")
        .update({
          lease_token: token,
          lease_until: new Date(at.getTime() + 120_000).toISOString(),
        })
        .eq("id", row.id)
        .eq("tenant_id", caller.tenantId)
        .eq("user_id", caller.userId)
        .eq("setup_state", "ready")
        .or(`lease_until.is.null,lease_until.lt.${at.toISOString()}`)
        .select("id")
        .maybeSingle();
      if (acquired.error) throw new Error("office_unavailable");
      if (acquired.data) {
        try {
          row = (await getMemberOnboarding(caller))!;
          if (row.office_agent_slug && row.office_agent_slug !== slug)
            throw new Error("office_access_changed");
          const { data: existing, error } = await admin
            .from("agents")
            .select("id")
            .eq("tenant_id", caller.tenantId)
            .eq("slug", slug)
            .maybeSingle();
          if (error) throw new Error("office_unavailable");
          // Reuse the member's configured Office agent without replacing its
          // prompt/tools. Binding additionally requires exclusive private access.
          if (!existing)
            await ensureSpecialistAgent(template, caller.tenantId, row.locale, {
              ownerUserId: caller.userId,
            });
          await onboardingOfficeIdentity(
            { ...row, office_agent_slug: slug },
            admin,
          );
          const update = await admin
            .from("member_onboardings")
            .update({ office_agent_slug: slug })
            .eq("id", row.id)
            .eq("tenant_id", caller.tenantId)
            .eq("user_id", caller.userId)
            .eq("lease_token", token)
            .gt("lease_until", new Date().toISOString())
            .select("id")
            .maybeSingle();
          if (update.error || !update.data)
            throw new Error("office_unavailable");
          const step = await admin
            .from("member_onboardings")
            .update({ step: "office" })
            .eq("id", row.id)
            .eq("tenant_id", caller.tenantId)
            .eq("lease_token", token)
            .in("step", ["welcome", "office"]);
          if (step.error) throw new Error("office_unavailable");
        } finally {
          await admin
            .from("member_onboardings")
            .update({ lease_token: null, lease_until: null })
            .eq("id", row.id)
            .eq("tenant_id", caller.tenantId)
            .eq("user_id", caller.userId)
            .eq("lease_token", token);
        }
      }
      row = (await getMemberOnboarding(caller))!;
    } else {
      if (body.action === "finish" && row.generation_state !== "ready")
        throw new Error("workbook_required");
      const update = await admin
        .from("member_onboardings")
        .update({ step: body.action === "finish" ? "completed" : "dismissed" })
        .eq("id", row.id)
        .eq("tenant_id", caller.tenantId)
        .eq("user_id", caller.userId);
      if (update.error) throw new Error("onboarding_unavailable");
      row = (await getMemberOnboarding(caller))!;
    }
    return NextResponse.json(
      { onboarding: serializeMemberOnboarding(row) },
      { headers },
    );
  } catch (error) {
    console.error("[onboarding] action failed", error);
    const allowed = new Set([
      "office_required",
      "office_access_changed",
      "onboarding_not_ready",
      "budget_rows_invalid",
      "budget_cells_invalid",
      "workbook_required",
      "workbook_request_already_used",
    ]);
    const code =
      error instanceof Error && allowed.has(error.message)
        ? error.message
        : "onboarding_action_failed";
    return NextResponse.json({ error: code }, { status: 409, headers });
  }
}
