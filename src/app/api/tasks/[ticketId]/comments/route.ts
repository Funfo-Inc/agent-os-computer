import { NextResponse, type NextRequest } from "next/server";

import { editableAgentIds } from "@/lib/api/agent-edit-guard";
import {
  reconcileActiveRunsAgainstRuntime,
  type ActiveRunRow,
} from "@/lib/api/background-runs-reconcile";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  commentMutationFlags,
  type CommentMutationFlags,
} from "@/lib/discussion/comment-access";
import {
  commentCursor,
  olderThanCursorFilter,
  parseCommentCursor,
  parseCommentPageLimit,
  sortCommentsAscending,
  type CommentCursor,
} from "@/lib/discussion/comment-pagination";
import { newlyMentionedUserIds } from "@/lib/discussion/mention-edit";
import { pendingRepliesFor, type PendingReply } from "@/lib/discussion/mention-queue";
import { readDiscussionBody } from "@/lib/discussion/message-limits";
import { usesTicketTurnEngine } from "@/lib/feed/turns/engine";
import { tenantRuntimeSupportsTurns } from "@/lib/feed/turns/runtime-gate";
import { scheduleTurnDispatch } from "@/lib/feed/turns/kick";
import { loadPendingDiscussionTurnReplies } from "@/lib/feed/turns/pending";
import { postTicketComment } from "@/lib/feed/turns/store";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { markCommentNotificationsSubjectDeleted } from "@/lib/inbox/notify";
import { directoryNameMap, type MentionableAgent } from "@/lib/projects/directory";
import { mentionedAgentSlugs, mentionedUserIds } from "@/lib/projects/mentions";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket, type TaskTenantRole } from "@/lib/tasks/access";
import { notifyTaskComment } from "@/lib/tasks/notifications";
import {
  enqueueTicketAgentRuns,
  MAX_AGENTS_PER_TICKET_MESSAGE,
  resolveTicketUserLocale,
  TICKET_MENTION_TRIGGER_KIND,
  type TicketRunRequest,
} from "@/lib/tasks/ticket-agent-runs";
import {
  loadTicketAgentRunAccess,
  loadTicketDirectory,
  runnableTicketAgents,
  type TicketDirectory,
} from "@/lib/tasks/ticket-directory";
import type { AgentRow, TaskCommentRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const ACTIVE_RUN_STATUSES = ["queued", "running", "waiting_approval"];

export type TaskComment = TaskCommentRow &
  CommentMutationFlags & {
    agent: Pick<AgentRow, "id" | "slug" | "name"> | null;
  };

/** A comment row as selected below — the author join, before mutation flags. */
type TaskCommentJoined = TaskCommentRow & {
  agent: Pick<AgentRow, "id" | "slug" | "name"> | null;
};

const COMMENT_SELECT = "*, agent:agents!task_comments_agent_id_fkey(id, slug, name)";

/** An agent that was mentioned and whose run hasn't produced its reply yet. */
export type PendingAgentReply = PendingReply;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { ticketId } = await params;
  const found = await ensureTicket(tenant.tenantId, ticketId, tenant.userId, tenant.role);
  if (!found.ok) return found.response;

  // No `limit` keeps the legacy contract — the full history in one response —
  // for callers that predate pagination (the agent-detail task feed).
  const limit = parseCommentPageLimit(request.nextUrl.searchParams.get("limit"));
  const beforeParam = request.nextUrl.searchParams.get("before");
  const before = parseCommentCursor(beforeParam);
  if (beforeParam && !before) {
    return NextResponse.json({ error: "invalid before cursor" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  // Pending runs before the page: reconciling them is what lands an overdue
  // reply, and this response must carry the reply it retires the typing
  // indicator for — the project comments route says why in full.
  // A ticket on the turn engine lists its live turns; runs the old engine
  // started before the switch still show until they land.
  // `live` tells the client to follow the ticket's own topic (`ticket:<id>`)
  // instead of tightening its poll while a reply is pending.
  const live = usesTicketTurnEngineRow(await loadTicketEngine(admin, tenant.tenantId, ticketId));
  const pending = before
    ? []
    : [
        ...(live
          ? await loadPendingDiscussionTurnReplies(admin, tenant.tenantId, { surface: "ticket", ticketId })
          : []),
        ...(await pendingAgentReplies(admin, tenant.tenantId, ticketId)),
      ];
  const loaded =
    limit === null
      ? await loadAllComments(admin, tenant.tenantId, ticketId)
      : await loadCommentPage(admin, tenant.tenantId, ticketId, limit, before);
  if (!loaded.ok) {
    return NextResponse.json({ error: loaded.error }, { status: 500, headers: NO_STORE });
  }

  // Decorate each row with what this caller may do to it, so the composer's
  // edit/delete affordances don't have to re-derive the rule client-side (and
  // can't drift from what PATCH/DELETE below actually enforce).
  const rows = loaded.comments;
  const editableAgents = await editableAgentIds({
    tenantId: tenant.tenantId,
    agentIds: rows.map((row) => row.agent_id),
    userId: tenant.userId,
    callerRole: tenant.role,
  });

  return NextResponse.json(
    {
      comments: rows.map((row) => ({
        ...row,
        ...commentMutationFlags(row, tenant.userId, editableAgents),
      })),
      pending,
      has_more: loaded.hasMore,
      next_before: loaded.nextBefore,
      live,
      // Owners and admins may stop anyone's reply (the cancel route's rule).
      can_stop_turns: tenant.role === "owner" || tenant.role === "admin",
    },
    { headers: NO_STORE },
  );
}

type LoadedComments =
  | { ok: true; comments: TaskCommentJoined[]; hasMore: boolean; nextBefore: string | null }
  | { ok: false; error: string };

async function loadAllComments(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ticketId: string,
): Promise<LoadedComments> {
  const { data, error } = await admin
    .from("task_comments")
    .select(COMMENT_SELECT)
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: true });
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    comments: (data ?? []) as TaskCommentJoined[],
    hasMore: false,
    nextBefore: null,
  };
}

