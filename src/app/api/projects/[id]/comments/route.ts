import { NextResponse, type NextRequest } from "next/server";

import { editableAgentIds } from "@/lib/api/agent-edit-guard";
import {
  reconcileActiveRunsAgainstRuntime,
  type ActiveRunRow,
} from "@/lib/api/background-runs-reconcile";
import { NO_STORE, resolveProjectAccess, type ProjectAccess } from "@/lib/api/projects";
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
import { markCommentNotificationsSubjectDeleted } from "@/lib/inbox/notify";
import {
  directoryNameMap,
  loadProjectDirectory,
  runnableMentionAgents,
  type MentionableAgent,
  type ProjectDirectory,
} from "@/lib/projects/directory";
import {
  enqueueArtifactAgentRuns,
  ARTIFACT_MENTION_TRIGGER_KIND,
  type ArtifactRunRequest,
} from "@/lib/projects/artifact-agent-runs";
import {
  artifactAnchorKey,
  isArtifactAnchorKind,
  validArtifactAnchorRef,
  type ArtifactAnchorKind,
} from "@/lib/projects/artifact-anchors";
import { usesProjectTurnEngine } from "@/lib/feed/turns/engine";
import { tenantRuntimeSupportsTurns } from "@/lib/feed/turns/runtime-gate";
import { scheduleTurnDispatch } from "@/lib/feed/turns/kick";
import { loadPendingDiscussionTurnReplies } from "@/lib/feed/turns/pending";
import { postProjectComment } from "@/lib/feed/turns/store";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { mentionPeers } from "@/lib/projects/agent-reply-mentions";
import { mentionedAgentSlugs, mentionedUserIds } from "@/lib/projects/mentions";
import { notifyProjectComment } from "@/lib/projects/notifications";
import {
  enqueueTopicAgentRuns,
  MAX_AGENTS_PER_MESSAGE,
  resolveUserLocale,
  type TopicRunRequest,
} from "@/lib/projects/topic-agent-runs";
import { ensureDefaultTopic, loadTopic, touchTopic } from "@/lib/projects/topics";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { AgentRow, ProjectCommentRow, ProjectTopicRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export type ProjectCommentPayload = ProjectCommentRow &
  CommentMutationFlags & {
    agent: Pick<AgentRow, "id" | "slug" | "name"> | null;
  };

/** A comment row as selected below — the author join, before mutation flags. */
type ProjectCommentJoined = ProjectCommentRow & {
  agent: Pick<AgentRow, "id" | "slug" | "name"> | null;
};

const COMMENT_SELECT = "*, agent:agents!project_comments_agent_id_fkey(id, slug, name)";

/** An agent that was mentioned and whose run hasn't produced its reply yet. */
export type PendingAgentReply = PendingReply;

// `project` is the pre-topics flat feed. The migration moved those rows into
// each project's `general` topic, so it stays readable but nothing new is
// written with it. `table` / `page` / `app` are the artifact channels
// (docs/plans/artifact-discussion.md); `task` and `table_row` stay reserved —
// the ticket channel shipped on `task_comments`, and rows are referred to in
// their table's channel rather than holding their own.
const ANCHOR_KINDS = new Set(["project", "topic", "table", "page", "app"]);

const ACTIVE_RUN_STATUSES = ["queued", "running", "waiting_approval"];

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const anchorKind = request.nextUrl.searchParams.get("anchor_kind") ?? "topic";
  if (!ANCHOR_KINDS.has(anchorKind)) {
    return NextResponse.json({ error: "unsupported anchor_kind" }, { status: 400, headers: NO_STORE });
  }

  // No `limit` keeps the legacy contract — the full history in one response —
  // for callers that predate pagination.
  const limit = parseCommentPageLimit(request.nextUrl.searchParams.get("limit"));
  const beforeParam = request.nextUrl.searchParams.get("before");
  const before = parseCommentCursor(beforeParam);
  if (beforeParam && !before) {
    return NextResponse.json({ error: "invalid before cursor" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  let anchorRef = request.nextUrl.searchParams.get("anchor_ref");
  if (anchorKind === "topic" && !anchorRef) {
    // No topic named: the project's default one, created if this project
    // predates topics.
    const fallback = await ensureDefaultTopic(admin, resolved.access.tenantId, id, resolved.access.userId);
    if (!fallback) {
      return NextResponse.json(
        { comments: [], pending: [], has_more: false, next_before: null },
        { headers: NO_STORE },
      );
    }
    anchorRef = fallback.id;
  }
  if (isArtifactAnchorKind(anchorKind) && (!anchorRef || !validArtifactAnchorRef(anchorKind, anchorRef))) {
    return NextResponse.json({ error: "invalid anchor_ref" }, { status: 400, headers: NO_STORE });
  }

  const anchor = { projectId: id, anchorKind, anchorRef };

  // Pending runs first, then the page. Reconciling them is itself what lands
  // an overdue reply — a run found finished is posted into this anchor on the
  // way through — so a page read beforehand would lack the very reply this
  // response retires the typing indicator for, and the reader would watch the
  // indicator vanish with nothing in its place until the slower idle poll that
  // follows. History pages don't repeat the work: the poll refetches the
  // newest page.
  const legacyPending =
    anchorRef && !before
      ? anchorKind === "topic"
        ? await pendingAgentReplies(admin, resolved.access.tenantId, {
            triggerKind: "project_topic",
            metadataKey: "project_topic",
            field: "topic_id",
            value: anchorRef,
          })
        : isArtifactAnchorKind(anchorKind)
          ? await pendingAgentReplies(admin, resolved.access.tenantId, {
              triggerKind: ARTIFACT_MENTION_TRIGGER_KIND,
              metadataKey: "project_artifact",
              field: "anchor_key",
              value: artifactAnchorKey(anchorKind, anchorRef),
            })
          : []
      : [];
  // A project on the turn engine lists its live turns; runs the old engine
  // started before the switch still show until they land.
  // `live` tells the client to follow the project's topic (`project:<id>`)
  // instead of tightening its poll while a reply is pending.
  const live =
    (anchorKind === "topic" || isArtifactAnchorKind(anchorKind)) &&
    usesProjectTurnEngine(await loadProjectEngine(admin, resolved.access.tenantId, id));
  const turnPending =
    anchorRef && !before && live
      ? await loadPendingDiscussionTurnReplies(admin, resolved.access.tenantId, {
          surface: "project",
          projectId: id,
          anchorKind,
          anchorRef,
        })
      : [];
  const pending = [...turnPending, ...legacyPending];

  const loaded =
    limit === null
      ? await loadAllComments(admin, resolved.access.tenantId, anchor)
      : await loadCommentPage(admin, resolved.access.tenantId, anchor, limit, before);
  if (!loaded.ok) {
    return NextResponse.json({ error: loaded.error }, { status: 500, headers: NO_STORE });
  }

  // Per-row edit/delete capability, so the UI's affordances can't drift from
  // what PATCH/DELETE below enforce. Same rule as the ticket channel.
  const rows = loaded.comments;
  const editableAgents = await editableAgentIds({
    tenantId: resolved.access.tenantId,
    agentIds: rows.map((row) => row.agent_id),
    userId: resolved.access.userId,
    callerRole: resolved.access.tenantRole,
  });

  return NextResponse.json(
    {
      comments: rows.map((row) => ({
        ...row,
        ...commentMutationFlags(row, resolved.access.userId, editableAgents),
      })),
      pending,
      has_more: loaded.hasMore,
      next_before: loaded.nextBefore,
      live,
      // Owners and admins may stop anyone's reply (the cancel route's rule).
      can_stop_turns: resolved.access.tenantRole === "owner" || resolved.access.tenantRole === "admin",
    },
    { headers: NO_STORE },
  );
}

type CommentAnchor = { projectId: string; anchorKind: string; anchorRef: string | null };

type LoadedComments =
  | { ok: true; comments: ProjectCommentJoined[]; hasMore: boolean; nextBefore: string | null }
  | { ok: false; error: string };

function anchoredComments(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  anchor: CommentAnchor,
) {
  let query = admin
    .from("project_comments")
    .select(COMMENT_SELECT)
    .eq("tenant_id", tenantId)
    .eq("project_id", anchor.projectId)
    .eq("anchor_kind", anchor.anchorKind);
  if (anchor.anchorRef) query = query.eq("anchor_ref", anchor.anchorRef);
  return query;
}

async function loadAllComments(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  anchor: CommentAnchor,
): Promise<LoadedComments> {
  const { data, error } = await anchoredComments(admin, tenantId, anchor).order("created_at", {
    ascending: true,
  });
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    comments: (data ?? []) as ProjectCommentJoined[],
    hasMore: false,
    nextBefore: null,
  };
}

/**
 * One page: the newest `limit` top-level comments older than `before`, plus
 * every reply of those parents — the client attaches replies to their parent,
 * so a page must keep threads whole or the orphaned replies would silently
 * vanish. `next_before` points at the page's oldest top-level comment. Same
 * shape as the ticket channel's page.
 */
async function loadCommentPage(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  anchor: CommentAnchor,
  limit: number,
  before: CommentCursor | null,
): Promise<LoadedComments> {
  let query = anchoredComments(admin, tenantId, anchor).is("parent_id", null);
  if (before) query = query.or(olderThanCursorFilter(before));
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (error) return { ok: false, error: error.message };

  const fetched = (data ?? []) as ProjectCommentJoined[];
  const hasMore = fetched.length > limit;
  const page = fetched.slice(0, limit);
  const nextBefore = hasMore && page.length > 0 ? commentCursor(page[page.length - 1]) : null;
  if (page.length === 0) return { ok: true, comments: [], hasMore, nextBefore };

  const { data: replyData, error: replyError } = await anchoredComments(admin, tenantId, anchor).in(
    "parent_id",
    page.map((row) => row.id),
  );
  if (replyError) return { ok: false, error: replyError.message };

  return {
    ok: true,
    comments: sortCommentsAscending([...page, ...((replyData ?? []) as ProjectCommentJoined[])]),
    hasMore,
    nextBefore,
  };
}

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  // Posting needs read access only — viewers can join the discussion even
  // though they can't edit project content (same as task comments).
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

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
  const requestedKind = typeof body.anchor_kind === "string" ? body.anchor_kind : "topic";
  const artifactKind: ArtifactAnchorKind | null = isArtifactAnchorKind(requestedKind)
    ? requestedKind
    : null;
  if (requestedKind !== "topic" && !artifactKind) {
    return NextResponse.json({ error: "unsupported anchor_kind" }, { status: 400, headers: NO_STORE });
  }
  const parentId = uuidOrNull(body.parent_id);
  if (body.parent_id != null && !parentId) {
    return NextResponse.json({ error: "parent_id must be a UUID" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  // Resolve the anchor the message lands on: a topic (looked up, archivable)
  // or an artifact channel (validated by shape — the artifact lives on the
  // runtime volume, and existence isn't worth a round-trip per message).
  let topic: ProjectTopicRow | null = null;
  let anchorRef: string;
  let anchorName: string | null = null;
  if (artifactKind) {
    const ref = typeof body.anchor_ref === "string" ? body.anchor_ref : "";
    if (!validArtifactAnchorRef(artifactKind, ref)) {
      return NextResponse.json({ error: "invalid anchor_ref" }, { status: 400, headers: NO_STORE });
    }
    anchorRef = ref;
    // Display label for notifications and the agent kickoff (table title, page
    // title…). Client-supplied, display-only — same trust level as the body.
    anchorName =
      typeof body.anchor_label === "string"
        ? body.anchor_label.trim().slice(0, 120) || null
        : null;
  } else {
    const requestedTopicId = uuidOrNull(body.anchor_ref ?? body.topic_id);
    topic = requestedTopicId
      ? await loadTopic(admin, resolved.access.tenantId, id, requestedTopicId)
      : await ensureDefaultTopic(admin, resolved.access.tenantId, id, resolved.access.userId);
    if (!topic) {
      return NextResponse.json({ error: "topic not found" }, { status: 404, headers: NO_STORE });
    }
    if (topic.archived_at) {
      return NextResponse.json({ error: "topic is archived" }, { status: 409, headers: NO_STORE });
    }
    anchorRef = topic.id;
  }
  const anchorKind = artifactKind ?? "topic";

  if (parentId) {
    // One-level threads: the parent must be a live top-level message on the
    // same anchor.
    const { data: parent, error: parentError } = await admin
      .from("project_comments")
      .select("id, parent_id, anchor_kind, anchor_ref")
      .eq("tenant_id", resolved.access.tenantId)
      .eq("project_id", id)
      .eq("id", parentId)
      .maybeSingle();
    if (parentError) {
      return NextResponse.json({ error: parentError.message }, { status: 500, headers: NO_STORE });
    }
    if (!parent || parent.anchor_kind !== anchorKind || parent.anchor_ref !== anchorRef) {
      return NextResponse.json({ error: "parent comment not found" }, { status: 404, headers: NO_STORE });
    }
    if (parent.parent_id !== null) {
      return NextResponse.json(
        { error: "replies to replies are not supported" },
        { status: 400, headers: NO_STORE },
      );
    }
  }

  const project = await loadProjectEngine(admin, resolved.access.tenantId, id);
  const mentions = await resolveCommentMentions(admin, resolved.access, id, text);
  // Same gate as groups: the agent computer must have the adapter, or the
  // mention runs the old way (runtime-gate.ts).
  if (usesProjectTurnEngine(project) && (await tenantRuntimeSupportsTurns(admin, resolved.access.tenantId))) {
    const clientId = uuidOrNull(body.id);
    if (body.id != null && !clientId) {
      return NextResponse.json({ error: "id must be a UUID" }, { status: 400, headers: NO_STORE });
    }
    return postWithTurnEngine({
      admin,
      access: resolved.access,
      projectId: id,
      anchorKind,
      anchorRef,
      anchorName,
      topicId: topic?.id ?? null,
      parentId,
      text,
      messageId: clientId ?? crypto.randomUUID(),
      mentions,
    });
  }

  const { data, error } = await admin
    .from("project_comments")
    .insert({
      tenant_id: resolved.access.tenantId,
      project_id: id,
      anchor_kind: anchorKind,
      anchor_ref: anchorRef,
      parent_id: parentId,
      author_id: resolved.access.userId,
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
  const comment = data as ProjectCommentRow;
  if (topic) await touchTopic(admin, topic.id, comment.created_at);

  const { directory, names, mentionedPeople, mentionedAgents } = mentions;

  await notifyProjectComment({
    admin,
    tenantId: resolved.access.tenantId,
    projectId: id,
    commentId: comment.id,
    anchorKind,
    anchorRef,
    topicId: topic?.id ?? null,
    anchorName,
    parentId,
    authorUserId: resolved.access.userId,
    mentionedUserIds: mentionedPeople,
    body: text,
    names,
  });

  // `@agent` runs the agent; its reply is posted back into this thread when the
  // run finishes (src/lib/discussion/agent-runs.ts).
  let queuedAgents: string[] = [];
  if (mentionedAgents.length > 0) {
    const { data: project } = await admin
      .from("task_projects")
      .select("name")
      .eq("id", id)
      .maybeSingle();
    const projectName = (project as { name?: string } | null)?.name ?? "";
    const caller = directory.people.find((person) => person.userId === resolved.access.userId);
    const locale = await resolveUserLocale(admin, resolved.access.userId);
    const shared = {
      admin,
      tenantId: resolved.access.tenantId,
      message: comment,
      threadRootId: parentId ?? comment.id,
      // A channel-level mention is answered in the channel; a mention inside a
      // thread is answered in that thread.
      replyParentId: parentId,
      requestedByUserId: resolved.access.userId,
      requestedByEmail: resolved.access.userEmail,
      requestedByName: caller?.name ?? null,
      locale,
      names,
      // A person typed this mention: the agent's reply may hand off to one
      // more agent, which is told who it can bring in (`mention-chain.ts`).
      mentionDepth: 0,
    };
    const outcomes = artifactKind
      ? await enqueueArtifactAgentRuns(
          mentionedAgents.map(
            (agent): ArtifactRunRequest => ({
              ...shared,
              projectId: id,
              projectName,
              anchorKind: artifactKind,
              anchorRef,
              anchorLabel: anchorName ?? "",
              agent: { id: agent.agentId, slug: agent.slug, name: agent.name },
              peers: mentionPeers(directory, agent.slug),
            }),
          ),
        )
      : await enqueueTopicAgentRuns(
          mentionedAgents.map(
            (agent): TopicRunRequest => ({
              ...shared,
              projectId: id,
              projectName,
              topic: topic as ProjectTopicRow,
              agent: { id: agent.agentId, slug: agent.slug, name: agent.name },
              peers: mentionPeers(directory, agent.slug),
            }),
          ),
        );
    queuedAgents = outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.agentSlug);
  }

  return NextResponse.json(
    { comment, queued_agents: queuedAgents },
    { status: 201, headers: NO_STORE },
  );
}

type CommentMentions = {
  directory: ProjectDirectory;
  names: Map<string, string>;
  mentionedPeople: string[];
  mentionedAgents: MentionableAgent[];
};

/** Who a new comment notifies and which agents it wakes. Both engines share it. */
async function resolveCommentMentions(
  admin: ReturnType<typeof supabaseAdmin>,
  access: ProjectAccess,
  projectId: string,
  text: string,
): Promise<CommentMentions> {
  // Mentions are resolved against the project's directory, so an `@` that
  // names a non-member is inert: it renders as text and wakes nobody.
  const directory = await loadProjectDirectory(admin, access.tenantId, projectId).catch(() => ({
    people: [],
    agents: [],
  }));
  const names = directoryNameMap(directory);
  const memberUserIds = new Set(directory.people.map((person) => person.userId));
  const mentionedPeople = mentionedUserIds(text).filter((userId) => memberUserIds.has(userId));
  // Mentioning an agent RUNS it, so the poster must be allowed to run it —
  // the same gate `POST /api/tasks` applies before assigning a ticket to an
  // agent. Without it, membership in a shared Project would be a side door to
  // running somebody else's private agent. A mention that doesn't clear it
  // stays inert: it renders as a chip and starts nothing. `names` above keeps
  // the UNfiltered directory so existing mentions still render their names.
  const mentionedAgents = await runnableMentionAgents(
    mentionedAgentSlugs(text)
      .map((slug) => directory.agents.find((agent) => agent.slug === slug))
      .filter((agent): agent is (typeof directory.agents)[number] => Boolean(agent))
      .slice(0, MAX_AGENTS_PER_MESSAGE),
    access.tenantId,
    access.userId,
  );
  return { directory, names, mentionedPeople, mentionedAgents };
}

/** Which engine answers this project's mentions (`task_projects.agent_engine`). */
async function loadProjectEngine(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  projectId: string,
): Promise<{ agent_engine: string } | null> {
  const { data } = await admin
    .from("task_projects")
    .select("agent_engine")
    .eq("tenant_id", tenantId)
    .eq("id", projectId)
    .maybeSingle();
  return (data as { agent_engine: string } | null) ?? null;
}

/**
 * A comment in a project on the turn engine (docs/plans/robust-group-chat.md,
 * Phase 5): the comment and the turns its mentions start, in one transaction
 * (`project_post_comment`); the agents answer through their agent computers'
 * `agentos` adapter as live cards. A retry with the same client id is a
 * replay. Notifications fire once, from the first post.
 */
async function postWithTurnEngine(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  access: ProjectAccess;
  projectId: string;
  anchorKind: string;
  anchorRef: string;
  anchorName: string | null;
  topicId: string | null;
  parentId: string | null;
  text: string;
  messageId: string;
  mentions: CommentMentions;
}): Promise<NextResponse> {
  const { admin, access, mentions } = input;
  const locale =
    mentions.mentionedAgents.length > 0 ? await resolveUserLocale(admin, access.userId) : DEFAULT_LOCALE;
  const posted = await postProjectComment(admin, {
    tenantId: access.tenantId,
    projectId: input.projectId,
    anchorKind: input.anchorKind,
    anchorRef: input.anchorRef,
    authorId: access.userId,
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
    .from("project_comments")
    .select("*")
    .eq("tenant_id", access.tenantId)
    .eq("id", posted.posted.message.id)
    .maybeSingle();
  if (!comment) {
    return NextResponse.json({ error: "failed to load the comment" }, { status: 500, headers: NO_STORE });
  }
  const queuedAgents = posted.posted.turns.map((turn) => turn.agent_slug);
  if (posted.posted.replayed) {
    return NextResponse.json({ comment, queued_agents: queuedAgents }, { headers: NO_STORE });
  }

  await notifyProjectComment({
    admin,
    tenantId: access.tenantId,
    projectId: input.projectId,
    commentId: comment.id,
    anchorKind: input.anchorKind,
    anchorRef: input.anchorRef,
    topicId: input.topicId,
    anchorName: input.anchorName,
    parentId: input.parentId,
    authorUserId: access.userId,
    mentionedUserIds: mentions.mentionedPeople,
    body: input.text,
    names: mentions.names,
  });
  if (posted.posted.turns.length > 0) scheduleTurnDispatch(access.tenantId);

  return NextResponse.json({ comment, queued_agents: queuedAgents }, { status: 201, headers: NO_STORE });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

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
    access: resolved.access,
    projectId: id,
    commentId,
  });
  if (!target.ok) return target.response;
  if (!target.flags.can_edit) {
    return NextResponse.json(
      { error: "comment not found or not editable" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { data, error } = await admin
    .from("project_comments")
    .update({ body: text })
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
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

  await notifyProjectCommentEdit({
    admin,
    access: resolved.access,
    projectId: id,
    commentId,
    previous: target.comment,
    nextBody: text,
    anchorLabel:
      typeof body.anchor_label === "string"
        ? body.anchor_label.trim().slice(0, 120) || null
        : null,
  });

  return NextResponse.json(
    { comment: { ...(data as ProjectCommentRow), ...target.flags } },
    { headers: NO_STORE },
  );
}

/**
 * Notify the people an edit newly names.
 *
 * Mentioning someone used to be a send-time-only event, so the ordinary way
 * people loop a colleague in — post, notice you left them out, edit them in —
 * reached nobody, while the edited message sat in the thread looking exactly
 * like one that had been delivered. Only the names the edit ADDED are news:
 * the project and the thread have already heard about the message itself.
 *
 * The notification is attributed to the comment's own author, which is not
 * necessarily the editor (an agent's comment can be edited by someone who may
 * edit that agent) — `newlyMentionedUserIds` drops the editor, and the fan-out
 * drops the author.
 *
 * Best-effort, like the send-time fan-out: an edit that saved must not report
 * failure because a notification didn't.
 */
async function notifyProjectCommentEdit(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  access: ProjectAccess;
  projectId: string;
  commentId: string;
  previous: MutableProjectComment;
  nextBody: string;
  anchorLabel: string | null;
}): Promise<void> {
  const added = newlyMentionedUserIds({
    previousBody: input.previous.body,
    nextBody: input.nextBody,
    authorUserId: input.access.userId,
  });
  if (added.length === 0) return;

  // Same directory gate as the send route: an `@` naming a non-member is
  // inert here too.
  const directory = await loadProjectDirectory(
    input.admin,
    input.access.tenantId,
    input.projectId,
  ).catch(() => ({ people: [], agents: [] }));
  const memberUserIds = new Set(directory.people.map((person) => person.userId));
  const reachable = added.filter((userId) => memberUserIds.has(userId));
  if (reachable.length === 0) return;

  const isTopic = input.previous.anchor_kind === "topic";
  await notifyProjectComment({
    admin: input.admin,
    tenantId: input.access.tenantId,
    projectId: input.projectId,
    commentId: input.commentId,
    anchorKind: input.previous.anchor_kind,
    anchorRef: input.previous.anchor_ref,
    topicId: isTopic ? input.previous.anchor_ref : null,
    anchorName: isTopic ? null : input.anchorLabel,
    parentId: input.previous.parent_id,
    authorUserId: input.previous.author_id,
    agentId: input.previous.agent_id,
    mentionedUserIds: reachable,
    mentionsOnly: true,
    body: input.nextBody,
    names: directoryNameMap(directory),
  });
}

/**
 * Delete a message you control — your own, or one posted by an agent you may
 * edit. Replies cascade with their parent (the FK is `on delete cascade`),
 * which matches how a deleted Slack message takes its thread with it, so the
 * notifications for those replies are marked deleted alongside the parent's.
 *
 * The notifications are marked, never removed: their emails have already been
 * delivered, so the inbox keeps a row saying the message was deleted rather
 * than leaving the recipient with a mail for something it denies happened.
 */
export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const commentId = uuidOrNull(request.nextUrl.searchParams.get("comment_id"));
  if (!commentId) {
    return NextResponse.json({ error: "comment_id is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const target = await loadMutableComment(admin, {
    access: resolved.access,
    projectId: id,
    commentId,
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
    .from("project_comments")
    .select("id")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
    .eq("parent_id", commentId);

  const { data, error } = await admin
    .from("project_comments")
    .delete()
    .eq("tenant_id", resolved.access.tenantId)
    .eq("project_id", id)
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
    tenantId: resolved.access.tenantId,
    commentIds: [commentId, ...((replies ?? []) as { id: string }[]).map((row) => row.id)],
  });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

/**
 * Load a comment in this project together with what the caller may do to it.
 * Missing rows read as 404; the caller turns a false flag into 403.
 */
async function loadMutableComment(
  admin: ReturnType<typeof supabaseAdmin>,
  params: { access: ProjectAccess; projectId: string; commentId: string },
): Promise<
  | { ok: true; flags: CommentMutationFlags; comment: MutableProjectComment }
  | { ok: false; response: NextResponse<{ error: string }> }
> {
  const { data, error } = await admin
    .from("project_comments")
    .select("id, author_id, agent_id, parent_id, anchor_kind, anchor_ref, body, status")
    .eq("tenant_id", params.access.tenantId)
    .eq("project_id", params.projectId)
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
  const comment = data as MutableProjectComment;
  const editableAgents = await editableAgentIds({
    tenantId: params.access.tenantId,
    agentIds: [comment.agent_id],
    userId: params.access.userId,
    callerRole: params.access.tenantRole,
  });
  return {
    ok: true,
    flags: commentMutationFlags(comment, params.access.userId, editableAgents),
    comment,
  };
}

/**
 * The parts of a comment an edit needs: who owns it (for the permission
 * flags), which channel it sits in (for the notification's deep link), and the
 * body being replaced — an edit's fan-out is a diff against it, so the old
 * text has to be read before the update overwrites it.
 */
type MutableProjectComment = {
  author_id: string | null;
  agent_id: string | null;
  parent_id: string | null;
  anchor_kind: string;
  anchor_ref: string;
  body: string;
};

/**
 * Agent runs this topic is still waiting on, so the UI can show "thinking…"
 * next to the thread instead of silence between the mention and the reply.
 *
 * The rows are reconciled against the runtime first: the runtime owns the
 * canonical lifecycle, and a run that finished while nothing was watching would
 * otherwise sit "queued" — and its reply unposted — until the 5-minute sweeper.
 * Reconciling here means the polling UI is itself the trigger that lands the
 * answer.
 */
type PendingRunRow = ActiveRunRow & { agent_id: string | null; metadata: unknown };

type PendingRunFilter = { triggerKind: string; metadataKey: string; field: string; value: string };

async function listActiveRuns(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  runFilter: PendingRunFilter,
): Promise<PendingRunRow[]> {
  const { data } = await admin
    .from("background_agent_runs")
    .select("id, tenant_id, agent_id, session_id, runtime_run_id, status, metadata, created_at, updated_at")
    .eq("tenant_id", tenantId)
    .eq("trigger_kind", runFilter.triggerKind)
    .in("status", ACTIVE_RUN_STATUSES)
    .filter(`metadata->${runFilter.metadataKey}->>${runFilter.field}`, "eq", runFilter.value)
    .order("created_at", { ascending: true })
    .limit(20);
  return (data ?? []) as PendingRunRow[];
}

async function pendingAgentReplies(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  runFilter: PendingRunFilter,
): Promise<PendingAgentReply[]> {
  const rows = await listActiveRuns(admin, tenantId, runFilter);
  if (rows.length === 0) return [];

  let active = await reconcileActiveRunsAgainstRuntime(rows);

  // A run reconciled just now may have handed off to another agent — the next
  // one queued behind it (`mention-queue.ts`), or one an `@` in its reply
  // woke (`agent-reply-mentions.ts`) — and that row is registered AFTER the
  // listing above. Without a second look that hand-off is invisible until the
  // next poll, and the next poll is 20s away: this response says nothing is
  // pending, so the panel relaxes to its idle interval right as the colleague
  // starts. Re-list once. A row this fresh is trusted without a runtime probe:
  // probing a run not yet handed to the agent computer returns null, which the
  // reconciler deliberately treats as "keep it" anyway.
  if (active.length < rows.length) {
    const known = new Set(rows.map((run) => run.id));
    const fresh = await listActiveRuns(admin, tenantId, runFilter);
    active = [...active, ...fresh.filter((run) => !known.has(run.id))];
  }

  return pendingRepliesFor(active, runFilter.metadataKey);
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}
