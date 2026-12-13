import { NextResponse, type NextRequest } from "next/server";

import {
  markQuestionNotificationsRead,
  serializeAgentQuestion,
} from "@/lib/agent-questions/service";
import {
  parseAgentQuestionAnswer,
  parseAgentQuestionPayload,
} from "@/lib/agent-questions/validation";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { getSessionAccess } from "@/lib/chat/session-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ questionId: string }> };

/**
 * POST /api/agent-questions/:questionId/answer
 *
 * Records the user's pick for an ask_user question. The card calls this FIRST,
 * then sends the human-readable answer into the thread as a normal user turn
 * (which starts the agent's next run) — see docs/plans/ask-user-tool.md.
 *
 * Atomic claim: pending → answered guarded on status, so a second answer (two
 * tabs, shared thread) gets a 409 and the card refetches the recorded one.
 * Also stamps the matching inbox notification read — answering IS the act the
 * badge was advertising.
 *
 * Access: any workspace member may answer (same posture as approvals resolve;
 * on shared threads a collaborator's answer is legitimate and recorded as
 * answered_by).
 *
 * Body: { selected: string[], freeText?: string }
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { questionId } = await params;
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }

  const body = (await request.json().catch(() => null)) as unknown;

  const admin = supabaseAdmin();
  const { data: question, error } = await admin
    .from("agent_questions")
    .select(
      "id, tenant_id, session_id, agent_slug, status, question, answer, answered_by, answered_at, created_at",
    )
    .eq("id", questionId)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!question) {
    return NextResponse.json({ error: "question not found" }, { status: 404, headers: NO_STORE });
  }

  const membership = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", question.tenant_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membership.error) {
    return NextResponse.json(
      { error: membership.error.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!membership.data) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  // A question is part of one conversation: only the people who can open that
  // conversation may read it or answer it. Membership of the agent computer
  // alone let anyone holding the id read a question from someone else's
  // private chat, and answer it as themselves.
  if (question.session_id) {
    const sessionAccess = await getSessionAccess(admin, {
      sessionId: question.session_id,
      tenantId: question.tenant_id,
      userId: user.id,
    });
    if (!sessionAccess.ok) {
      return NextResponse.json({ error: "question not found" }, { status: 404, headers: NO_STORE });
    }
  }

  if (question.status !== "pending") {
    return NextResponse.json(
      { error: `question is ${question.status}`, question: serializeAgentQuestion(question) },
      { status: 409, headers: NO_STORE },
    );
  }

  // Stored rows passed the same parser on insert; re-parse instead of casting
  // so a malformed legacy row rejects the answer rather than recording junk.
  const questionPayload = parseAgentQuestionPayload(question.question);
  if (!questionPayload) {
    return NextResponse.json(
      { error: "stored question payload is invalid" },
      { status: 500, headers: NO_STORE },
    );
  }
  const answer = parseAgentQuestionAnswer(body, questionPayload);
  if (!answer) {
    return NextResponse.json({ error: "invalid answer" }, { status: 400, headers: NO_STORE });
  }

  const { data: claimed, error: claimError } = await admin
    .from("agent_questions")
    .update({
      status: "answered",
      answer: answer as unknown as Json,
      answered_by: user.id,
      answered_at: new Date().toISOString(),
    })
    .eq("id", questionId)
    .eq("status", "pending")
    .select(
      "id, tenant_id, session_id, agent_slug, status, question, answer, answered_by, answered_at, created_at",
    )
    .maybeSingle();
  if (claimError) {
    return NextResponse.json({ error: claimError.message }, { status: 500, headers: NO_STORE });
  }
  if (!claimed) {
    return NextResponse.json(
      { error: "question was already answered" },
      { status: 409, headers: NO_STORE },
    );
  }

  await markQuestionNotificationsRead(admin, question.tenant_id, [questionId]);

  return NextResponse.json({ question: serializeAgentQuestion(claimed) }, { headers: NO_STORE });
}
