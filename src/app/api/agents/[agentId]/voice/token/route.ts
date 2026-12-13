import { NextResponse, type NextRequest } from "next/server";

import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { runtimeSocketUrl } from "@/lib/runtime/browser-address";
import { loadTenantRuntime, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { mintVoiceToken, VOICE_TOKEN_TTL_SECONDS } from "@/lib/voice/voice-token";
import { agentRefFilter } from "@/lib/agents/agent-ref";

// Waking a scaled-to-zero runtime (the readiness check below) can take longer
// than the default serverless budget.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

const VOICE_NEEDS_OPENAI_KEY_MESSAGE =
  "Voice calls need an OpenAI API key — add OPENAI_API_KEY in Settings → Providers, then call again.";

type RuntimeSecretStatus = { namespace?: string; key?: string };

/**
 * Does the tenant runtime hold the `OPENAI_API_KEY` secret the voice socket
 * requires? Without it the runtime accepts the WebSocket and then closes it
 * without a word — the call dies ~1s in with no explanation — so the check
 * belongs here, before the browser ever gets a socket URL.
 *
 * The read is active (`passive: false`): starting a call is user activity, and
 * a call can't run on a sleeping runtime anyway, so waking it here is work the
 * socket would otherwise force less gracefully.
 *
 * Fails open on read errors: a status blip must not block calls on a healthy
 * runtime, and if the runtime is truly unreachable the socket will say so.
 */
async function runtimeHasOpenAiKey(tenantId: string): Promise<boolean> {
  try {
    const body = await tenantRuntimeApi<{ secrets?: RuntimeSecretStatus[] }>(
      tenantId,
      "/admin/secrets/runtime?namespace=llm",
      { passive: false },
    );
    return (body.secrets ?? []).some((secret) => secret.key === "OPENAI_API_KEY");
  } catch (err) {
    console.warn(
      `[voice/token] could not read runtime secret status for tenant ${tenantId}:`,
      err instanceof Error ? err.message : err,
    );
    return true;
  }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
};

/** Accept either the agent's id or its slug in the path, as the sibling routes do. */
async function resolveAgent(tenantId: string, value: string): Promise<AgentRow | null> {
  const admin = supabaseAdmin();
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<AgentRow>();
  return data ?? null;
}

type Params = { params: Promise<{ agentId: string }> };

/**
 * Mint a short-lived token the BROWSER uses to open the runtime's voice socket
 * directly, and hand back the socket URL.
 *
 * Direct rather than proxied because a WebSocket cannot be relayed through a
 * Next route handler on Vercel. That means the browser needs some credential,
 * and it must not be the tenant gateway secret — so this route does the part
 * only the control plane can do (authenticate the user, confirm they may RUN
 * this agent) and mints a token scoped to that one agent for a few minutes.
 * The runtime verifies it with the same gateway secret.
 *
 * Run access is the bar because a call IS a run: the session gets the agent's
 * instructions and its roster through the voice tool policy, and the runtime
 * trusts the token's agent slug without asking who holds it. Workspace
 * membership alone would let any member talk to a teammate's private agent.
 */
export async function POST(_req: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const agent = await resolveAgent(tenant.tenantId, agentId);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  // Before anything touches the runtime: a refused caller must not wake it.
  const allowed = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: tenant.userId,
    tenantId: tenant.tenantId,
    callerRole: tenant.role,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "you don't have access to run this agent" },
      { status: 403, headers: NO_STORE },
    );
  }
  const slug = agent.slug;

  const record = await loadTenantRuntime(tenant.tenantId);
  if (!record.runtimeUrl) {
    return NextResponse.json(
      { error: "this agent computer's runtime has no public URL yet — provision it first" },
      { status: 409, headers: NO_STORE },
    );
  }
  if (!record.runtimeAuthSecret) {
    return NextResponse.json(
      { error: "this agent computer's runtime has no gateway secret yet" },
      { status: 409, headers: NO_STORE },
    );
  }
  if (!(await runtimeHasOpenAiKey(tenant.tenantId))) {
    return NextResponse.json(
      { error: VOICE_NEEDS_OPENAI_KEY_MESSAGE, missingKey: "OPENAI_API_KEY" },
      { status: 409, headers: NO_STORE },
    );
  }

  const exp = Math.floor(Date.now() / 1000) + VOICE_TOKEN_TTL_SECONDS;
  const token = mintVoiceToken(record.runtimeAuthSecret, {
    tenantId: tenant.tenantId,
    agentSlug: slug,
    exp,
  });
  const wsUrl = runtimeSocketUrl(record.runtimeUrl, "/voice/web/stream");

  return NextResponse.json(
    { wsUrl, token, expiresAt: exp * 1000, agentSlug: slug },
    { headers: NO_STORE },
  );
}
