import "server-only";

import {
  deleteRuntimeAgent,
  deleteSupabaseAgent,
  loadRuntimeAgents,
  purgeAgentMemoryThreads,
} from "@/lib/api/runtime-agents";
import { invalidateTenantRuntimeCache, loadTenantRuntime, setRuntimePlan } from "@/lib/runtime/client";
import { runtimeProviderCan, runtimeSizeDefaults } from "@/lib/runtime/driver-registry";
import { ensureSpecialistAgent } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import { browserUninstallPlanAction } from "./runtime-tools-browser-plan";

import type { RuntimeToolInstallContext } from "./runtime-tools";

const BROWSER_AGENT_SLUG = "browser";

/**
 * Remove the managed Browser specialist on uninstall (mirrors the Lark
 * uninstall). Best-effort: a missing agent or a runtime without the delete
 * route shouldn't block the uninstall.
 */
async function deleteBrowserAgent(tenantId: string): Promise<void> {
  const agents = await loadRuntimeAgents(tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) return;
  const existing = agents.agents.find((a) => a.slug === BROWSER_AGENT_SLUG);
  if (!existing) {
    await deleteSupabaseAgent(tenantId, BROWSER_AGENT_SLUG).catch(() => undefined);
    return;
  }
  const deleted = await deleteRuntimeAgent(tenantId, BROWSER_AGENT_SLUG);
  if (deleted.ok) {
    await purgeAgentMemoryThreads(tenantId, BROWSER_AGENT_SLUG).catch(() => undefined);
    await deleteSupabaseAgent(tenantId, BROWSER_AGENT_SLUG).catch(() => undefined);
  }
}

// Browser integration post-install / post-uninstall. The browser bits (headless
// Chromium) are BAKED INTO the runtime image, so unlike lark-cli there is nothing
// to download — "install" just writes an activation marker. The browser_* tools
// themselves are always resolvable in the runtime (see
// apps/mastra-runtime/src/tools/browser.ts).
//
// The compute-plan upgrade is OPT-IN (`context.upgradePlan`), not automatic.
// Chromium wants more headroom than the default 2 vCPU / 4 GB box, but resizing
// doubles the workspace's monthly bill and restarts the container, so it is the
// owner's call — presented at install time, and changeable afterwards in
// Settings → Runtime. Declining costs headroom, not the feature.
//
// Whether the tenant gets a plan back on uninstall is decided from what the
// install RECORDED, never assumed. Unconditionally resetting to the default
// plan (what this used to do) silently downgraded any workspace that had chosen
// a bigger box for its own reasons and then removed Browser.

/**
 * Apply a compute plan to the tenant and record it so the tier
 * survives a re-provision and the next call can short-circuit. No-op for
 * a provider without plans (the local edition has no plan concept).
 *
 * `tolerateResizeError` is for the uninstall path: the resize is a Recreate that
 * health-waits, and the uninstall route has a tighter budget — but the provider's
 * scale call itself has already taken effect by the time a health-wait times out,
 * so we still persist the new plan and let uninstall complete.
 */
