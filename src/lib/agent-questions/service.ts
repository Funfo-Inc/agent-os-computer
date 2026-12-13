import "server-only";

import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import type { AgentQuestionPayload } from "./validation";

/**
 * Server-side helpers for ask_user agent questions (docs/plans/ask-user-tool.md).
 * Question rows are written by service-role routes only; the inbox notification
 * helpers swallow their own errors (share-notifications precedent) — a failed
 * notification must never fail the ask or the answer.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Insert the "an agent asked you a question" inbox row. Inbox only: this kind
 * sends no email (`INBOX_ONLY_KINDS`). Error-swallowing.
 */
export async function notifyAgentQuestion({
  admin,
  tenantId,
  targetUserId,
  payload,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  targetUserId: string;
  payload: {
    questionId: string;
    sessionId: string;
    agentId: string | null;
    agentSlug: string;
    agentName: string;
    preview: string;
  };
}): Promise<void> {
  try {
    const { error } = await createInboxNotifications(admin, {
      tenant_id: tenantId,
      user_id: targetUserId,
      kind: "agent_question",
      payload: payload satisfies Json,
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[agent-questions] agent_question notification failed", err);
  }
}

/**
 * Stamp the matching agent_question inbox rows read. Used when a question is
 * answered or superseded — the user acted in the thread, so the badge must
 * clear without a click. Error-swallowing.
 */
export async function markQuestionNotificationsRead(
  admin: SupabaseAdmin,
  tenantId: string,
  questionIds: string[],
): Promise<void> {
  if (questionIds.length === 0) return;
  try {
    const { error } = await admin
      .from("inbox_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("tenant_id", tenantId)
      .eq("kind", "agent_question")
      .is("read_at", null)
      .in("payload->>questionId", questionIds);
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[agent-questions] notification read-stamp failed", err);
  }
}

/**
 * Mark a session's still-pending questions superseded — the user replied in
 * the thread without using the card (or moved past it). `exceptId` skips the
 * question a card answer is riding in for (already flipped to 'answered' by
 * the answer endpoint before the message is sent). Error-swallowing: a sweep
 * failure must never block sending a chat message.
 */
export async function supersedePendingQuestions(
  admin: SupabaseAdmin,
  tenantId: string,
  sessionId: string,
  exceptId?: string | null,
): Promise<void> {
  try {
    let update = admin
      .from("agent_questions")
      .update({ status: "superseded" })
      .eq("tenant_id", tenantId)
      .eq("session_id", sessionId)
      .eq("status", "pending");
    if (exceptId) update = update.neq("id", exceptId);
    const { data, error } = await update.select("id");
    if (error) throw new Error(error.message);
    const ids = (data ?? []).map((row) => row.id);
    await markQuestionNotificationsRead(admin, tenantId, ids);
  } catch (err) {
    console.error("[agent-questions] supersede sweep failed", err);
  }
}

/** The card/API wire shape for one question row. */
export type SerializedAgentQuestion = {
  id: string;
  sessionId: string;
  agentSlug: string;
  status: string;
  question: AgentQuestionPayload;
  answer: { selected: string[]; freeText?: string } | null;
  answeredBy: string | null;
  answeredAt: string | null;
  createdAt: string;
};

export function serializeAgentQuestion(row: {
  id: string;
  session_id: string;
  agent_slug: string;
  status: string;
  question: Json;
  answer: Json | null;
  answered_by: string | null;
  answered_at: string | null;
  created_at: string;
}): SerializedAgentQuestion {
  return {
    id: row.id,
    sessionId: row.session_id,
    agentSlug: row.agent_slug,
    status: row.status,
    question: row.question as unknown as AgentQuestionPayload,
    answer: (row.answer as SerializedAgentQuestion["answer"]) ?? null,
    answeredBy: row.answered_by,
    answeredAt: row.answered_at,
    createdAt: row.created_at,
  };
}
