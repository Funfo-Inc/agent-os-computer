import { NextResponse, type NextRequest } from "next/server";

import { canEditAgentBySlug, canReadAgentChannelsBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Saving verifies the pasted pair against Slack and may wake a scaled-to-zero
// runtime first (cold start) — give it room.
export const maxDuration = 200;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * THIS AGENT's Slack App-Configuration credentials — the pair that mints and
 * maintains its own Slack app.
 *
 * Per agent, and never Agent OS-global. Per agent because an App-Config chain can
 * create, rewrite and DELETE Slack apps: one shared copy lets any agent's
 * connect flow reach every other agent's app. Not Agent OS-global because Slack's
 * app-creation API only authenticates with an App Configuration token, and
 * every app minted with one is created in (and, undistributed, installable only
 * into) the Slack workspace that issued it.
 *
 * An agent with no token of its own falls back to the optional workspace
 * default (`/api/channels/slack-config`, Settings → Keychain) when one is set;
 * saving here always shadows it for this agent. See
 * apps/mastra-runtime/src/slack-config.ts for the precedence.
 *
 * The credentials never touch Supabase or this process's storage — they live
 * encrypted on the tenant's runtime volume (storage boundary). This route is a
 * thin proxy that resolves the agent slug and gates on the caller's edit access
 * to THAT agent (`src/lib/agents/edit-access.ts`) — the same rule the Channels
 * tab's connect flows use, since setting the token is step one of connecting.
 */

type SlackConfigStatus = {
  configured: boolean;
  updatedAt: string | null;
  /** `workspace` = falling back to the optional workspace-default token. */
  source: "agent" | "workspace" | null;
  workspaceConfigured: boolean;
};

type Params = { params: Promise<{ agentId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The runtime keys Slack credentials by agent SLUG. The agent-detail UI passes
 * the slug as `:agentId`, but resolve through the `agents` table so a DB id
 * works too — and so we never hand the runtime a value with no agent behind it.
 */
async function resolveAgentSlug(tenantId: string, value: string): Promise<string | null> {
  const admin = supabaseAdmin();
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<{ slug: string }>();
  return data?.slug ?? null;
}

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
 * GET → whether this agent can mint its Slack app.
 *
 * Passive: never wakes a sleeping runtime. When the runtime can't be reached
 * (asleep, or an image that predates these routes) the answer is `null` —
 * "unknown", NOT "unconfigured" — so the UI doesn't tell an already-configured
 * agent to set Slack up again. Connect stays available in that state and
 * surfaces the real answer, since it wakes the runtime anyway.
 */
export async function GET(_request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  if (
    !(await canReadAgentChannelsBySlug({
      tenantId: tenant.tenantId,
      agentSlug: slug,
      userId: tenant.userId,
      callerRole: tenant.role,
    }))
  ) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  try {
    const status = await tenantRuntimeApi<SlackConfigStatus>(
      tenant.tenantId,
      `/admin/channels/slack/config?agentSlug=${encodeURIComponent(slug)}`,
    );
    return NextResponse.json({ config: status }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ config: null }, { headers: NO_STORE });
  }
}

/** POST → save this agent's App-Config refresh token (anyone who may edit it). */
export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: slug,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json(
      { error: "only this agent's owner or collaborators can set up Slack" },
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
    const status = await tenantRuntimeApi<SlackConfigStatus>(
      tenant.tenantId,
      "/admin/channels/slack/config",
      {
        method: "POST",
        body: JSON.stringify({ agentSlug: slug, refreshToken }),
        // Active: the runtime verifies the pair with Slack and stores it.
        passive: false,
      },
    );
    return NextResponse.json({ config: status }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: runtimeErrorMessage(err) },
      { status: runtimeErrorStatus(err), headers: NO_STORE },
    );
  }
}

/** DELETE → forget this agent's pair (anyone who may edit it). */
export async function DELETE(_request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: slug,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (!canEdit) {
    return NextResponse.json(
      { error: "only this agent's owner or collaborators can change Slack setup" },
      { status: 403, headers: NO_STORE },
    );
  }

  try {
    const status = await tenantRuntimeApi<SlackConfigStatus>(
      tenant.tenantId,
      `/admin/channels/slack/config?agentSlug=${encodeURIComponent(slug)}`,
      { method: "DELETE", passive: false },
    );
    return NextResponse.json({ config: status }, { headers: NO_STORE });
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