/**
 * One page: the newest `limit` top-level comments older than `before`, plus
 * every reply of those parents — the client attaches replies to their parent,
 * so a page must keep threads whole or the orphaned replies would silently
 * vanish. `next_before` points at the page's oldest top-level comment.
 */
async function loadCommentPage(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ticketId: string,
  limit: number,
  before: CommentCursor | null,
): Promise<LoadedComments> {
  let query = admin
    .from("task_comments")
    .select(COMMENT_SELECT)
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticketId)
    .is("parent_id", null);
  if (before) query = query.or(olderThanCursorFilter(before));
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (error) return { ok: false, error: error.message };

  const fetched = (data ?? []) as TaskCommentJoined[];
  const hasMore = fetched.length > limit;
  const page = fetched.slice(0, limit);
  const nextBefore = hasMore && page.length > 0 ? commentCursor(page[page.length - 1]) : null;
  if (page.length === 0) return { ok: true, comments: [], hasMore, nextBefore };

  const { data: replyData, error: replyError } = await admin
    .from("task_comments")
    .select(COMMENT_SELECT)
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticketId)
    .in(
      "parent_id",
      page.map((row) => row.id),
    );
  if (replyError) return { ok: false, error: replyError.message };

  return {
    ok: true,
    comments: sortCommentsAscending([...page, ...((replyData ?? []) as TaskCommentJoined[])]),
    hasMore,
    nextBefore,
  };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { ticketId } = await params;
  const found = await ensureTicket(tenant.tenantId, ticketId, tenant.userId, tenant.role);
  if (!found.ok) return found.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const checkedBody = readDiscussionBody(body.body);
  if (!checkedBody.ok) {
    return NextResponse.json({ error: checkedBody.error }, { status: checkedBody.status, headers: NO_STORE });
  }
  const text = checkedBody.text;
  const parentId = uuidOrNull(body.parent_id);
  if (body.parent_id != null && !parentId) {
    return NextResponse.json({ error: "parent_id must be a UUID" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  if (parentId) {
    // One-level threads: the parent must be a top-level message on this ticket.
    const { data: parent, error: parentError } = await admin
      .from("task_comments")
      .select("id, parent_id")
      .eq("tenant_id", tenant.tenantId)
      .eq("ticket_id", ticketId)
      .eq("id", parentId)
      .maybeSingle();
    if (parentError) {
      return NextResponse.json({ error: parentError.message }, { status: 500, headers: NO_STORE });
    }
    if (!parent) {
      return NextResponse.json({ error: "parent comment not found" }, { status: 404, headers: NO_STORE });
    }
    if ((parent as { parent_id: string | null }).parent_id !== null) {
      return NextResponse.json(
        { error: "replies to replies are not supported" },
        { status: 400, headers: NO_STORE },
      );
    }
  }

  const mentions = await resolveTicketMentions(admin, tenant, ticketId, text);
  // Same gate as groups: the agent computer must have the adapter, or the
  // mention runs the old way (runtime-gate.ts).
  if (
    usesTicketTurnEngineRow(await loadTicketEngine(admin, tenant.tenantId, ticketId)) &&
    (await tenantRuntimeSupportsTurns(admin, tenant.tenantId))
  ) {
    const clientId = uuidOrNull(body.id);
    if (body.id != null && !clientId) {
      return NextResponse.json({ error: "id must be a UUID" }, { status: 400, headers: NO_STORE });
    }
    return postWithTurnEngine({
      admin,
      tenant,
      ticketId,
      parentId,
      text,
      messageId: clientId ?? crypto.randomUUID(),
      mentions,
    });
  }

  const { data, error } = await admin
    .from("task_comments")
    .insert({
      tenant_id: tenant.tenantId,
      ticket_id: ticketId,
      parent_id: parentId,
      author_id: tenant.userId,
      body: text,
    })
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create comment" },
      { status: 500, headers: NO_STORE },
    );
  }
  const comment = data as TaskCommentRow;

  const { directory, names, mentionedPeople, mentionedAgents } = mentions;

  await notifyTaskComment({
    admin,
    tenantId: tenant.tenantId,
    ticketId,
    authorUserId: tenant.userId,
    parentId,
    mentionedUserIds: mentionedPeople,
    body: text,
    commentId: comment.id,
    names,
  });

  // `@agent` runs the agent; its reply is posted back into this thread when the
  // run finishes (src/lib/tasks/ticket-agent-runs.ts).
  let queuedAgents: string[] = [];
  if (mentionedAgents.length > 0) {
    const { data: ticket } = await admin
      .from("task_tickets")
      .select("id, title, description")
      .eq("tenant_id", tenant.tenantId)
      .eq("id", ticketId)
      .maybeSingle();
    if (ticket) {
      const caller = directory.people.find((person) => person.userId === tenant.userId);
      const locale = await resolveTicketUserLocale(admin, tenant.userId);
      const requests: TicketRunRequest[] = mentionedAgents.map((agent) => ({
        admin,
        tenantId: tenant.tenantId,
        ticket: ticket as TicketRunRequest["ticket"],
        message: comment,
        threadRootId: parentId ?? comment.id,
        // A channel-level mention is answered in the channel; a mention inside
        // a thread is answered in that thread.
        replyParentId: parentId,
        agent: { id: agent.agentId, slug: agent.slug, name: agent.name },
        requestedByUserId: tenant.userId,
        requestedByEmail: tenant.userEmail,
        requestedByName: caller?.name ?? null,
        locale,
        names,
      }));
      const outcomes = await enqueueTicketAgentRuns(requests);
      queuedAgents = outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.agentSlug);
    }
  }

  return NextResponse.json(
    { comment, queued_agents: queuedAgents },
    { status: 201, headers: NO_STORE },
  );
}

