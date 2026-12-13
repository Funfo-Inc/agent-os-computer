import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  isReactableEmoji,
  parseReactions,
  toggleReaction,
} from "@/lib/discussion/reactions";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Toggle the caller's emoji reaction on one of a ticket's messages.
 * Read-modify-write on the comment's `reactions` jsonb — last write wins,
 * which is fine at discussion scale; the poll converges everyone quickly.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const { ticketId } = await params;
  const admin = supabaseAdmin();
  const access = await canAccessTicket({
    admin,
    tenantId: tenant.tenantId,
    ticketId,
    userId: tenant.userId,
    role: tenant.role,
  }).catch(() => ({ allowed: false }));
  if (!access.allowed) {
    return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const commentId = typeof body.comment_id === "string" ? body.comment_id : null;
  const emoji = typeof body.emoji === "string" ? body.emoji : null;
  if (!commentId || !emoji || !isReactableEmoji(emoji)) {
    return NextResponse.json(
      { error: "comment_id and a valid emoji are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const { data: comment, error: readError } = await admin
    .from("task_comments")
    .select("id, reactions")
    .eq("tenant_id", tenant.tenantId)
    .eq("ticket_id", ticketId)
    .eq("id", commentId)
    .maybeSingle();
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500, headers: NO_STORE });
  }
  if (!comment) {
    return NextResponse.json({ error: "comment not found" }, { status: 404, headers: NO_STORE });
  }

  const reactions = toggleReaction(parseReactions(comment.reactions), emoji, tenant.userId);
  const { error: writeError } = await admin
    .from("task_comments")
    .update({ reactions })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", commentId);
  if (writeError) {
    return NextResponse.json({ error: writeError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ reactions }, { headers: NO_STORE });
}
