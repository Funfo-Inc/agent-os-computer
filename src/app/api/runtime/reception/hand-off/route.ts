import { NextResponse, type NextRequest } from "next/server";

import { stringValue } from "@/lib/api/runtime-agent-auth";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveMentionUserLocale } from "@/lib/discussion/agent-runs";
import { receptionHandOffPost, type ReceptionHandOffInput } from "@/lib/reception/copy";
import { postReceptionComment } from "@/lib/reception/discussion";
import {
  CALL_HAND_OFFS_PER_HOUR,
  recentCallHandOffCount,
  startCallHandOffRun,
} from "@/lib/reception/hand-off";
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
/** The runtime caps a call at this many hand-offs too; this is the backstop. */
const MAX_REQUESTS_PER_CALL = 3;

/**
 * POST /api/runtime/reception/hand-off
 *
 * Runtime-only callback, sent once a phone call has ended: the `hand_off`
 * requests the caller and the agent agreed on. Each becomes
 *
 *   1. a background run of the same agent, with its full roster, in a new
 *      conversation of the agent's owner — marked caller-origin, so anything
 *      beyond reading and team-only writes waits for their approval; and
 *   2. a post in the Reception project's discussion, so the team sees what was
 *      promised to the caller even before the run reports back.
 *
 * Past CALL_HAND_OFFS_PER_HOUR (per agent) the post goes up but the run does
 * not start: anyone can dial the number, and each run is a full agent turn.
 *
 * Body: { tenantId, agentSlug, callSid?, callerNumber?, transcript?,
 *   requests: [{ task, toldCaller, urgency }] }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const tenantId = stringValue(body?.tenantId);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const agentSlug = stringValue(body?.agentSlug);
  const requests = parseRequests(body?.requests);
  if (!agentSlug || requests.length === 0) {
    return NextResponse.json(
      { error: "agentSlug and at least one request are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  const callSid = capped(body?.callSid, 64) ?? null;
  const callerNumber = capped(body?.callerNumber, 30) ?? null;
  const transcript = capped(body?.transcript, 9000) ?? "";

  const admin = supabaseAdmin();
  const agent = await loadReceptionAgent(admin, tenantId, agentSlug);
  if (!agent) return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  const ownerUserId = await receptionOwnerUserId(tenantId, agent);
  if (!ownerUserId) {
    return NextResponse.json({ error: "agent has no owner" }, { status: 409, headers: NO_STORE });
  }
  const locale = await resolveMentionUserLocale(admin, ownerUserId);
  const ownerEmail = await userEmail(admin, ownerUserId);

  let project = await existingReceptionProject(admin, tenantId, agentSlug);
  if (!project) {
    try {
      await ensureReceptionProject({ tenantId, agent, locale });
    } catch (error) {
      console.error("[/api/runtime/reception/hand-off] could not create the Reception project", error);
    }
    project = await existingReceptionProject(admin, tenantId, agentSlug);
  }

  let budget = CALL_HAND_OFFS_PER_HOUR - (await recentCallHandOffCount(admin, tenantId, agent.id));
  const results: Array<{ started: boolean; runId?: string; error?: string }> = [];
  for (const handOff of requests) {
    let started = false;
    let runId: string | undefined;
    let error: string | undefined;
    if (budget > 0) {
      try {
        runId = await startCallHandOffRun(admin, {
          tenantId,
          agent,
          ownerUserId,
          ownerEmail,
          locale,
          request: handOff,
          callerNumber,
          callSid,
          transcript,
        });
        started = true;
        budget -= 1;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        console.error("[/api/runtime/reception/hand-off] run did not start", error);
      }
    }
    if (project) {
      await postReceptionComment(admin, {
        tenantId,
        projectId: project.id,
        agentId: agent.id,
        body: receptionHandOffPost(locale, {
          ...handOff,
          agentName: agent.name,
          ...(callerNumber ? { callerIdNumber: callerNumber } : {}),
          started,
        }),
        createdBy: project.createdBy ?? ownerUserId,
      });
    }
    results.push({ started, ...(runId ? { runId } : {}), ...(error ? { error } : {}) });
  }
  return NextResponse.json({ ok: true, results }, { headers: NO_STORE });
}

async function userEmail(admin: ReturnType<typeof supabaseAdmin>, userId: string): Promise<string | null> {
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    return data.user?.email ?? null;
  } catch {
    return null;
  }
}

function capped(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function parseRequests(value: unknown): ReceptionHandOffInput[] {
  if (!Array.isArray(value)) return [];
  const out: ReceptionHandOffInput[] = [];
  for (const entry of value.slice(0, MAX_REQUESTS_PER_CALL)) {
    const raw = (entry ?? {}) as Record<string, unknown>;
    const task = capped(raw.task, 2000);
    const toldCaller = capped(raw.toldCaller, 500);
    const urgency = typeof raw.urgency === "string" && URGENCIES.has(raw.urgency) ? raw.urgency : null;
    if (task && toldCaller && urgency) {
      out.push({ task, toldCaller, urgency: urgency as ReceptionHandOffInput["urgency"] });
    }
  }
  return out;
}
