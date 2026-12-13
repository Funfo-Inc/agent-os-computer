import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import {
  isReactableEmoji,
  parseReactions,
  toggleReaction,
} from "@/lib/discussion/reactions";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Toggle the caller's emoji reaction on a project discussion message — the
 * project-lane twin of `/api/tasks/[ticketId]/comments/reaction`.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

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

  const admin = supabaseAdmin();
  const { data: comment, error: readError } = await admin
    .from("project_comments")
    .select("id, reactions")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .eq("id", commentId)
    .maybeSingle();
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500, headers: NO_STORE });
  }
  if (!comment) {
    return NextResponse.json({ error: "comment not found" }, { status: 404, headers: NO_STORE });
  }

  const reactions = toggleReaction(
    parseReactions(comment.reactions),
    emoji,
    resolved.access.userId,
  );
  const { error: writeError } = await admin
    .from("project_comments")
    .update({ reactions })
    .eq("tenant_id", resolved.access.tenantId)
    .eq("id", commentId);
  if (writeError) {
    return NextResponse.json({ error: writeError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ reactions }, { headers: NO_STORE });
}
