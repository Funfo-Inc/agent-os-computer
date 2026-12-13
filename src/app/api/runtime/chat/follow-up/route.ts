import { NextResponse, type NextRequest } from "next/server";

import { authorizeRuntimeActingUser } from "@/lib/api/runtime-agent-auth";
import { codingRunOutcome } from "@/lib/chat/claude-activity-completion";
import { startProcessFollowUpRun } from "@/lib/chat/process-follow-up";
import type { FinishedProcess } from "@/lib/chat/process-follow-up-prompt";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * POST /api/runtime/chat/follow-up
 *
 * Runtime-only. A background command an agent asked to be woken for has
 * exited (the `background_follow_up` tool,
 * apps/mastra-runtime/src/process-follow-ups.ts): start ONE turn of that agent
 * in the same conversation, carrying the exit code and the end of the output.
 * See src/lib/chat/process-follow-up.ts for what that turn is.
 *
 * Body: { tenantId, agentSlug, sessionId, actingUserId, followUpKey, depth,
 *         note, process: { pid, command, exitCode, startedAt, endedAt,
 *         stdoutTail, lastMessage?, stderrTail, truncated }, codingCli? }
 * `codingCli` is the coding CLI choice of the message that started the
 * process (its request-context entries), carried on to the follow-up turn.
 * 200:  { ok: true, runId, duplicate }
 * 4xx:  refused for a reason a retry will not change (the agent computer
 *       drops the follow-up); 429 and 5xx are retried.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const TAIL_MAX = 4_000;
/** A coding CLI's answer (`coding-activity.ts` keeps up to 30,000 characters of it). */
const LAST_MESSAGE_MAX = 30_000;

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");

function finishedProcess(value: unknown): FinishedProcess | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const pid = text(raw.pid, 32).trim();
  if (!pid) return null;
  // `activity` from agent computer 0.341.0 (either coding CLI); `claudeActivity` before it.
  const activity = codingRunOutcome(raw.activity) ?? codingRunOutcome(raw.claudeActivity);
  return {
    pid,
    ...(activity && { claudeActivity: activity }),
    command: text(raw.command, 500),
    exitCode: typeof raw.exitCode === "number" && Number.isInteger(raw.exitCode) ? raw.exitCode : null,
    startedAt: text(raw.startedAt, 40),
    endedAt: text(raw.endedAt, 40),
    // The END of the output is what matters; never more than the agent computer sends.
    stdoutTail: text(raw.stdoutTail, 1_000_000).slice(-TAIL_MAX),
    // A message is read from its start: the opposite of a tail.
    lastMessage: text(raw.lastMessage, LAST_MESSAGE_MAX),
    stderrTail: text(raw.stderrTail, 1_000_000).slice(-TAIL_MAX),
    truncated: raw.truncated === true,
  };
}

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  // The gateway secret, and that the acting user is still a member.
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug } = authorized.actor;

  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  const followUpKey = text(body?.followUpKey, 200).trim();
  const process = finishedProcess(body?.process);
  if (!UUID_RE.test(tenantId) || !UUID_RE.test(actingUserId) || !UUID_RE.test(sessionId)) {
    return NextResponse.json({ error: "tenantId, actingUserId and sessionId are required" }, { status: 400, headers: NO_STORE });
  }
  if (!agentSlug || !SLUG_RE.test(agentSlug) || !followUpKey || !process) {
    return NextResponse.json({ error: "agentSlug, followUpKey and process are required" }, { status: 400, headers: NO_STORE });
  }
  const depth = typeof body?.depth === "number" && Number.isInteger(body.depth) && body.depth >= 0 ? body.depth : 0;
  const note = text(body?.note, 500).trim() || null;

  const result = await startProcessFollowUpRun(supabaseAdmin(), {
    tenantId,
    agentSlug,
    sessionId,
    actingUserId,
    followUpKey,
    depth,
    note,
    process,
    codingCli: body?.codingCli,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, runId: result.runId, duplicate: result.duplicate }, { headers: NO_STORE });
}