type TicketMentions = {
  directory: TicketDirectory;
  names: Map<string, string>;
  mentionedPeople: string[];
  mentionedAgents: MentionableAgent[];
};

type TicketCaller = { tenantId: string; userId: string; userEmail: string | null; role: TaskTenantRole };

/** Who a new comment notifies and which agents it wakes. Both engines share it. */
async function resolveTicketMentions(
  admin: ReturnType<typeof supabaseAdmin>,
  tenant: TicketCaller,
  ticketId: string,
  text: string,
): Promise<TicketMentions> {
  // Mentions resolve against the ticket's directory, so an `@` that names
  // somebody who can't open the ticket is inert: it renders as text and wakes
  // nobody.
  const directory = await loadTicketDirectory(admin, tenant.tenantId, ticketId).catch(() => ({
    people: [],
    agents: [],
  }));
  const names = directoryNameMap(directory);
  const visibleUserIds = new Set(directory.people.map((person) => person.userId));
  const mentionedPeople = mentionedUserIds(text).filter((userId) => visibleUserIds.has(userId));
  // Mentioning an agent RUNS it, so the poster must be allowed to run it — the
  // gate `POST /api/tasks` applies before assigning a ticket to an agent. A
  // mention that doesn't clear it stays inert. `names` above keeps the
  // unfiltered directory so existing mentions still render their names.
  const runAccess = await loadTicketAgentRunAccess(admin, tenant.tenantId, tenant.userId).catch(
    () => ({ grants: new Set<string>(), runFields: new Map() }),
  );
  const mentionedAgents = runnableTicketAgents(
    mentionedAgentSlugs(text)
      .map((slug) => directory.agents.find((agent) => agent.slug === slug))
      .filter((agent): agent is (typeof directory.agents)[number] => Boolean(agent))
      .slice(0, MAX_AGENTS_PER_TICKET_MESSAGE),
    tenant.userId,
    tenant.role,
    runAccess.grants,
    runAccess.runFields,
  );

  return { directory, names, mentionedPeople, mentionedAgents };
}

