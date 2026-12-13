import { NextResponse, type NextRequest } from "next/server";

import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import {
  claimRuntimeToolInstall,
  completeRuntimeToolInstall,
  heartbeatRuntimeToolInstall,
  listActiveRuntimeToolInstalls,
  RUNTIME_TOOL_INSTALL_HEARTBEAT_MS,
  updateRuntimeToolInstallStage,
} from "@/lib/api/runtime-tool-installs";
import { cliUpdateAvailable, fetchLatestCliVersion } from "@/lib/api/runtime-tool-versions";
import {
  getRuntimeTool,
  getRuntimeToolStatuses,
  installRuntimeTool,
  RUNTIME_TOOL_CATALOG,
  type InstallStage,
  type RuntimeToolKey,
} from "@/lib/api/runtime-tools";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Same envelope as the Settings install route: a cold install runs minutes.
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/cli-tools
 *
 * Runtime-only callback: the control-plane half of the 管理者's admin-only
 * `cli_manage` tool (apps/mastra-runtime/src/tools/cli-manage.ts). Body:
 * `{ tenantId, actingUserId, agentSlug, action: "list" | "install" | "update",
 * toolKey? }`.
 *
 *  - `list` — every CLI on Settings → CLI with its install state, installed
 *    and latest versions, and any install in flight.
 *  - `install` / `update` — the Settings button's path, synchronously: the
 *    same install lock (`runtime_tool_installs`, so the Settings page shows
 *    the run and a second click gets the 409), `installRuntimeTool`, and its
 *    skill re-import. Never seeds a specialist agent.
 *
 * Authorization: the gateway secret proves the calling runtime; the ACTING
 * USER must be an owner/admin (the people Settings → CLI lets install), and the
 * calling agent must be the 管理者 — the runtime only attaches the tool there,
 * and this refuses a call from anywhere else rather than trusting that.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { actor } = authorized;
  if (actor.tenantRole !== "owner" && actor.tenantRole !== "admin") {
    return error("Only agent computer owners and admins can manage CLIs.", 403);
  }
  if (!isAdminAgentSlug(actor.agentSlug)) {
    return error("CLIs can only be managed through the agent computer's admin agent.", 403);
  }

  const action = stringValue(body?.action);
  if (action === "list") {
    return NextResponse.json({ tools: await listCliTools(actor.tenantId) }, { headers: NO_STORE });
  }
  if (action !== "install" && action !== "update") {
    return error("action must be list, install or update", 400);
  }

  const toolKey = stringValue(body?.toolKey);
  const tool = toolKey ? getRuntimeTool(toolKey) : null;
  if (!tool || !tool.cli) {
    return error(
      `unknown CLI '${toolKey ?? ""}'. Call cli_manage with action "list" for the keys.`,
      404,
    );
  }
  if (tool.status !== "available") {
    return error(`${tool.label} is not available to install yet.`, 409);
  }

  let claim: Awaited<ReturnType<typeof claimRuntimeToolInstall>>;
  try {
    claim = await claimRuntimeToolInstall({
      tenantId: actor.tenantId,
      toolKey: tool.key,
      startedBy: actor.actingUserId,
    });
  } catch (err) {
    return error(err instanceof Error ? err.message : String(err), 500);
  }
  if (!claim.claimed) {
    const running = getRuntimeTool(claim.existing.toolKey)?.label ?? claim.existing.toolKey;
    return error(
      `${running} is already being installed or updated (started ${claim.existing.startedAt}). Only one CLI install runs at a time — try again when it finishes.`,
      409,
    );
  }
  const installId = claim.install.id;

  // The row's heartbeat is what tells the Settings page this run is alive.
  const heartbeat = setInterval(() => {
    void heartbeatRuntimeToolInstall(installId);
  }, RUNTIME_TOOL_INSTALL_HEARTBEAT_MS);
  let lastStage: InstallStage | null = null;
  try {
    const result = await installRuntimeTool(
      actor.tenantId,
      tool.key as RuntimeToolKey,
      (stage) => {
        lastStage = stage;
        void updateRuntimeToolInstallStage(installId, stage);
      },
      {
        tenantId: actor.tenantId,
        createAgent: false,
        upgradePlan: false,
        ownerUserId: actor.actingUserId,
        update: action === "update",
      },
    );
    await completeRuntimeToolInstall(installId, {
      kind: "succeeded",
      alreadyInstalled: result.alreadyInstalled,
    });
    return NextResponse.json(
      {
        ok: true,
        action,
        key: tool.key,
        label: tool.label,
        alreadyInstalled: result.alreadyInstalled,
        previousVersion: result.previousVersion,
        version: result.version,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[runtime/cli-tools] ${actor.tenantId} ${action} ${tool.key} failed`, err);
    await completeRuntimeToolInstall(installId, { kind: "failed", stage: lastStage, error: message });
    return error(`${tool.label} ${action} failed${lastStage ? ` at ${lastStage}` : ""}: ${message}`, 500);
  } finally {
    clearInterval(heartbeat);
  }
}

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

async function listCliTools(tenantId: string) {
  const [statuses, active] = await Promise.all([
    getRuntimeToolStatuses(tenantId, { tenantId }),
    listActiveRuntimeToolInstalls(tenantId).catch(() => []),
  ]);
  return Promise.all(
    RUNTIME_TOOL_CATALOG.filter((tool) => tool.cli && tool.status === "available").map(
      async (tool) => {
        const state = statuses.find((s) => s.key === tool.key);
        const installed = state?.installed === true;
        const version = state?.version ?? null;
        const latestVersion =
          installed && tool.version ? await fetchLatestCliVersion(tool.version.latest) : null;
        const running = active.find((row) => row.toolKey === tool.key);
        return {
          key: tool.key,
          label: tool.label,
          description: tool.description,
          installed,
          version,
          latestVersion,
          updateAvailable: cliUpdateAvailable(version, latestVersion),
          installing: running ? { stage: running.stage, startedAt: running.startedAt } : null,
        };
      },
    ),
  );
}
