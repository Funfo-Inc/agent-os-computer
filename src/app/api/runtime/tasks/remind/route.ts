import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";
import { notifyTaskComment } from "@/lib/tasks/notifications";
import { peopleOnTickets } from "@/lib/tasks/people-on-tickets";
import type { TaskTicketRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/tasks/remind
 *
 * Runtime-only callback behind `task_assign`'s `remind` (docs/tasks.md, "Tasks
 * for people"): a nudge in a task's thread, written as the agent, that reaches
 * the people the task is with — in the Inbox, and by email where they get task
 * email — and not the person asking, who already knows.
 *
 * Only a task for people, still open, that the acting person can open
 * (`canAccessTicket`; anything else reads as "not found", as on the other
 * routes). The message names each person with a mention token, so the thread
 * shows who was reminded, and the notification is the mention kind
 * (`mentionsOnly`: nobody else on the task is pinged for it).
 *
 * Body: { tenantId, actingUserId, agentSlug, ticketId, message }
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
  const message = stringValue(payload?.message)?.slice(0, 2_000) ?? null;
  if (!message) {
    return NextResponse.json(
      { error: "message is required — what to tell them, in the language they read" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const { data: ticketRaw, error: ticketError } = await admin
    .from("task_tickets")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .maybeSingle();
  if (ticketError) {
    return NextResponse.json({ error: ticketError.message }, { status: 500, headers: NO_STORE });
  }
  const ticket = ticketRaw as TaskTicketRow | null;
  const notFound = () => NextResponse.json({ error: "task not found" }, { status: 404, headers: NO_STORE });
  if (!ticket) return notFound();

  let recipients: string[];
  try {
    const access = await canAccessTicket({ admin, tenantId, ticketId, userId: actingUserId, role: tenantRole });
    if (!access.allowed) return notFound();
    if (ticket.assignee_type !== "user") {
      return NextResponse.json(
        { error: "that task is an agent's work, not a task for a person — there is nobody to remind" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (ticket.status === "done") {
      return NextResponse.json(
        { error: "that task is done — reopen it first if it still needs doing" },
        { status: 400, headers: NO_STORE },
      );
    }
    const people = (await peopleOnTickets(admin, tenantId, [ticket])).get(ticket.id) ?? [];
    recipients = people.filter((id) => id !== actingUserId);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE });
  }
  if (recipients.length === 0) {
    return NextResponse.json(
      { error: "nobody else is on this task — it is the person's own to-do, so there is nobody to remind" },
      { status: 400, headers: NO_STORE },
    );
  }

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

  const names = await agentSafeDisplayNames(recipients);
  // The thread's mention token (src/lib/projects/mentions.ts): no `|` or `>`
  // in the label, at most 80 characters.
  const label = (id: string) => (names.get(id) ?? "member").replace(/[|>]/g, "").slice(0, 80);
  const body = `${recipients.map((id) => `<@u:${id}|${label(id)}>`).join(" ")} ${message}`;

  const { data: comment, error: insertError } = await admin
    .from("task_comments")
    .insert({
      tenant_id: tenantId,
      ticket_id: ticketId,
      // The agent wrote it, as with every comment an agent leaves on a task.
      agent_id: agentId,
      author_id: null,
      body,
    })
    .select("id")
    .single();
  if (insertError || !comment) {
    return NextResponse.json(
      { error: insertError?.message ?? "failed to post the reminder" },
      { status: 500, headers: NO_STORE },
    );
  }

  await notifyTaskComment({
    admin,
    tenantId,
    ticketId,
    ticketTitle: ticket.title,
    agentId,
    body,
    commentId: comment.id as string,
    mentionedUserIds: recipients,
    mentionsOnly: true,
    names: new Map(recipients.map((id) => [`user:${id}`, label(id)])),
  });

  return NextResponse.json(
    { reminded: recipients.map((id) => names.get(id) ?? null), comment_id: comment.id },
    { headers: NO_STORE },
  );
}
