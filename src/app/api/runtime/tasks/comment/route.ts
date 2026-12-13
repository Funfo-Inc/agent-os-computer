import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/tasks/comment
 *
 * Runtime-only callback behind `progress_update`, and behind the
 * `project_task_comment` tool of runtime images before 0.387.0: read the thread
 * on a ticket, and post to it as the calling agent.
 *
 * Attribution matches how a scheduled run already records its result — the row
 * carries `agent_id` and a null `author_id` (`appendTaskComment` in
 * src/lib/tasks/run-due-agent-tickets.ts), so a comment an agent writes from
 * chat is indistinguishable from one it wrote while running the ticket, and
 * the board renders both the same way.
 *
 * Like that path, an agent comment does NOT fire `notifyTaskComment`: run
 * results have never notified, and an agent working a ticket can post several
 * times in a row. Humans still get the board and the ticket thread.
 *
 * Body: { tenantId, actingUserId, agentSlug, ticketId, body? }
 *       — omit `body` to read the thread without posting.
 */
export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, payload);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug, tenantRole } = authorized.actor;

  const ticketId = stringValue(payload?.ticketId);
  if (!ticketId) {
    return NextResponse.json({ error: "ticketId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  try {
    const access = await canAccessTicket({
      admin,
      tenantId,
      ticketId,
      userId: actingUserId,
      role: tenantRole,
    });
    if (!access.allowed) {
      return NextResponse.json({ error: "task not found" }, { status: 404, headers: NO_STORE });
    }
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE });
  }

  const text = stringValue(payload?.body);
  if (text) {
    let agentId: string | null = null;
    if (agentSlug) {
      const { data: agent } = await admin
        .from("agents")
        .select("id")
        .eq("tenant_id", tenantId)
        .eq("slug", agentSlug)
        .maybeSingle();
      agentId = (agent?.id as string | undefined) ?? null;
    }
    const { error } = await admin.from("task_comments").insert({
      tenant_id: tenantId,
      ticket_id: ticketId,
      // Attributed to the agent, never to the human it is helping — the board
      // must not show a person as the author of text they did not write.
      agent_id: agentId,
      author_id: null,
      body: text.slice(0, 10_000),
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const { data: comments, error: readError } = await admin
    .from("task_comments")
    .select("id, body, created_at, author_id, agent:agents!task_comments_agent_id_fkey(slug)")
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500, headers: NO_STORE });
  }

  type CommentRow = {
    id: string;
    body: string;
    created_at: string;
    author_id: string | null;
    agent?: { slug: string } | { slug: string }[] | null;
  };

  return NextResponse.json(
    {
      posted: Boolean(text),
      comments: ((comments ?? []) as CommentRow[]).map((row) => {
        const agent = Array.isArray(row.agent) ? row.agent[0] : row.agent;
        return {
          comment_id: row.id,
          body: row.body,
          created_at: row.created_at,
          // Who wrote it: an agent slug, or "a person" — user_ids are not
          // resolved to names here, keeping the reply free of PII.
          author: agent?.slug ?? (row.author_id ? "person" : "unknown"),
        };
      }),
    },
    { headers: NO_STORE },
  );
}
