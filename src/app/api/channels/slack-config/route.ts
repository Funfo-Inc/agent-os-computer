import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Saving verifies the pasted pair against Slack and may wake a scaled-to-zero
// runtime first (cold start) — give it room.
export const maxDuration = 200;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The WORKSPACE-DEFAULT Slack App-Configuration pair — the optional fallback
 * agents use when they have no token of their own.
 *
 * The supported shape is per agent
 * (`/api/agents/[agentId]/channels/slack-config`): an App-Config chain can
 * create, rewrite and DELETE Slack apps, so a shared one lets any agent's
 * connect flow reach every other agent's app. This route exists because Slack
 * issues its App Configuration tokens per Slack workspace, which can make
 * "generate a fresh token for every agent" impractical — so an owner/admin can
 * deliberately set one default here and accept that blast radius. A per-agent
 * token always wins over it; see apps/mastra-runtime/src/slack-config.ts for
 * the precedence and why the shared chain is still safe to rotate.
 *
 * The credentials never touch Supabase or this process's storage — they live
 * encrypted on the tenant's runtime volume (storage boundary). This route is a
 * thin owner/admin-gated proxy; omitting `agentSlug` is what selects the
 * workspace scope on the runtime.
 */

type WorkspaceSlackConfigStatus = {
  configured: boolean;
  updatedAt: string | null;
};

/** The runtime returns `{ error: "..." }` JSON on failures. */
function extractError(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // not JSON
  }
  return bodyText.slice(0, 300);
}

/**
 * GET → whether this workspace has a default pair.
 *
 * Passive: never wakes a sleeping runtime. When the runtime can't be reached
 * (asleep, or an image that predates these routes) the answer is `null` —
 * "unknown", NOT "unconfigured" — so the settings card doesn't tell an
 * already-configured workspace that it has nothing set.
 */
export async function GET(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  try {
    const config = await tenantRuntimeApi<WorkspaceSlackConfigStatus>(
      tenant.tenantId,
      "/admin/channels/slack/config",
    );
    return NextResponse.json({ config }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ config: null }, { headers: NO_STORE });
  }
}

/** POST → set the workspace default (owner/admin only). */
export async function POST(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can set up Slack" },
      { status: 403, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as { refreshToken?: unknown } | null;
  const refreshToken = typeof body?.refreshToken === "string" ? body.refreshToken.trim() : "";
  if (!refreshToken) {
    return NextResponse.json(
      { error: "refreshToken is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const config = await tenantRuntimeApi<WorkspaceSlackConfigStatus>(
      tenant.tenantId,
      "/admin/channels/slack/config",
      {
        method: "POST",
        // No agentSlug → the runtime writes the workspace slot.
        body: JSON.stringify({ refreshToken }),
        // Active: the runtime verifies the pair with Slack and stores it.
        passive: false,
      },
    );
    return NextResponse.json({ config }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: runtimeErrorMessage(err) },
      { status: runtimeErrorStatus(err), headers: NO_STORE },
    );
  }
}

/** DELETE → forget the workspace default (owner/admin only). */
export async function DELETE(): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    return NextResponse.json(
      { error: "only an agent computer owner or admin can change Slack setup" },
      { status: 403, headers: NO_STORE },
    );
  }

  try {
    const config = await tenantRuntimeApi<WorkspaceSlackConfigStatus>(
      tenant.tenantId,
      "/admin/channels/slack/config",
      { method: "DELETE", passive: false },
    );
    return NextResponse.json({ config }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: runtimeErrorMessage(err) },
      { status: runtimeErrorStatus(err), headers: NO_STORE },
    );
  }
}

function runtimeErrorMessage(err: unknown): string {
  if (err instanceof RuntimeHttpError) {
    if (err.status === 503 && err.bodyText.includes("asleep")) {
      return "agent computer is starting up — try again in a moment";
    }
    // A 404 means the runtime image predates these routes — the mixed-version
    // window between a control-plane deploy and the tenant's image update.
    if (err.status === 404) {
      return "This agent computer doesn't support Slack setup yet — update it to the latest version first.";
    }
    if (err.bodyText) return extractError(err.bodyText);
  }
  return err instanceof Error ? err.message : String(err);
}

function runtimeErrorStatus(err: unknown): number {
  if (!(err instanceof RuntimeHttpError)) return 502;
  if (err.status === 503) return 503;
  if (err.status === 404) return 409;
  // 422 = Slack rejected the pasted token; pass it through so the form can show
  // the message inline rather than as a transport failure.
  if (err.status === 422) return 422;
  return 502;
}