/** Which engine answers this ticket's mentions: its own flag, or its project's. */
async function loadTicketEngine(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ticketId: string,
): Promise<{ ticket: { agent_engine: string }; project: { agent_engine: string } | null } | null> {
  const { data: ticket } = await admin
    .from("task_tickets")
    .select("agent_engine, project_id")
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .maybeSingle();
  if (!ticket) return null;
  const projectId = (ticket as { project_id: string | null }).project_id;
  if (!projectId) return { ticket, project: null };
  const { data: project } = await admin
    .from("task_projects")
    .select("agent_engine")
    .eq("tenant_id", tenantId)
    .eq("id", projectId)
    .maybeSingle();
  return { ticket, project: (project as { agent_engine: string } | null) ?? null };
}

function usesTicketTurnEngineRow(engine: Awaited<ReturnType<typeof loadTicketEngine>>): boolean {
  return engine !== null && usesTicketTurnEngine(engine.ticket, engine.project);
}

/**
 * A comment on a ticket on the turn engine (docs/plans/robust-group-chat.md,
 * Phase 5): the comment and the turns its mentions start, in one transaction
 * (`ticket_post_comment`); the agents answer as live cards through their
 * agent computers' `agentos` adapter. A retry with the same client id is a
 * replay. Notifications fire once, from the first post.
 */
