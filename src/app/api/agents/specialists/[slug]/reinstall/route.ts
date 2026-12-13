import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  claimRuntimeToolInstall,
  completeRuntimeToolInstall,
  heartbeatRuntimeToolInstall,
  RUNTIME_TOOL_INSTALL_HEARTBEAT_MS,
  updateRuntimeToolInstallStage,
} from "@/lib/api/runtime-tool-installs";
import { installRuntimeTool, type InstallStage, type RuntimeToolKey } from "@/lib/api/runtime-tools";
import { normalizeLocale } from "@/lib/i18n/locales";
import {
  readExpectedVersion,
  specialistVersionSkewResponse,
} from "@/lib/specialists/version-skew";
import {
  SpecialistOwnedElsewhereError,
  specialistInstanceBelongsToSomeoneElse,
} from "@/lib/specialists/instance-owner";
import { specialistUserSlug } from "@/lib/specialists/seed-agents";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Reinstall re-runs the tool install (binary present ⇒ skips download, re-runs
// post-install), which can still take a while on a cold VM.
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/agents/specialists/[slug]/reinstall
 *
 * Apply an update to a CLI-provisioned specialist (Lark, Browser, Reviews) by
 * re-running its runtime-tool install: the binary is refreshed (or skipped if
 * present), skills are re-imported, and the post-install re-syncs the caller's
 * per-member agent and re-stamps `template_version`. This is the CLI apply path
 * behind the hub's update badge ("always via install stream").
 *
 * Non-streaming: awaits the install and returns JSON. `instant` specialists
 * 409 — they apply via `.../apply`.
 * Concurrency: shares the `runtime_tool_installs` claim, so a click that races
 * an in-flight install for the same tool gets a 409. The claim is kept warm
 * while the install runs: one with no heartbeat for a minute is reaped as
 * crashed, which would let a second install of the same tool start beside it.
 * The running row is also what the Talent pool reads after a reload to show
 * the update as still going.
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
  // The CLI half of the same skew guard the apply route carries — a reinstall
  // re-stamps `template_version`, so a skewed one re-stamps the OLD version and
  // reads as a successful update (version-skew.ts). The body is optional here:
  // this route took none before, and callers that send nothing still work.
  const skew = specialistVersionSkewResponse(
    template,
    readExpectedVersion(await req.json().catch(() => null)),
  );
  if (skew) return skew;
  if (template.provision.kind !== "cli") {
    return NextResponse.json(
      { error: "this specialist updates in place, not through reinstall", provision: template.provision.kind },
      { status: 409, headers: NO_STORE },
    );
  }
  const toolKey = template.provision.toolKey as RuntimeToolKey;

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  // Members may reinstall (that's how their instance picks up updates, and how
  // "Add to team" works once the tool is present), but only owners/admins may
  // put a missing binary on the shared runtime — `requireInstalled` makes
  // `installRuntimeTool` throw before mutating anything in that case.
  const canInstallTools = tenant.role === "owner" || tenant.role === "admin";

  // A per-member instance handed to someone else keeps the slug made from its
  // first owner's id, so "the caller's instance" can be another person's agent
  // by now. Refused here, before the claim: nothing is installed, imported or
  // re-synced. The post-installs check again right before their own write.
  if (
    await specialistInstanceBelongsToSomeoneElse(
      tenant.tenantId,
      specialistUserSlug(template, tenant.userId),
      tenant.userId,
    )
  ) {
    return NextResponse.json(
      { error: new SpecialistOwnedElsewhereError().message },
      { status: 409, headers: NO_STORE },
    );
  }

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  const locale = normalizeLocale(user?.user_metadata?.locale);

  let installId: string;
  try {
    const claim = await claimRuntimeToolInstall({
      tenantId: tenant.tenantId,
      toolKey,
      startedBy: tenant.userId,
    });
    if (!claim.claimed) {
      return NextResponse.json(
        { error: "install already in progress", installing: { toolKey: claim.existing.toolKey, stage: claim.existing.stage } },
        { status: 409, headers: NO_STORE },
      );
    }
    installId = claim.install.id;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }

  const heartbeat = setInterval(() => {
    void heartbeatRuntimeToolInstall(installId);
  }, RUNTIME_TOOL_INSTALL_HEARTBEAT_MS);
  let lastStage: InstallStage | null = null;
  const onStage = (stage: InstallStage) => {
    lastStage = stage;
    void updateRuntimeToolInstallStage(installId, stage);
  };
  try {
    const result = await installRuntimeTool(
      tenant.tenantId,
      toolKey,
      onStage,
      {
        tenantId: tenant.tenantId,
        createAgent: true,
        locale,
        ownerUserId: tenant.userId,
        requireInstalled: !canInstallTools,
      },
    );
    await completeRuntimeToolInstall(installId, {
      kind: "succeeded",
      alreadyInstalled: result.alreadyInstalled,
    });
    return NextResponse.json(
      { ok: true, toolKey, toVersion: template.version, alreadyInstalled: result.alreadyInstalled },
      { status: 200, headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await completeRuntimeToolInstall(installId, { kind: "failed", stage: lastStage, error: message });
    // The instance was handed to someone else while this ran (the check above
    // covers the usual case): the agent itself was left alone.
    const status = err instanceof SpecialistOwnedElsewhereError ? 409 : 502;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  } finally {
    clearInterval(heartbeat);
  }
}