async function applyTenantPlan(
  tenantId: string,
  plan: string,
  opts: {
    tolerateResizeError: boolean;
    /**
     * Provenance to merge into `provider_metadata.browserPlanBump`: the plan we
     * moved away from, so uninstall can put it back — or `null` to clear it,
     * meaning nothing is owed. Omit to leave the record untouched.
     */
    bump?: { from: string } | null;
  },
): Promise<void> {
  const record = await loadTenantRuntime(tenantId);
  if (!runtimeProviderCan(record.provider, "resize")) {
    console.warn(
      `[runtime-tools/browser] ${tenantId} runtime provider is ${record.provider}; skipping plan change (no compute plans).`,
    );
    return;
  }

  let applied = plan;
  try {
    applied = await setRuntimePlan(record, plan);
  } catch (err) {
    if (!opts.tolerateResizeError) throw err;
    // The scale call applies the plan even if the post-resize health wait timed
    // out; record the intended plan and move on so uninstall isn't blocked.
    console.warn(
      `[runtime-tools/browser] ${tenantId} plan resize to ${plan} did not confirm healthy in time; the resize was still requested.`,
      err,
    );
  }

  // Merge deploymentPlan into provider_metadata (don't clobber serviceId/volumeId/etc).
  const admin = supabaseAdmin();
  const { data: row } = await admin
    .from("workspace_runtimes")
    .select("provider_metadata")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const metadata = (row?.provider_metadata ?? {}) as Record<string, Json>;
  const nextMetadata: Record<string, Json> = {
    ...metadata,
    deploymentPlan: applied,
  };
  if (opts.bump !== undefined) {
    if (opts.bump === null) delete nextMetadata.browserPlanBump;
    else nextMetadata.browserPlanBump = { from: opts.bump.from, to: applied };
  }
  await admin
    .from("workspace_runtimes")
    .update({
      provider_metadata: nextMetadata,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", tenantId);
  // The stored plan changed — drop the memoized runtime record so later reads
  // (and a re-provision) see the new tier immediately.
  invalidateTenantRuntimeCache(tenantId);
}

/**
 * Forget that this integration owns a plan bump, without touching the plan
 * itself. Metadata-only: a plan change is a Recreate, so anything
 * that just needs to update bookkeeping must not go through `applyTenantPlan`.
 */
async function clearBrowserPlanClaim(
  tenantId: string,
  metadata: Record<string, Json>,
): Promise<void> {
  const next = { ...metadata };
  delete next.browserPlanBump;
  await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ provider_metadata: next, updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId);
  invalidateTenantRuntimeCache(tenantId);
}

/** The plan a tenant is on right now, or null when nothing is recorded. */
async function currentTenantPlan(tenantId: string): Promise<string | null> {
  const { data } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("provider_metadata")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const metadata = (data?.provider_metadata ?? {}) as {
    deploymentPlan?: unknown;
  };
  return typeof metadata.deploymentPlan === "string" ? metadata.deploymentPlan : null;
}

export async function installBrowserPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  context.onStage("install");
  const target = runtimeSizeDefaults()?.browserPlan ?? null;
  const current = await currentTenantPlan(context.tenantId);
  // Only resize when the owner asked for it, and only when it would actually
  // move: re-running the install on a workspace already on the browser plan
  // must not record a bump it did not make (which would later hand the plan
  // "back" to a smaller one the tenant never had).
  if (context.upgradePlan && target && current !== target) {
    await applyTenantPlan(context.tenantId, target, {
      tolerateResizeError: false,
      bump: current ? { from: current } : undefined,
    });
  }

  // Create the managed Browser specialist (opt-out, like Lark). The browser_*
  // tools are always resolvable in the runtime, so the agent is usable as soon
  // as the plan bump above lands. Adding a specialist puts it on the CALLER's
  // team: passing `ownerUserId` makes `ensureSpecialistAgent` create a per-member
  // `browser-<hash>` agent owned by + private to the installer (no caller →
  // legacy workspace-scoped, public). ensureSpecialistAgent mirrors it into the
  // roster.
  if (context.createAgent) {
    const template = getSpecialistTemplate("browser");
    if (template) {
      context.onStage("create-agent");
      await ensureSpecialistAgent(template, context.tenantId, context.locale, {
        ownerUserId: context.ownerUserId,
      });
    }
  }
}

export async function uninstallBrowserPostUninstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  await deleteBrowserAgent(context.tenantId);

  // Give back ONLY a plan this integration took. No recorded bump means the
  // workspace is on a plan it chose (or never left the default) — resizing it
  // here would be us shrinking someone else's box.
  const { data } = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("provider_metadata")
    .eq("tenant_id", context.tenantId)
    .maybeSingle();
  const metadata = (data?.provider_metadata ?? {}) as Record<string, Json> & {
    deploymentPlan?: unknown;
    browserPlanBump?: { from?: unknown; to?: unknown };
  };
  const decision = browserUninstallPlanAction(metadata);
  if (decision.action === "none") return;
  if (decision.action === "clear") {
    // The owner has since moved the plan themselves. Drop our claim WITHOUT a
    // resize — a plan change is a Recreate, so "resizing to the plan
    // it already has" would restart the container for nothing.
    await clearBrowserPlanClaim(context.tenantId, metadata);
    return;
  }
  await applyTenantPlan(context.tenantId, decision.plan, {
    tolerateResizeError: true,
    bump: null,
  });
}
