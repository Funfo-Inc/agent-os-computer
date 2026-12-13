import { serverEnv } from "@/env";
import {
  type ProvisioningStage,
  provisionWorkspaceRuntime,
} from "@/lib/api/runtime-provisioning";
import {
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";
import {
  destroyTenantRuntime,
  loadTenantRuntime,
  probeRuntimeStatus,
} from "@/lib/runtime/client";
import { defaultRuntimeProvider } from "@/lib/runtime/driver-registry";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Same envelope as POST /api/admin/tenants for fresh-workspace provisioning:
// creating the computer and waiting for it to boot can take a few minutes.
export const maxDuration = 800;

/**
 * POST /api/admin/tenants/[tenantId]/runtime
 *
 * Provisions (or re-provisions) the agent computer for an *existing*
 * workspace whose runtime is absent or failed: Settings → Runtime renders a
 * Create runtime button that hits this endpoint. (Tearing a runtime down is
 * no longer a standalone action — that only happens as part of deleting the
 * whole workspace via DELETE /api/admin/tenants/[tenantId].)
 *
 * The response is a Server-Sent Events stream
 * (`Content-Type: text/event-stream`). Each event is a JSON-encoded payload
 * with no `event:` tag (default event), one of:
 *   - `{"type":"stage","stage":"warmup"}` for each transition through
 *     `PROVISIONING_STAGES`.
 *   - `{"type":"result","ok":true,"runtime":{...},"warning":null}` once the
 *     runtime is live.
 *   - `{"type":"result","ok":false,"stage":"...","error":"...","runtimeUrl":"..."}`
 *     on hard failure.
 *
 * Why SSE over NDJSON: `next dev` / the workspace proxy were buffering
 * `application/x-ndjson` responses (waiting for the body to close before
 * forwarding to the browser), which made the UI appear stuck on a single
 * stage for minutes even though the server had already progressed several
 * stages further. `text/event-stream` is recognised by every layer as
 * unbufferable. We additionally:
 *   - Write a 2KB padding comment line on connect to force any TCP-level
 *     send buffer to flush past its watermark.
 *   - Send a SSE comment line (`: keepalive\n\n`) every 3 seconds during the
 *     long install phases so the connection has steady byte flow.
 *
 * The response status is always 200 — the success/failure signal lives in
 * the final `result` payload. Treating a 502 as the failure channel would
 * force us to delay headers until the run completed, defeating the streaming.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  serverEnv();

  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "owner");
  if (!guard.ok) return guard.response;

  const admin = supabaseAdmin();

  const { data: tenant, error: tenantError } = await admin
    .from("tenants")
    .select("id, slug")
    .eq("id", tenantId)
    .maybeSingle();
  if (tenantError) return jsonError(tenantError.message, 500);
  if (!tenant) return jsonError("tenant not found", 404);

  const { data: existingRuntime, error: existingError } = await admin
    .from("workspace_runtimes")
    .select("status, runtime_provider")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (existingError) return jsonError(existingError.message, 500);

  // A runtime already live on the provider this build creates on is a genuine
  // no-op (409). A runtime live on a *different* (retired) provider is a forced
  // migration: we tear the old one down below and re-provision fresh.
  const isProviderMigration =
    !!existingRuntime?.runtime_provider &&
    existingRuntime.runtime_provider !== defaultRuntimeProvider();
  // A row marked `active` is normally a genuine no-op (409). But a row can be
  // left dangling — still reading `active` while pointing at a provider
  // service that was deleted out-of-band (manual dashboard delete, a
  // half-finished destroy/re-provision). Confirm the service actually exists
  // before refusing: a missing service is re-provisionable. We tear down any
  // surviving service/volume below and provision fresh.
  let serviceMissing = false;
  if (existingRuntime && existingRuntime.status === "active" && !isProviderMigration) {
    const live = await loadTenantRuntime(tenantId)
      .then((record) => probeRuntimeStatus(record))
      .catch(() => null);
    if (live?.status === "not_found") {
      serviceMissing = true;
    } else {
      return jsonError("agent computer is already active.", 409);
    }
  }

  // Re-push the existing published agent index when one is present (preserves
  // agent definitions on a fresh re-provision); seed defaults only for a truly
  // empty workspace.
  const { count: agentCount } = await admin
    .from("agents")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId);
  const reseedAgents = (agentCount ?? 0) === 0;

  // Seeded defaults are rendered in the operator's language. Only resolve it
  // when we'll actually insert defaults (empty workspace); a re-push of the
  // existing index doesn't touch agent copy.
  let seedLocale: Locale = DEFAULT_LOCALE;
  if (reseedAgents) {
    const { data: userResult } = await admin.auth.admin.getUserById(guard.userId);
    seedLocale = normalizeLocale(userResult?.user?.user_metadata?.locale);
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
          // Controller closed (client aborted). Provisioning continues
          // server-side; we just stop emitting updates.
          console.warn(
            `[runtime/route] ${tenantId} stream enqueue failed`,
            err,
          );
          closed = true;
        }
      };

      const writeEvent = (chunk: object) => {
        // SSE frame: `data: <payload>\n\n`. Stick to single-line JSON so we
        // don't need to split the payload across `data:` lines.
        writeRaw(`data: ${JSON.stringify(chunk)}\n\n`);
      };

      // Padding comment line — 2KB of `:` + spaces. Many reverse proxies and
      // dev servers won't flush until the response has ~1-2KB of bytes
      // queued; this primes the connection so the first real `stage` event
      // arrives at the browser immediately instead of after the next chunk.
      writeRaw(`: ${" ".repeat(2048)}\n\n`);

      // Heartbeat keeps proxies, fetch readers, and the TCP send buffer
      // happy during the install-system stage (which can sit for 2–3 min on
      // a cold VM with no other emits). SSE comment lines are ignored by
      // the spec — clients see no payload, just keep the connection warm.
      const heartbeat = setInterval(() => {
        writeRaw(`: keepalive\n\n`);
      }, 3_000);

      const onStage = (stage: ProvisioningStage) => {
        writeEvent({ type: "stage", stage });
      };

      try {
        // Tear down the old runtime first when either (a) this is a forced
        // provider migration (a row on a retired provider) or (b) the row is
        // dangling — `active` but its service is gone. In the dangling case
        // the service is already absent, but a surviving volume would
        // otherwise block the fresh create (the create waits for the old
        // volume to disappear), so we delete it here. Either
        // way runtime-local state is not migrated — the fresh runtime re-seeds
        // from the preserved Supabase control plane.
        if (isProviderMigration || serviceMissing) {
          await destroyTenantRuntime(tenantId).catch((err) => {
            console.warn(`[runtime/route] ${tenantId} pre-reprovision teardown failed`, err);
          });
        }
        const provision = await provisionWorkspaceRuntime({
          tenantId,
          tenantSlug: tenant.slug,
          reseedAgents,
          locale: seedLocale,
          onStage,
        });
        if (provision.ok) {
          writeEvent({
            type: "result",
            ok: true,
            runtime: provision.runtime,
            warning: provision.warning,
          });
        } else {
          writeEvent({
            type: "result",
            ok: false,
            stage: provision.stage,
            error: provision.message,
            ...(provision.runtimeUrl ? { runtimeUrl: provision.runtimeUrl } : {}),
          });
        }
      } catch (err) {
        writeEvent({
          type: "result",
          ok: false,
          stage: "unhandled",
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearInterval(heartbeat);
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      // Buffering off so each event reaches the browser as soon as it's
      // written. Honored by nginx + most dev servers.
      "X-Accel-Buffering": "no",
    },
  });
}
