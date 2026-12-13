import { NextResponse, type NextRequest } from "next/server";

import { stringValue } from "@/lib/api/runtime-agent-auth";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveMentionUserLocale } from "@/lib/discussion/agent-runs";
import { receptionMessagePost, type ReceptionMessageInput } from "@/lib/reception/copy";
import { postReceptionComment } from "@/lib/reception/discussion";
import {
  ensureReceptionProject,
  existingReceptionProject,
  loadReceptionAgent,
  receptionOwnerUserId,
} from "@/lib/reception/project";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const URGENCIES = new Set(["urgent", "normal", "low"]);

/**
 * POST /api/runtime/reception/message
 *
 * Runtime-only callback: a caller left a message with `take_message` on a
 * phone call. The runtime has already written the row to the Reception
 * project's Messages table; this posts it to the project's discussion, which
 * is what notifies the team (Inbox + email). If the agent has no Reception
 * project yet (its number was connected before they existed), one is created
 * here and the post alone carries the message.
 *
 * Auth: the per-tenant gateway secret. The message itself is a stranger's
 * words, so every field is length-capped and only rendered as text.
 *
 * Body: { tenantId, agentSlug, rowId?, callSid?, message: { reason, urgency,
 *   callerName?, callerIdNumber?, callbackNumberAsHeard? } }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    message?: unknown;
  } | null;
  const tenantId = stringValue(body?.tenantId);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const agentSlug = stringValue(body?.agentSlug);
  const message = parseMessage(body?.message);
  if (!agentSlug || !message) {
    return NextResponse.json(
      { error: "agentSlug and a message with reason and urgency are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const agent = await loadReceptionAgent(admin, tenantId, agentSlug);
  if (!agent) return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });

  let project = await existingReceptionProject(admin, tenantId, agentSlug);
  if (!project) {
    try {
      await ensureReceptionProject({ tenantId, agent });
    } catch (error) {
      console.error("[/api/runtime/reception/message] could not create the Reception project", error);
    }
    project = await existingReceptionProject(admin, tenantId, agentSlug);
  }
  if (!project) {
    return NextResponse.json({ error: "no Reception project" }, { status: 503, headers: NO_STORE });
  }

  const createdBy = project.createdBy ?? (await receptionOwnerUserId(tenantId, agent));
  const locale = await resolveMentionUserLocale(admin, createdBy);
  const posted = await postReceptionComment(admin, {
    tenantId,
    projectId: project.id,
    agentId: agent.id,
    body: receptionMessagePost(locale, message),
    createdBy,
  });
  if (!posted) {
    return NextResponse.json({ error: "could not post the message" }, { status: 502, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, projectId: project.id }, { headers: NO_STORE });
}

function capped(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function parseMessage(value: unknown): ReceptionMessageInput | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const reason = capped(raw.reason, 1000);
  const urgency = typeof raw.urgency === "string" && URGENCIES.has(raw.urgency) ? raw.urgency : null;
  if (!reason || !urgency) return null;
  const callerName = capped(raw.callerName, 80);
  const callerIdNumber = capped(raw.callerIdNumber, 30);
  const callbackNumberAsHeard = capped(raw.callbackNumberAsHeard, 30);
  return {
    reason,
    urgency: urgency as ReceptionMessageInput["urgency"],
    ...(callerName ? { callerName } : {}),
    ...(callerIdNumber ? { callerIdNumber } : {}),
    ...(callbackNumberAsHeard ? { callbackNumberAsHeard } : {}),
  };
}
