import { NextResponse, type NextRequest } from "next/server";

import { serializeAgentQuestion } from "@/lib/agent-questions/service";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { getSessionAccess } from "@/lib/chat/session-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ questionId: string }> };

/**
 * GET /api/agent-questions/:questionId
 *
 * Status read for the ask_user chat card (pending vs answered vs superseded,
 * plus the recorded answer). Access: any member of the question's workspace —
 * the same posture as pending_approvals reads; the thread the card lives in
 * carries its own access control.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const { questionId } = await params;
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }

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

  return NextResponse.json({ question: serializeAgentQuestion(question) }, { headers: NO_STORE });
}