async function postWithTurnEngine(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  tenant: TicketCaller;
  ticketId: string;
  parentId: string | null;
  text: string;
  messageId: string;
  mentions: TicketMentions;
}): Promise<NextResponse> {
  const { admin, tenant, mentions } = input;
  const locale =
    mentions.mentionedAgents.length > 0 ? await resolveTicketUserLocale(admin, tenant.userId) : DEFAULT_LOCALE;
  const posted = await postTicketComment(admin, {
    tenantId: tenant.tenantId,
    ticketId: input.ticketId,
    authorId: tenant.userId,
    messageId: input.messageId,
    parentId: input.parentId,
    body: input.text,
    agents: mentions.mentionedAgents.map((agent) => ({ id: agent.agentId, slug: agent.slug })),
    locale,
  });
  if (!posted.ok) {
    return NextResponse.json({ error: posted.error }, { status: posted.status, headers: NO_STORE });
  }
  const { data: comment } = await admin
    .from("task_comments")
    .select("*")
    .eq("tenant_id", tenant.tenantId)
    .eq("id", posted.posted.message.id)
    .maybeSingle();
  if (!comment) {
    return NextResponse.json({ error: "failed to load the comment" }, { status: 500, headers: NO_STORE });
  }
  const queuedAgents = posted.posted.turns.map((turn) => turn.agent_slug);
  if (posted.posted.replayed) {
    return NextResponse.json({ comment, queued_agents: queuedAgents }, { headers: NO_STORE });
  }

  await notifyTaskComment({
    admin,
    tenantId: tenant.tenantId,
    ticketId: input.ticketId,
    authorUserId: tenant.userId,
    parentId: input.parentId,
    mentionedUserIds: mentions.mentionedPeople,
    body: input.text,
    commentId: comment.id,
    names: mentions.names,
  });
  if (posted.posted.turns.length > 0) scheduleTurnDispatch(tenant.tenantId);

  return NextResponse.json({ comment, queued_agents: queuedAgents }, { status: 201, headers: NO_STORE });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { ticketId } = await params;
  const found = await ensureTicket(tenant.tenantId, ticketId, tenant.userId, tenant.role);
  if (!found.ok) return found.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const commentId = uuidOrNull(body.comment_id ?? body.id);
  if (!commentId) {
    return NextResponse.json({ error: "comment_id is required" }, { status: 400, headers: NO_STORE });
  }
  const checkedBody = readDiscussionBody(body.body);
  if (!checkedBody.ok) {
    return NextResponse.json({ error: checkedBody.error }, { status: checkedBody.status, headers: NO_STORE });
  }
  const text = checkedBody.text;

  const admin = supabaseAdmin();
  const target = await loadMutableComment(admin, {
    tenantId: tenant.tenantId,
    ticketId,
    commentId,
    userId: tenant.userId,
    role: tenant.role,
  });
  if (!target.ok) return target.response;
  if (!target.flags.can_edit) {
    return NextResponse.json(
      { error: "comment not found or not editable" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { data, error } = await admin
    .from("task_comments")
    .update({ body: text })
    .eq("tenant_id", tenant.tenantId)
    .eq("ticket_id", ticketId)
    .eq("id", commentId)
    .select("*")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json(
      { error: "comment not found or not editable" },
      { status: 403, headers: NO_STORE },
    );
  }

  await notifyTaskCommentEdit({
    admin,
    tenantId: tenant.tenantId,
    ticketId,
    commentId,
    editorUserId: tenant.userId,
    previous: target.comment,
    nextBody: text,
  });

  return NextResponse.json(
    { comment: { ...(data as TaskCommentRow), ...target.flags } },
    { headers: NO_STORE },
  );
}

/**
 * Notify the people an edit newly names.
 *
 * Mentioning someone used to be a send-time-only event, so the ordinary way
 * people loop a colleague in — post, notice you left them out, edit them in —
 * reached nobody, while the edited comment sat on the ticket looking exactly
 * like one that had been delivered. Only the names the edit ADDED are news:
 * the ticket and the thread have already heard about the comment itself.
 *
 * The notification is attributed to the comment's own author, which is not
 * necessarily the editor (an agent's comment can be edited by someone who may
 * edit that agent) — `newlyMentionedUserIds` drops the editor, and the fan-out
 * drops the author.
 *
 * Best-effort, like the send-time fan-out: an edit that saved must not report
 * failure because a notification didn't.
 */
async function notifyTaskCommentEdit(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  tenantId: string;
  ticketId: string;
  commentId: string;
  editorUserId: string;
  previous: MutableTaskComment;
  nextBody: string;
}): Promise<void> {
  const added = newlyMentionedUserIds({
    previousBody: input.previous.body,
    nextBody: input.nextBody,
    authorUserId: input.editorUserId,
  });
  if (added.length === 0) return;

  // Same directory gate as the send route: an `@` naming somebody who can't
  // open the ticket is inert here too.
  const directory = await loadTicketDirectory(input.admin, input.tenantId, input.ticketId).catch(
    () => ({ people: [], agents: [] }),
  );
  const visibleUserIds = new Set(directory.people.map((person) => person.userId));
  const reachable = added.filter((userId) => visibleUserIds.has(userId));
  if (reachable.length === 0) return;

  await notifyTaskComment({
    admin: input.admin,
    tenantId: input.tenantId,
    ticketId: input.ticketId,
    authorUserId: input.previous.author_id,
    agentId: input.previous.agent_id,
    parentId: input.previous.parent_id,
    mentionedUserIds: reachable,
    mentionsOnly: true,
    body: input.nextBody,
    commentId: input.commentId,
    names: directoryNameMap(directory),
  });
}

/**
 * Delete a message you control — your own, or one posted by an agent you may
 * edit. Replies cascade with their parent (the FK is `on delete cascade`),
 * matching how a deleted Slack message takes its thread with it, so the
 * notifications for those replies are marked deleted alongside the parent's.
 *
 * The notifications are marked, never removed: their emails have already been
 * delivered, so the inbox keeps a row saying the message was deleted rather
 * than leaving the recipient with a mail for something it denies happened.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { ticketId } = await params;
  const found = await ensureTicket(tenant.tenantId, ticketId, tenant.userId, tenant.role);
  if (!found.ok) return found.response;

  const commentId = uuidOrNull(request.nextUrl.searchParams.get("comment_id"));
  if (!commentId) {
    return NextResponse.json({ error: "comment_id is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const target = await loadMutableComment(admin, {
    tenantId: tenant.tenantId,
    ticketId,
    commentId,
    userId: tenant.userId,
    role: tenant.role,
  });
  if (!target.ok) return target.response;
  if (!target.flags.can_delete) {
    return NextResponse.json(
      { error: "comment not found or not deletable" },
      { status: 403, headers: NO_STORE },
    );
  }

  // Read the replies before the cascade takes them, so their notifications can
  // be cleared too.
  const { data: replies } = await admin
    .from("task_comments")
    .select("id")
    .eq("tenant_id", tenant.tenantId)
    .eq("ticket_id", ticketId)
    .eq("parent_id", commentId);

  const { data, error } = await admin
    .from("task_comments")
    .delete()
    .eq("tenant_id", tenant.tenantId)
    .eq("ticket_id", ticketId)
    .eq("id", commentId)
    .select("id")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json(
      { error: "comment not found or not deletable" },
      { status: 403, headers: NO_STORE },
    );
  }

  await markCommentNotificationsSubjectDeleted(admin, {
    tenantId: tenant.tenantId,
    commentIds: [commentId, ...((replies ?? []) as { id: string }[]).map((row) => row.id)],
  });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

/**
 * Load a comment on this ticket together with what `userId` may do to it.
 * Missing rows read as 404; the caller turns a false flag into 403.
 */
async function loadMutableComment(
  admin: ReturnType<typeof supabaseAdmin>,
  params: {
    tenantId: string;
    ticketId: string;
    commentId: string;
    userId: string;
    role: TaskTenantRole;
  },
): Promise<
  | { ok: true; flags: CommentMutationFlags; comment: MutableTaskComment }
  | { ok: false; response: NextResponse<{ error: string }> }
> {
  const { data, error } = await admin
    .from("task_comments")
    .select("id, author_id, agent_id, parent_id, body, status")
    .eq("tenant_id", params.tenantId)
    .eq("ticket_id", params.ticketId)
    .eq("id", params.commentId)
    .maybeSingle();
  if (error) {
    return {
      ok: false,
      response: NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE }),
    };
  }
  if (!data) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "comment not found" },
        { status: 404, headers: NO_STORE },
      ),
    };
  }
  // An agent's live card is still being written: an edit would be
  // overwritten by its next frame, and a deleted card written again.
  if ((data as { status?: string }).status === "streaming") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "This reply is still being written. Stop it first, or wait until it finishes." },
        { status: 409, headers: NO_STORE },
      ),
    };
  }
  const comment = data as MutableTaskComment;
  const editableAgents = await editableAgentIds({
    tenantId: params.tenantId,
    agentIds: [comment.agent_id],
    userId: params.userId,
    callerRole: params.role,
  });
  return {
    ok: true,
    flags: commentMutationFlags(comment, params.userId, editableAgents),
    comment,
  };
}

