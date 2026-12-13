import { agentRefFilter } from "@/lib/agents/agent-ref";
import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { isRuntimeAsleepResponse, tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentVoicesScripts, type AddVoiceResponse, type VoicesResponse } from "@/lib/voices/voice-choice";

// The voice picker beside Send, for an agent that voices scripts (Voice Kai).
// GET lists the ElevenLabs account's voices or the Voice Library; POST adds a
// picked library voice to the account. Both are answered by the agent
// computer, which holds the ElevenLabs key (it never comes here) and checks
// that this agent may use it. Anyone who can run the agent may pick a voice
// for it. docs/voice.md → "The voice picker".

export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

type Params = { params: Promise<{ agentId: string }> };

async function voicingAgent(agentId: string) {
  const tenant = await currentTenant();
  if (!tenant.ok) return { error: Response.json({ error: tenant.error }, { status: tenant.status, headers }) };
  const { data: agent } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id, tool_names")
    .eq("tenant_id", tenant.tenantId)
    .or(agentRefFilter(agentId))
    .maybeSingle();
  if (
    !agent ||
    !(await canRunAgent({
      agentId: agent.id,
      runVisibility: agent.run_visibility,
      ownerUserId: agent.owner_user_id,
      userId: tenant.userId,
      tenantId: tenant.tenantId,
      callerRole: tenant.role,
    }))
  ) {
    return { error: Response.json({ error: "agent unavailable" }, { status: 404, headers }) };
  }
  if (!agentVoicesScripts(agent)) {
    return { error: Response.json({ error: "This agent doesn't voice scripts" }, { status: 404, headers }) };
  }
  return { tenantId: tenant.tenantId, slug: agent.slug as string };
}

/** The agent computer's answer, or the state that stands in for it. */
async function askComputer<T>(tenantId: string, path: string, body: Record<string, unknown>): Promise<T | { state: string }> {
  // Opening the picker is a deliberate step toward a message, so it wakes a
  // sleeping agent computer rather than reporting it asleep.
  const { response } = await tenantRuntimeFetch(tenantId, path, {
    method: "POST",
    passive: false,
    redirect: "error",
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  });
  if (isRuntimeAsleepResponse(response)) return { state: "asleep" };
  // An agent computer from before 0.344.0 has no such route.
  if (response.status === 404) return { state: "update-computer" };
  if (!response.ok) return { state: "unavailable" };
  return (await response.json()) as T;
}

export async function GET(request: Request, { params }: Params) {
  const agent = await voicingAgent((await params).agentId);
  if ("error" in agent) return agent.error;
  const url = new URL(request.url);
  const page = Number.parseInt(url.searchParams.get("page") ?? "0", 10);
  try {
    const answer = await askComputer<VoicesResponse>(agent.tenantId, "/admin/voices", {
      agentSlug: agent.slug,
      source: url.searchParams.get("source") === "library" ? "library" : "account",
      search: url.searchParams.get("search")?.slice(0, 100) || undefined,
      language: url.searchParams.get("language")?.slice(0, 3) || undefined,
      gender: url.searchParams.get("gender")?.slice(0, 10) || undefined,
      page: Number.isFinite(page) && page > 0 ? Math.min(page, 50) : 0,
    });
    return Response.json(answer, { headers });
  } catch {
    return Response.json({ state: "unavailable" } satisfies VoicesResponse, { headers });
  }
}

export async function POST(request: Request, { params }: Params) {
  const agent = await voicingAgent((await params).agentId);
  if ("error" in agent) return agent.error;
  const body = (await request.json().catch(() => null)) as { voiceId?: unknown; publicOwnerId?: unknown; name?: unknown } | null;
  if (typeof body?.voiceId !== "string" || typeof body.publicOwnerId !== "string" || typeof body.name !== "string") {
    return Response.json({ error: "voiceId, publicOwnerId and name are required" }, { status: 400, headers });
  }
  try {
    const answer = await askComputer<AddVoiceResponse>(agent.tenantId, "/admin/voices/add", {
      agentSlug: agent.slug,
      voiceId: body.voiceId.slice(0, 64),
      publicOwnerId: body.publicOwnerId.slice(0, 128),
      name: body.name.slice(0, 60),
    });
    return Response.json(answer, { headers });
  } catch {
    return Response.json({ state: "unavailable" } satisfies AddVoiceResponse, { headers });
  }
}
