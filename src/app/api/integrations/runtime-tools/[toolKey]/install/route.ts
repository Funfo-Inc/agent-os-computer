import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  getRuntimeTool,
  type InstallStage,
  installRuntimeTool,
  type RuntimeToolKey,
} from "@/lib/api/runtime-tools";
import { normalizeLocale } from "@/lib/i18n/locales";
import { supabaseServer } from "@/lib/supabase/server";
import {
  claimRuntimeToolInstall,
  completeRuntimeToolInstall,
  heartbeatRuntimeToolInstall,
  RUNTIME_TOOL_INSTALL_HEARTBEAT_MS,
  updateRuntimeToolInstallStage,
} from "@/lib/api/runtime-tool-installs";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Runtime tool installs can run 90s+ on a cold VM (apt packages, npm CLIs,
// skill imports, and post-install agent creation). Match the same envelope as
// the runtime-create route so we don't get killed mid-install.
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/integrations/runtime-tools/[toolKey]/install
 *
 * Installs a Runtime tool into the current workspace's agent computer. Responds
 * with a Server-Sent Events stream — same
 * shape as `POST /api/admin/tenants/[id]/runtime`:
 *
 *   - `{type:"stage", stage:"detect|allow-network|download|install|import-skills|create-agent|verify|done"}`
 *     for each transition.
 *   - `{type:"result", ok:true, alreadyInstalled:boolean}` once verified.
 *
 * Body: `{ createAgent?, upgradePlan?, update? }`. `update: true` reinstalls a
 * CLI that is already installed, which takes its latest release.
 *   - `{type:"result", ok:false, stage, error}` on failure.
 *
 * Concurrency: the route claims a row in `public.runtime_tool_installs`
 * (partial unique index on `status='running'`) before doing any apt work.
 * A concurrent click — same tab, second tab, or another workspace member
 * — gets a 409 with the in-flight install's metadata so the UI can attach
 * to the existing install instead of kicking off a duplicate.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ toolKey: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  // Installs mutate the shared runtime (packages, egress policy, skills) for
  // every agent in the workspace, so restrict them to owners/admins. Members
  // may still post here from the specialist gallery's "Add to team": with
  // `requireInstalled` set, `installRuntimeTool` throws before mutating
  // anything unless the tool is already on the runtime, in which case only
  // the per-member post-install (their own specialist agent) runs.
  const canInstallTools = tenant.role === "owner" || tenant.role === "admin";

  const { toolKey } = await params;
  const tool = getRuntimeTool(toolKey);
  if (!tool) {
    return NextResponse.json(
      { error: `unknown runtime tool: ${toolKey}` },
      { status: 404, headers: NO_STORE },
    );
  }
  if (tool.status !== "available") {
    return NextResponse.json(
      { error: `runtime tool "${toolKey}" is not yet available for install` },
      { status: 409, headers: NO_STORE },
    );
  }

  // Per-install options from the client. `createAgent` is honored by the Lark
  // post-install: `false` installs the CLI + skills without auto-creating the
  // managed agent. Default to `true` to preserve the original behavior for any
  // caller that posts no body.
  const installOptions = (await request
    .json()
    .catch(() => ({}))) as { createAgent?: unknown; upgradePlan?: unknown; update?: unknown };
  const createAgent = installOptions.createAgent !== false;
  // `update` reinstalls a CLI that is already there, taking its latest release
  // (Settings → CLI's Update button). Owner/admin only; it never seeds an agent.
  const update = installOptions.update === true;
  if (update && !canInstallTools) {
    return NextResponse.json(
      { error: "Only an agent computer owner or admin can update CLI tools." },
      { status: 403, headers: NO_STORE },
    );
  }
  // `upgradePlan` is honored by the Browser post-install. Opt-IN (note the
  // inverted default vs `createAgent`): resizing the runtime doubles the
  // workspace's bill and restarts the container, so a caller that posts no body
  // must never trigger it. Only an owner/admin may resize the shared runtime.
  const upgradePlan = installOptions.upgradePlan === true && canInstallTools;

  // Any agent the post-install seeds (the managed Lark agent) is rendered in
  // the operator's language. Resolve it from the authenticated user's profile;
  // `normalizeLocale` falls back to the default for an unset/unknown value.
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  const locale = normalizeLocale(user?.user_metadata?.locale);

  // Try to claim the install slot before opening the SSE stream. If another
  // install is already in flight we respond with a plain JSON 409 (no SSE);
  // the UI knows how to re-attach using the GET runtime-tools poll.
  let installId: string;
  try {
    const claim = await claimRuntimeToolInstall({
      tenantId: tenant.tenantId,
      toolKey: toolKey as RuntimeToolKey,
      startedBy: tenant.userId,
    });
    if (!claim.claimed) {
      return NextResponse.json(
        {
          error: "install already in progress",
          installing: {
            id: claim.existing.id,
            toolKey: claim.existing.toolKey,
            stage: claim.existing.stage,
            startedAt: claim.existing.startedAt,
            startedBy: claim.existing.startedBy,
          },
        },
        { status: 409, headers: NO_STORE },
      );
    }
    installId = claim.install.id;
  } catch (err) {
    console.error(
      `[runtime-tools/install] ${tenant.tenantId} ${toolKey} claim failed`,
      err,
    );
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const writeRaw = (raw: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(raw));
        } catch (err) {
          // Client disconnected. We deliberately keep doing DB updates +
          // apt work — the install needs to finish so the next page load
          // sees a clean state — but we stop trying to write SSE frames.
          if (!closed) {
            console.warn(
              `[runtime-tools/install] ${tenant.tenantId} ${toolKey} stream enqueue failed`,
              err,
            );
          }
          closed = true;
        }
      };
      const writeEvent = (chunk: object) => {
        writeRaw(`data: ${JSON.stringify(chunk)}\n\n`);
      };

      // Same padding + keepalive trick as the runtime-create route. The dev
      // server / workspace proxy refuses to flush until ~1-2KB of bytes
      // are queued; the heartbeat keeps the connection alive across the
      // long package-install pause.
      writeRaw(`: ${" ".repeat(2048)}\n\n`);
      const sseHeartbeat = setInterval(() => writeRaw(`: keepalive\n\n`), 3_000);

      // DB heartbeat is independent of SSE — it must keep ticking even
      // after the client disconnects so a reload can distinguish "still
      // running" from "crashed and stale".
      const dbHeartbeat = setInterval(() => {
        void heartbeatRuntimeToolInstall(installId);
      }, RUNTIME_TOOL_INSTALL_HEARTBEAT_MS);

      let lastStage: InstallStage | null = null;
      const onStage = (stage: InstallStage) => {
        lastStage = stage;
        writeEvent({ type: "stage", stage });
        // Best-effort DB update — `updateRuntimeToolInstallStage` swallows
        // its own errors so we don't bring down the install if Supabase
        // hiccups mid-apt.
        void updateRuntimeToolInstallStage(installId, stage);
      };

      try {
        const result = await installRuntimeTool(
          tenant.tenantId,
          toolKey as RuntimeToolKey,
          onStage,
          {
            tenantId: tenant.tenantId,
            createAgent,
            upgradePlan,
            locale,
            ownerUserId: tenant.userId,
            requireInstalled: !canInstallTools,
            update,
          },
        );
        await completeRuntimeToolInstall(installId, {
          kind: "succeeded",
          alreadyInstalled: result.alreadyInstalled,
        });
        writeEvent({
          type: "result",
          ok: true,
          alreadyInstalled: result.alreadyInstalled,
          key: toolKey,
        });
      } catch (err) {
        console.error(
          `[runtime-tools/install] ${tenant.tenantId} ${toolKey} failed`,
          err,
        );
        const message = err instanceof Error ? err.message : String(err);
        await completeRuntimeToolInstall(installId, {
          kind: "failed",
          stage: lastStage,
          error: message,
        });
        writeEvent({
          type: "result",
          ok: false,
          key: toolKey,
          stage: lastStage,
          error: message,
        });
      } finally {
        clearInterval(sseHeartbeat);
        clearInterval(dbHeartbeat);
        closed = true;
        try {
          controller.close();
        } catch {
          // Already closed by the client side; nothing to do.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
