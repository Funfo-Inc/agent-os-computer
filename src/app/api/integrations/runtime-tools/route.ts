import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  RUNTIME_TOOL_CATALOG,
  getRuntimeToolStatuses,
  runtimeToolRequiredItems,
  runtimeToolSupportsUninstall,
} from "@/lib/api/runtime-tools";
import { cliUpdateAvailable, fetchLatestCliVersion } from "@/lib/api/runtime-tool-versions";
import { listActiveRuntimeToolInstalls } from "@/lib/api/runtime-tool-installs";
import { runtimeSizeDefaults } from "@/lib/runtime/driver-registry";
import { runtimePlanById } from "@/lib/runtime/plans";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// `getRuntimeToolStatuses` issues one `dpkg-query` exec; in the worst case
// that's a cold agent computer's warmup (~10–20s) plus the exec round-trip. 30s
// matches the rest of the integrations routes.
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/integrations/runtime-tools
 *
 * Returns the catalog of optional runtime tools for the current workspace
 * plus per-tool install state. Shape kept intentionally flat so the
 * Integrations page can render a card grid without joining shapes.
 *
 * Each tool carries two orthogonal flags:
 *   - `installed` — apt-side: does dpkg-query report every package present?
 *   - `installing` — control-plane side: is there a `status='running'` row
 *     in `public.runtime_tool_installs` for this tenant+tool? Survives
 *     reload / cold start; the UI uses it to re-attach to in-flight
 *     installs.
 *
 * Errors fall back to `installed: null` (probe failed) — the UI uses that
 * to show a "Could not detect — retry" affordance instead of locking the
 * user out of installs entirely. The catalog itself never depends on the
 * agent computer, so we always return tool metadata even if the probe fails.
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  type InstallingState = {
    id: string;
    stage: string | null;
    startedAt: string;
    startedBy: string | null;
  };

  type ToolPayload = {
    key: string;
    label: string;
    description: string;
    size: string;
    duration: string;
    status: "available" | "comingSoon";
    /** Genuine CLI install vs activation-style tool (drives which surfaces list it). */
    cli: boolean;
    installed: boolean | null;
    missingPackages: string[];
    /** Installed CLI version (null when not installed or unreadable). */
    version: string | null;
    /** Newest published version, read only for installed CLIs (null when unknown). */
    latestVersion: string | null;
    /** The installed CLI is behind `latestVersion`; Update reinstalls the latest. */
    updateAvailable: boolean;
    /** Whether this tool exposes an uninstall path (drives the UI button). */
    canUninstall: boolean;
    /**
     * `null` when no install is currently in flight. Otherwise this carries
     * the running install row so the UI can disable the button + display
     * the last reported stage even after a page reload.
     */
    installing: InstallingState | null;
    /**
     * Set only for tools whose install can offer a compute-plan upgrade
     * (currently just Browser). The install dialog uses it to show the owner
     * exactly what changing plans would cost BEFORE they agree — the upgrade is
     * opt-in, so they need the real numbers, not a warning.
     */
    planUpgrade: {
      current: { id: string; vcpu: number; memoryGb: number; monthlyUsd: number } | null;
      recommended: {
        id: string;
        vcpu: number;
        memoryGb: number;
        monthlyUsd: number;
      } | null;
    } | null;
  };

  const shouldProbe = request.nextUrl.searchParams.get("probe") !== "0";

  // Current compute plan, for the Browser card's opt-in upgrade. Read from the
  // stored runtime record rather than the provider so a sleeping tenant doesn't
  // have to wake to render the page; a missing row just yields `null`, and the
  // dialog then omits the comparison instead of guessing.
  const runtimeRow = await supabaseAdmin()
    .from("workspace_runtimes")
    .select("provider_metadata")
    .eq("tenant_id", tenant.tenantId)
    .maybeSingle();
  const sizeDefaults = runtimeSizeDefaults();
  const currentPlanId =
    (runtimeRow.data?.provider_metadata as { deploymentPlan?: unknown } | null)
      ?.deploymentPlan;
  const currentPlan = runtimePlanById(
    typeof currentPlanId === "string" ? currentPlanId : sizeDefaults?.plan,
  );
  const browserPlan = runtimePlanById(sizeDefaults?.browserPlan);

  // The dpkg-query probe and the Supabase install-state lookup are
  // independent — fire both in parallel so a slow agent computer never blocks the
  // "installing" overlay (and vice versa).
  const [installStateResult, activeInstallsResult] = await Promise.allSettled([
    shouldProbe
      ? getRuntimeToolStatuses(tenant.tenantId, { tenantId: tenant.tenantId })
      : Promise.resolve(null),
    listActiveRuntimeToolInstalls(tenant.tenantId),
  ]);

  const installState =
    installStateResult.status === "fulfilled" ? installStateResult.value : null;
  const probeError =
    installStateResult.status === "rejected"
      ? installStateResult.reason instanceof Error
        ? installStateResult.reason.message
        : String(installStateResult.reason)
      : null;
  const activeInstalls =
    activeInstallsResult.status === "fulfilled" ? activeInstallsResult.value : [];
  if (activeInstallsResult.status === "rejected") {
    console.warn(
      `[runtime-tools] ${tenant.tenantId} listActiveRuntimeToolInstalls failed`,
      activeInstallsResult.reason,
    );
  }

  // The newest published version, only for CLIs that are installed: that is
  // all an Update offer needs, and it keeps registry reads off other pages.
  const latestVersions = new Map(
    await Promise.all(
      RUNTIME_TOOL_CATALOG.map(async (tool) => {
        const installed = installState?.find((s) => s.key === tool.key)?.installed === true;
        const latest =
          installed && tool.version ? await fetchLatestCliVersion(tool.version.latest) : null;
        return [tool.key, latest] as const;
      }),
    ),
  );

  const tools: ToolPayload[] = RUNTIME_TOOL_CATALOG.map((tool) => {
    const state = installState?.find((s) => s.key === tool.key);
    const version = state?.version ?? null;
    const latestVersion = latestVersions.get(tool.key) ?? null;
    const active = activeInstalls.find((row) => row.toolKey === tool.key);
    return {
      key: tool.key,
      label: tool.label,
      description: tool.description,
      size: tool.size,
      duration: tool.duration,
      status: tool.status,
      cli: tool.cli,
      // `null` signals "probe failed" to the UI; install button stays
      // disabled with a retry affordance until we can determine state.
      installed: state ? state.installed : null,
      missingPackages: state?.missingPackages ?? runtimeToolRequiredItems(tool),
      version,
      latestVersion,
      updateAvailable: cliUpdateAvailable(version, latestVersion),
      canUninstall: runtimeToolSupportsUninstall(tool),
      // Same plan for everyone already on it: when the tenant is on (or above)
      // the browser plan there is nothing to offer, so send `null` and the
      // dialog shows no upgrade choice at all.
      planUpgrade:
        tool.key === "browser" && browserPlan && currentPlan?.id !== browserPlan.id
          ? { current: currentPlan, recommended: browserPlan }
          : null,
      installing: active
        ? {
            id: active.id,
            stage: active.stage,
            startedAt: active.startedAt,
            startedBy: active.startedBy,
          }
        : null,
    };
  });

  return NextResponse.json(
    {
      tenant: {
        id: tenant.tenantId,
        slug: tenant.tenantSlug,
        runtimeId: tenant.runtimeId,
        runtimeUrl: tenant.runtimeUrl,
      },
      tools,
      probe: {
        ok: shouldProbe ? probeError === null : true,
        error: probeError,
        skipped: !shouldProbe,
      },
    },
    { headers: NO_STORE },
  );
}
