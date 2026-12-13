import { NextResponse, type NextRequest } from "next/server";

import {
  agentQuestionPreview,
  parseAgentQuestionPayload,
} from "@/lib/agent-questions/validation";
import { notifyAgentQuestion } from "@/lib/agent-questions/service";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agent-questions
 *
 * Runtime-only callback: the `ask_user` tool posts a structured question here
 * before ending the agent's turn (two-turn pattern, docs/plans/ask-user-tool.md).
 * Creates the agent_questions row plus the "agent asked you a question" inbox
 * notification for the target member.
 *
 * Auth: per-tenant gateway secret (same guard as /api/runtime/agents/stamp-ownership).
 *
 * Security: the claimed session must belong to the tenant and the claimed
 * target user must be a real member — a compromised runtime can't spray
 * questions at arbitrary users or foreign sessions. The question payload is
 * re-validated here; the runtime's zod schema is not trusted.
 *
 * Body: { tenantId, questionId, sessionId, agentSlug, targetUserId, question }
 * Idempotent on questionId (retry-safe for the tool's fetch).
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    questionId?: unknown;
    sessionId?: unknown;
    agentSlug?: unknown;
    targetUserId?: unknown;
    question?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const questionId = uuidValue(body.questionId);
  const sessionId = uuidValue(body.sessionId);
  const agentSlug = stringValue(body.agentSlug);
  const targetUserId = uuidValue(body.targetUserId);
  const question = parseAgentQuestionPayload(body.question);
  if (!questionId || !sessionId || !agentSlug || !targetUserId) {
    return NextResponse.json(
      { error: "questionId, sessionId, agentSlug and targetUserId are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!question) {
    return NextResponse.json({ error: "invalid question payload" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  const { data: session, error: sessionError } = await admin
    .from("chat_sessions")
    .select("id")
    .eq("id", sessionId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (sessionError) {
    console.error("[/api/runtime/agent-questions] session check", sessionError);
    return NextResponse.json({ error: sessionError.message }, { status: 500, headers: NO_STORE });
  }
  if (!session) {
    return NextResponse.json(
      { error: "session not found in this agent computer" },
      { status: 400, headers: NO_STORE },
    );
  }

  const { data: member, error: memberError } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", targetUserId)
    .maybeSingle();
  if (memberError) {
    console.error("[/api/runtime/agent-questions] member check", memberError);
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }
  if (!member) {
    return NextResponse.json(
      { error: "targetUserId is not a member of this agent computer" },
      { status: 400, headers: NO_STORE },
    );
  }

  // Identity snapshot for the inbox card; the mirror row may not exist yet for
  // a just-created agent, in which case the slug stands in for the name.
  const { data: agentRow } = await admin
    .from("agents")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();

  const { error: insertError } = await admin.from("agent_questions").insert({
    id: questionId,
    tenant_id: tenantId,
    session_id: sessionId,
    agent_id: agentRow?.id ?? null,
    agent_slug: agentSlug,
    target_user_id: targetUserId,
    question: question as unknown as Json,
  });
  if (insertError) {
    // Unique violation = the tool retried a create that already landed.
    if (insertError.code === "23505") {
      return NextResponse.json({ ok: true, created: false }, { headers: NO_STORE });
    }
    console.error("[/api/runtime/agent-questions] insert", insertError);
    return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
  }

  await notifyAgentQuestion({
    admin,
    tenantId,
    targetUserId,
    payload: {
      questionId,
      sessionId,
      agentId: agentRow?.id ?? null,
      agentSlug,
      agentName: agentRow?.name ?? agentSlug,
      preview: agentQuestionPreview(question),
    },
  });

  return NextResponse.json({ ok: true, created: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidValue(value: unknown): string | null {
  const parsed = stringValue(value);
  return parsed && UUID_RE.test(parsed) ? parsed : null;
}