/**
 * The parts of a comment an edit needs: who owns it (for the permission
 * flags), which thread it sits in (for the notification), and the body being
 * replaced — an edit's fan-out is a diff against it, so the old text has to be
 * read before the update overwrites it.
 */
type MutableTaskComment = {
  author_id: string | null;
  agent_id: string | null;
  parent_id: string | null;
  body: string;
};

/**
 * Mention-triggered agent runs this ticket is still waiting on, so the UI can
 * show "working…" instead of silence between the mention and the reply.
 *
 * Reconciled against the runtime first: the runtime owns the canonical
 * lifecycle, and a run that finished while nothing was watching would otherwise
 * sit "queued" — and its reply unposted — until the 5-minute sweeper. Polling
 * this endpoint is therefore itself the trigger that lands the answer.
 */
async function pendingAgentReplies(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ticketId: string,
): Promise<PendingAgentReply[]> {
  const listActive = async () => {
    const { data } = await admin
      .from("background_agent_runs")
      .select("id, tenant_id, agent_id, session_id, runtime_run_id, status, metadata, created_at, updated_at")
      .eq("tenant_id", tenantId)
      .eq("trigger_kind", TICKET_MENTION_TRIGGER_KIND)
      .in("status", ACTIVE_RUN_STATUSES)
      .filter("metadata->task_mention->>ticket_id", "eq", ticketId)
      .order("created_at", { ascending: true })
      .limit(20);
    return (data ?? []) as (ActiveRunRow & {
      agent_id: string | null;
      metadata: unknown;
    })[];
  };
  const rows = await listActive();
  if (rows.length === 0) return [];

  let active = await reconcileActiveRunsAgainstRuntime(rows);
  // A run reconciled just now hands the turn to the next mentioned agent,
  // whose row is registered AFTER the listing above: re-list once so the
  // indicator moves straight to it. A row this fresh is trusted without a probe.
  if (active.length < rows.length) {
    const known = new Set(rows.map((run) => run.id));
    const fresh = await listActive();
    active = [...active, ...fresh.filter((run) => !known.has(run.id))];
  }
  return pendingRepliesFor(active, "task_mention");
}

async function ensureTicket(
  tenantId: string,
  ticketId: string,
  userId: string,
  role: TaskTenantRole,
): Promise<
  | { ok: true }
  | { ok: false; response: NextResponse<{ error: string }> }
> {
  const admin = supabaseAdmin();
  let access: Awaited<ReturnType<typeof canAccessTicket>>;
  try {
    access = await canAccessTicket({ admin, tenantId, ticketId, userId, role });
  } catch (err) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: err instanceof Error ? err.message : "failed to check ticket access" },
        { status: 500, headers: NO_STORE },
      ),
    };
  }
  if (!access.allowed) {
    return {
      ok: false,
      response: NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE }),
    };
  }
  return { ok: true };
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}
