import { NextResponse, type NextRequest } from "next/server";

import { canEditAgentBySlug, canReadAgentChannelsBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isRealtimeModel, REALTIME_MODELS } from "@/lib/voice/realtime-models";
import {
  DEFAULT_REALTIME_VOICE,
  isRealtimeVoice,
  REALTIME_VOICES,
} from "@/lib/voice/realtime-voices";
import { agentRefFilter } from "@/lib/agents/agent-ref";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accept either the agent's id or its slug in the path, as the sibling routes do. */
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

type Params = { params: Promise<{ agentId: string }> };

type VoiceSettings = {
  voice: string | null;
  defaultVoice: string;
  voices: readonly string[];
  /** Absent when the runtime image predates the model picker. */
  model?: string | null;
  defaultModel?: string;
  models?: readonly string[];
  /** Absent when the runtime image predates call transfers. */
  transferTargets?: Array<{ name: string; number: string }>;
  maxTransferTargets?: number;
};

// Deliberately NO model fields: the model picker must render only when the
// runtime POSITIVELY reported support. An image that predates the model field
// resets the voice on any settings POST that omits it, so offering a model
// save against an unknown image risks clobbering the voice for nothing.
const FALLBACK_SETTINGS: VoiceSettings = {
  voice: null,
  defaultVoice: DEFAULT_REALTIME_VOICE,
  voices: REALTIME_VOICES,
};

/**
 * The agent's realtime voice, for the channel card. The runtime is the source
 * of truth (it reports the list its image supports); when it can't be asked —
 * asleep, or an image predating the endpoint — answer the fallback so the card
 * still renders. The read is passive on purpose: opening a settings card must
 * not wake a sleeping workspace.
 */
export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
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
    const settings = await tenantRuntimeApi<VoiceSettings>(
      tenant.tenantId,
      `/admin/channels/voice/settings?agentSlug=${encodeURIComponent(slug)}`,
      { method: "GET", passive: true },
    );
    return NextResponse.json(settings, { headers: NO_STORE });
  } catch {
    return NextResponse.json(FALLBACK_SETTINGS, { headers: NO_STORE });
  }
}

/**
 * Set (an id) or reset (`null`) the agent's realtime voice and/or model, and
 * replace the list of people a phone call may be transferred to. Each field is
 * forwarded only when PRESENT in the body — an older runtime image that
 * predates the model field resets a voice it isn't sent, so a model-only save
 * must not mention `voice` at all (and vice versa).
 *
 * Writing takes at least what reading does: whoever can't see the card (a
 * teammate's private agent) can't change it either. On a shared agent every
 * member still sets the voice and model; only the transfer list needs edit.
 */
export async function PUT(req: NextRequest, { params }: Params): Promise<Response> {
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
  const body = (await req.json().catch(() => null)) as
    | { voice?: unknown; model?: unknown; transferTargets?: unknown }
    | null;
  const hasVoice = body != null && "voice" in body;
  const hasModel = body != null && "model" in body;
  const hasTransferTargets = body != null && "transferTargets" in body;
  if (!hasVoice && !hasModel && !hasTransferTargets) {
    return NextResponse.json(
      { error: "provide voice, model and/or transferTargets" },
      { status: 400, headers: NO_STORE },
    );
  }
  // Where a stranger's call may be sent is the agent's owner's decision, not
  // any member's: the transfer list needs edit access to the agent. The
  // runtime validates the numbers themselves.
  if (
    hasTransferTargets &&
    !(await canEditAgentBySlug({
      tenantId: tenant.tenantId,
      agentSlug: slug,
      userId: tenant.userId,
      callerRole: tenant.role,
    }))
  ) {
    return NextResponse.json(
      { error: "only this agent's owner or collaborators can change where calls are transferred" },
      { status: 403, headers: NO_STORE },
    );
  }
  // Validate against the fallback lists for fast feedback; the runtime
  // validates again against the lists its image actually supports.
  const voice = body?.voice ?? null;
  if (hasVoice && voice !== null && !isRealtimeVoice(voice)) {
    return NextResponse.json(
      { error: `voice must be null or one of: ${REALTIME_VOICES.join(", ")}` },
      { status: 422, headers: NO_STORE },
    );
  }
  const model = body?.model ?? null;
  if (hasModel && model !== null && !isRealtimeModel(model)) {
    return NextResponse.json(
      { error: `model must be null or one of: ${REALTIME_MODELS.join(", ")}` },
      { status: 422, headers: NO_STORE },
    );
  }
  try {
    const result = await tenantRuntimeApi<{
      ok: boolean;
      voice?: string | null;
      model?: string | null;
      transferTargets?: Array<{ name: string; number: string }>;
    }>(
      tenant.tenantId,
      "/admin/channels/voice/settings",
      {
        method: "POST",
        body: JSON.stringify({
          agentSlug: slug,
          ...(hasVoice ? { voice } : {}),
          ...(hasModel ? { model } : {}),
          ...(hasTransferTargets ? { transferTargets: body?.transferTargets ?? null } : {}),
        }),
        passive: false,
      },
    );
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    // A transfer list the runtime rejected: its message names the bad entry.
    if (err instanceof RuntimeHttpError && err.status === 422) {
      let error = "invalid voice settings";
      try {
        error = (JSON.parse(err.bodyText) as { error?: string }).error ?? error;
      } catch {
        /* not JSON */
      }
      return NextResponse.json({ error }, { status: 422, headers: NO_STORE });
    }
    // An image that predates transfers answers a transfer-only save with 400.
    if (
      err instanceof RuntimeHttpError &&
      (err.status === 404 || (err.status === 400 && hasTransferTargets))
    ) {
      return NextResponse.json(
        {
          error:
            "This agent computer doesn't support voice settings yet — update it to the latest version first.",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}
