import { NextResponse, type NextRequest } from "next/server";

import { buildFeedGroupUrl } from "@/components/shell/navigation";
import { parseAgentEditChanges } from "@/lib/agents/edit-notification-changes";
import { currentTenant } from "@/lib/api/current-tenant";
import { parseLarkSignInEndedPayload } from "@/lib/channels/lark-signin-ended";
import { parseLineQuotaAlertPayload } from "@/lib/channels/line-quota-alert";
import {
  commentCursor,
  olderThanCursorFilter,
  parseCommentCursor,
} from "@/lib/discussion/comment-pagination";
import { NO_STORE_HEADERS } from "@/lib/api/tenant-route-guard";
import { projectCommentHref } from "@/lib/inbox/project-comment-target";
import type { DiscussionMessageTable } from "@/lib/inbox/reply-context";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { DriveObjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type InboxNotificationRow = {
  id: string;
  tenant_id: string;
  user_id: string;
  kind: string;
  payload: unknown;
  read_at: string | null;
  created_at: string;
  /** Set when the message/comment this row points at was deleted. */
  subject_deleted_at: string | null;
};

type DriveObjectCreatedPayload = {
  driveObjectId?: unknown;
  parentId?: unknown;
  filename?: unknown;
  mimeType?: unknown;
  agentId?: unknown;
  agentSlug?: unknown;
  agentName?: unknown;
};

type ChatSessionSharedPayload = {
  sessionId?: unknown;
  title?: unknown;
  agentId?: unknown;
  agentSlug?: unknown;
  ownerUserId?: unknown;
  sharedBy?: unknown;
  sharedByEmail?: unknown;
  sharedByName?: unknown;
};

type DriveFolderSharedPayload = {
  objectId?: unknown;
  folderName?: unknown;
  ownerUserId?: unknown;
  sharedBy?: unknown;
  sharedByEmail?: unknown;
  sharedByName?: unknown;
};

type TaskMentionPayload = {
  ticketId?: unknown;
  ticketTitle?: unknown;
  mentionedBy?: unknown;
  mentionedByEmail?: unknown;
  mentionedByName?: unknown;
};

type TaskCompletedPayload = {
  ticketId?: unknown;
  ticketTitle?: unknown;
  completedBy?: unknown;
};

type TaskCommentCreatedPayload = {
  ticketId?: unknown;
  ticketTitle?: unknown;
  commentId?: unknown;
  parentId?: unknown;
  mentioned?: unknown;
  preview?: unknown;
  authorUserId?: unknown;
  authorUserEmail?: unknown;
  authorUserName?: unknown;
  agentId?: unknown;
  agentSlug?: unknown;
  agentName?: unknown;
  answered?: unknown;
  /** Set on the note a finished run leaves: how it ended, and its chat. */
  runStatus?: unknown;
  runSessionId?: unknown;
  replyTo?: unknown;
};

type ProjectCommentCreatedPayload = {
  projectId?: unknown;
  projectName?: unknown;
  topicId?: unknown;
  mentioned?: unknown;
  commentId?: unknown;
  anchorKind?: unknown;
  anchorRef?: unknown;
  anchorName?: unknown;
  parentId?: unknown;
  preview?: unknown;
  authorUserId?: unknown;
  authorUserEmail?: unknown;
  authorUserName?: unknown;
  agentId?: unknown;
  agentSlug?: unknown;
  agentName?: unknown;
  answered?: unknown;
  replyTo?: unknown;
};

type FeedMessageCreatedPayload = {
  channelId?: unknown;
  channelSlug?: unknown;
  channelName?: unknown;
  mentioned?: unknown;
  messageId?: unknown;
  parentId?: unknown;
  preview?: unknown;
  authorUserId?: unknown;
  authorUserEmail?: unknown;
  authorUserName?: unknown;
  agentId?: unknown;
  agentSlug?: unknown;
  agentName?: unknown;
  answered?: unknown;
  replyTo?: unknown;
};

// agent_shared_workspace / agent_introduced / agent_member_granted share this
// shape; agent_cloned uses clonedBy, agent_config_edited editedBy,
// agent_owner_changed changedBy and agent_deleted deletedBy — all of them one
// actor, under five names.
type AgentSharePayload = {
  agentId?: unknown;
  agentSlug?: unknown;
  agentName?: unknown;
  sharedBy?: unknown;
  clonedBy?: unknown;
  editedBy?: unknown;
  changedBy?: unknown;
  deletedBy?: unknown;
  /** agent_config_edited: what the edit changed (edit-notification-changes.ts). */
  changes?: unknown;
};

type AgentNotificationAgentRow = {
  id: string;
  slug: string;
  name: string;
  run_visibility: string | null;
  cloneable: boolean | null;
};

// Every notification kind whose subject is an agent row: the four sharing
// events, plus the three that report what someone else did to an agent you own.
// They share a payload shape and a read path (hydrate the agent, resolve one
// actor, link to the agent), so they are one branch below.
const AGENT_SHARE_KINDS = [
  "agent_shared_workspace",
  "agent_introduced",
  "agent_member_granted",
  "agent_cloned",
  "agent_config_edited",
  "agent_owner_changed",
  "agent_deleted",
] as const;
type AgentShareKind = (typeof AGENT_SHARE_KINDS)[number];

function isAgentShareKind(kind: string): kind is AgentShareKind {
  return (AGENT_SHARE_KINDS as readonly string[]).includes(kind);
}

type AgentQuestionPayload = {
  questionId?: unknown;
  sessionId?: unknown;
  agentId?: unknown;
  agentSlug?: unknown;
  agentName?: unknown;
  preview?: unknown;
};

type AgentQuestionRow = {
  id: string;
  session_id: string;
  agent_slug: string;
  status: string;
  answer: unknown;
};

type SharedSessionRow = {
  id: string;
  title: string | null;
  agent_id: string;
  agents:
    | { id: string; slug: string; name: string }
    | { id: string; slug: string; name: string }[]
    | null;
};

type TaskNotificationTicketRow = {
  id: string;
  title: string;
  project_id: string | null;
};

type TaskNotificationAgentRow = {
  id: string;
  slug: string;
  name: string;
};

/** The message a discussion notification answers, as the inbox row quotes it. */
type SerializedReplyContext = {
  /** Its author's display name; null when they can't be named. */
  authorName: string | null;
  /** The recipient wrote it, so the row says "You". */
  isYou: boolean;
  preview: string;
};

type SerializedInboxNotification =
  | {
      id: string;
      kind: "drive_object_created";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        driveObjectId: string;
        parentId: string | null;
        filename: string;
        mimeType: string | null;
        agentId: string | null;
        agentSlug: string | null;
        agentName: string | null;
      };
    }
  | {
      id: string;
      kind: "drive_folder_shared";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        objectId: string;
        folderName: string;
        ownerUserId: string | null;
        sharedBy: string | null;
        sharedByEmail: string | null;
        sharedByName: string | null;
      };
    }
  | {
      id: string;
      kind: "chat_session_shared";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        sessionId: string;
        title: string | null;
        agentId: string | null;
        agentSlug: string;
        agentName: string | null;
        ownerUserId: string | null;
        sharedBy: string | null;
        sharedByEmail: string | null;
        sharedByName: string | null;
      };
    }
  | {
      id: string;
      kind: "task_mentioned";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        ticketId: string;
        ticketTitle: string;
        projectId: string | null;
        mentionedBy: string | null;
        mentionedByEmail: string | null;
        mentionedByName: string | null;
      };
    }
  | {
      id: string;
      kind: "task_comment_created";
      createdAt: string;
      readAt: string | null;
      href: string;
      /** The comment was deleted after this notification was sent. */
      subjectDeleted: boolean;
      payload: {
        ticketId: string;
        ticketTitle: string;
        projectId: string | null;
        commentId: string | null;
        parentId: string | null;
        mentioned: boolean;
        preview: string | null;
        authorUserId: string | null;
        authorUserEmail: string | null;
        authorUserName: string | null;
        agentId: string | null;
        agentSlug: string | null;
        agentName: string | null;
        /** True when the message is an agent's reply to this recipient's own request. */
        answered: boolean;
        /** Set when the message is the line a finished run left on the task. */
        runStatus: "succeeded" | "failed" | "cancelled" | null;
        /** That run's chat thread, only when it is the reader's own and still exists. */
        runSessionId: string | null;
        /** The message it answers, or its thread's first message; null when gone. */
        replyTo: SerializedReplyContext | null;
      };
    }
  | {
      id: string;
      kind: "project_comment_created";
      createdAt: string;
      readAt: string | null;
      href: string;
      /** The comment was deleted after this notification was sent. */
      subjectDeleted: boolean;
      payload: {
        projectId: string;
        projectName: string;
        /** The project channel's anchor row (null on pre-topics rows); storage only. */
        topicId: string | null;
        /** Artifact-channel anchor (table/table_row/page/app); null on topics. */
        anchorKind: string | null;
        /** Which artifact: with `anchorKind`, what the Inbox opens the discussion by. */
        anchorRef: string | null;
        anchorName: string | null;
        /** True when this recipient was `@`-mentioned, not merely subscribed. */
        mentioned: boolean;
        commentId: string | null;
        /** null on top-level comments; the parent comment id on replies. */
        parentId: string | null;
        preview: string | null;
        authorUserId: string | null;
        authorUserEmail: string | null;
        authorUserName: string | null;
        agentId: string | null;
        agentSlug: string | null;
        agentName: string | null;
        /** True when the message is an agent's reply to this recipient's own request. */
        answered: boolean;
        /** The message it answers, or its thread's first message; null when gone. */
        replyTo: SerializedReplyContext | null;
      };
    }
  | {
      id: string;
      kind: "feed_message_created";
      createdAt: string;
      readAt: string | null;
      href: string;
      /** The message was deleted after this notification was sent. */
      subjectDeleted: boolean;
      payload: {
        channelId: string;
        channelSlug: string | null;
        channelName: string;
        /** True when this recipient was `@`-mentioned (or `@everyone`-broadcast). */
        mentioned: boolean;
        messageId: string | null;
        /** null on top-level messages; the parent message id on replies. */
        parentId: string | null;
        preview: string | null;
        authorUserId: string | null;
        authorUserEmail: string | null;
        authorUserName: string | null;
        agentId: string | null;
        agentSlug: string | null;
        agentName: string | null;
        /** True when the message is an agent's reply to this recipient's own request. */
        answered: boolean;
        /** The message it answers, or its thread's first message; null when gone. */
        replyTo: SerializedReplyContext | null;
      };
    }
  | {
      id: string;
      kind: AgentShareKind;
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        agentId: string;
        agentSlug: string;
        agentName: string;
        /** The actor: sharer for the share kinds, cloner for agent_cloned. */
        actorUserId: string | null;
        actorEmail: string | null;
        actorName: string | null;
      };
    }
  | {
      id: string;
      kind: "specialist_updated";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        agentSlug: string;
        agentName: string;
        templateId: string;
        fromVersion: string | null;
        toVersion: string;
        summary: string | null;
      };
    }
  | {
      id: string;
      kind: "agent_question";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        questionId: string;
        sessionId: string;
        agentSlug: string;
        agentName: string;
        preview: string;
        /** Live agent_questions.status — 'pending' | 'answered' | 'superseded' | 'dismissed'. */
        status: string;
        /** Selected labels + free text, pre-joined for the inbox row. */
        answerSummary: string | null;
      };
    }
  | {
      id: string;
      kind: "agent_run_interrupted";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        runId: string;
        sessionId: string | null;
        agentId: string | null;
        agentName: string | null;
        agentSlug: string | null;
        threadTitle: string | null;
      };
    }
  | {
      id: string;
      kind: "model_fallback_engaged";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        agentSlug: string;
        agentName: string;
        primaryModel: string | null;
        fallbackModel: string;
      };
    }
  | {
      id: string;
      kind: "line_quota_alert";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        agentSlug: string;
        agentName: string;
        level: "low" | "out";
        limit: number | null;
        used: number | null;
      };
    }
  | {
      id: string;
      kind: "lark_signin_ended";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        agentSlug: string;
        agentName: string;
        userName: string;
        reason: "expired" | "removed";
      };
    }
  | {
      id: string;
      kind: "task_completed";
      createdAt: string;
      readAt: string | null;
      href: string;
      payload: {
        ticketId: string;
        ticketTitle: string;
        projectId: string | null;
        completedBy: string | null;
        completedByEmail: string | null;
        completedByName: string | null;
      };
    };

const NOTIFICATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/inbox/notifications
 *
 * User-scoped notification source for generic inbox events. v1 supports
 * agent-created Drive objects and filters out notifications whose target
 * file has since been deleted/trashed.
 */
/**
 * How many undismissed notifications this user has not read.
 *
 * One head-only count, for the shell's sidebar badge — the only place a number
 * is shown. The inbox's own tabs deliberately carry no count: a paged list can
 * only ever total what it has loaded, and a number that grows as you page is
 * worse than none.
 */
async function unreadNotificationCount(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  userId: string,
): Promise<number> {
  const { count } = await admin
    .from("inbox_notifications")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .is("dismissed_at", null)
    .is("read_at", null);
  return count ?? 0;
}

/** Rows per page. The inbox reads one page at a time and asks for more. */
const PAGE_SIZE = 50;
/** Hard ceiling on `?limit=`, so a client can't ask for the whole table. */
const MAX_PAGE_SIZE = 100;

function parsePageLimit(value: string | null): number {
  if (!value) return PAGE_SIZE;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return PAGE_SIZE;
  return Math.min(parsed, MAX_PAGE_SIZE);
}

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE_HEADERS },
    );
  }

  const limit = parsePageLimit(request.nextUrl.searchParams.get("limit"));
  const beforeParam = request.nextUrl.searchParams.get("before");
  const before = parseCommentCursor(beforeParam);
  if (beforeParam && !before) {
    return NextResponse.json(
      { error: "invalid before cursor" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // `?id=` asks for one notification — what an email's button opens (the
  // inbox's `?open=`). It comes back hydrated exactly as the list would show
  // it, href included, so the email lands where the inbox row would; and it
  // is found even once dismissed, since the email still points at it.
  const id = request.nextUrl.searchParams.get("id");
  if (id !== null && !NOTIFICATION_ID_RE.test(id)) {
    return NextResponse.json(
      { error: "invalid notification id" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // `?unread=1` keeps only the unread ones: what the Mac app asks every half
  // minute to announce new ones as macOS notifications (useMacNotifications).
  const unreadOnly = request.nextUrl.searchParams.get("unread") === "1";

  const admin = supabaseAdmin();
  // One extra row decides `has_more` without a second count query.
  let query = admin
    .from("inbox_notifications")
    .select("id, tenant_id, user_id, kind, payload, read_at, created_at, subject_deleted_at")
    .eq("tenant_id", tenant.tenantId)
    .eq("user_id", tenant.userId);
  query = id ? query.eq("id", id) : query.is("dismissed_at", null);
  if (unreadOnly && !id) query = query.is("read_at", null);
  query = query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (before) query = query.or(olderThanCursorFilter(before));
  const { data, error } = await query;

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // The exact unread total for the shell's badge, not "unread among the rows
  // this page happened to carry" — that count starts lying the moment someone
  // falls behind. First page only: a "load more" doesn't change it.
  const unreadCount = before
    ? null
    : await unreadNotificationCount(admin, tenant.tenantId, tenant.userId);

  const fetched = (data ?? []) as InboxNotificationRow[];
  const hasMore = fetched.length > limit;
  // Cursor off the last RAW row, not the last hydrated one: hydration drops
  // rows whose target is gone, and paging from a hydrated row would step over
  // everything dropped after it.
  const page = hasMore ? fetched.slice(0, limit) : fetched;
  const nextBefore = hasMore && page.length > 0 ? commentCursor(page[page.length - 1]) : null;

  const rows = page;
  const driveObjectIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "drive_object_created")
        .map((row) => notificationDriveObjectId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const sharedSessionIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "chat_session_shared")
        .map((row) => notificationSharedSessionId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const sharedFolderIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "drive_folder_shared")
        .map((row) => notificationSharedFolderId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const taskTicketIds = Array.from(
    new Set(
      rows
        .filter(
          (row) =>
            row.kind === "task_mentioned" ||
            row.kind === "task_completed" ||
            row.kind === "task_comment_created",
        )
        .map((row) => notificationTaskTicketId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const commentProjectIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "project_comment_created")
        .map((row) => notificationCommentProjectId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const feedChannelIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "feed_message_created")
        .map((row) => notificationFeedChannelId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const shareAgentIds = Array.from(
    new Set(
      rows
        .filter((row) => isAgentShareKind(row.kind))
        .map((row) => normalizeAgentSharePayload(row.payload).agentId)
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const agentQuestionIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "agent_question")
        .map((row) => notificationAgentQuestionId(row.payload))
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  const driveObjects = new Map<string, DriveObjectRow>();
  const sharedSessions = new Map<string, SharedSessionRow>();
  const sharedFolders = new Map<string, DriveObjectRow>();
  const taskTickets = new Map<string, TaskNotificationTicketRow>();
  const taskAgents = new Map<string, TaskNotificationAgentRow>();
  const commentProjects = new Map<string, { id: string; name: string }>();
  const feedChannels = new Map<string, { id: string; slug: string; name: string }>();
  const shareAgents = new Map<string, AgentNotificationAgentRow>();
  const grantedShareAgentIds = new Set<string>();
  const sharedByBySession = new Map<string, string | null>();
  const sharedByByFolder = new Map<string, string | null>();
  const sharedByUserIds = new Set<string>();
  const taskAgentIds = new Set<string>();
  const replyToIds: Record<DiscussionMessageTable, Set<string>> = {
    feed_messages: new Set(),
    project_comments: new Set(),
    task_comments: new Set(),
  };
  const collectReplyTo = (
    replyTo: ReturnType<typeof normalizeReplyContext>,
    table: DiscussionMessageTable,
  ) => {
    if (!replyTo) return;
    replyToIds[table].add(replyTo.messageId);
    if (replyTo.authorUserId) sharedByUserIds.add(replyTo.authorUserId);
    if (replyTo.agentId) taskAgentIds.add(replyTo.agentId);
  };

  for (const row of rows) {
    if (row.kind === "task_mentioned") {
      const payload = normalizeTaskMentionPayload(row.payload);
      if (payload.mentionedBy) sharedByUserIds.add(payload.mentionedBy);
    } else if (row.kind === "task_completed") {
      const payload = normalizeTaskCompletedPayload(row.payload);
      if (payload.completedBy) sharedByUserIds.add(payload.completedBy);
    } else if (row.kind === "task_comment_created") {
      const payload = normalizeTaskCommentPayload(row.payload);
      if (payload.authorUserId) sharedByUserIds.add(payload.authorUserId);
      if (payload.agentId) taskAgentIds.add(payload.agentId);
      collectReplyTo(payload.replyTo, "task_comments");
    } else if (row.kind === "project_comment_created") {
      const payload = normalizeProjectCommentPayload(row.payload);
      if (payload.authorUserId) sharedByUserIds.add(payload.authorUserId);
      if (payload.agentId) taskAgentIds.add(payload.agentId);
      collectReplyTo(payload.replyTo, "project_comments");
    } else if (row.kind === "feed_message_created") {
      const payload = normalizeFeedMessagePayload(row.payload);
      if (payload.authorUserId) sharedByUserIds.add(payload.authorUserId);
      if (payload.agentId) taskAgentIds.add(payload.agentId);
      collectReplyTo(payload.replyTo, "feed_messages");
    } else if (isAgentShareKind(row.kind)) {
      const payload = normalizeAgentSharePayload(row.payload);
      if (payload.actorUserId) sharedByUserIds.add(payload.actorUserId);
    }
  }

  if (driveObjectIds.length > 0) {
    const { data: objects, error: objectsError } = await admin
      .from("drive_objects")
      .select(
        "id, tenant_id, parent_id, kind, owner_agent_id, owner_user_id, filename, mime_type, size_bytes, r2_bucket, r2_key, etag, origin, visibility, status, trashed_at, created_at, updated_at",
      )
      .eq("tenant_id", tenant.tenantId)
      .eq("owner_user_id", tenant.userId)
      .in("id", driveObjectIds);

    if (objectsError) {
      return NextResponse.json(
        { error: objectsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    for (const object of (objects ?? []) as DriveObjectRow[]) {
      if (object.status === "ready" && object.trashed_at === null) {
        driveObjects.set(object.id, object);
      }
    }
  }

  if (sharedSessionIds.length > 0) {
    // Only surface a share notification while the recipient still has a
    // live grant. If the owner later revokes access, stale notifications
    // disappear from the list instead of deep-linking to a 404.
    const { data: grants, error: grantsError } = await admin
      .from("chat_session_shares")
      .select("session_id, shared_by")
      .eq("user_id", tenant.userId)
      .in("session_id", sharedSessionIds);
    if (grantsError) {
      return NextResponse.json(
        { error: grantsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    const grantedSessionIds = Array.from(
      new Set((grants ?? []).map((row) => (row as { session_id: string }).session_id)),
    );
    for (const row of grants ?? []) {
      const sessionId = (row as { session_id?: string | null }).session_id;
      const sharedBy = (row as { shared_by?: string | null }).shared_by ?? null;
      if (typeof sessionId === "string") sharedByBySession.set(sessionId, sharedBy);
      if (sharedBy) sharedByUserIds.add(sharedBy);
    }
    if (grantedSessionIds.length > 0) {
      const { data: sessions, error: sessionsError } = await admin
        .from("chat_sessions")
        .select("id, title, agent_id, agents ( id, slug, name )")
        .eq("tenant_id", tenant.tenantId)
        .in("id", grantedSessionIds);
      if (sessionsError) {
        return NextResponse.json(
          { error: sessionsError.message },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }
      for (const session of (sessions ?? []) as SharedSessionRow[]) {
        sharedSessions.set(session.id, session);
      }
    }
  }

  if (sharedFolderIds.length > 0) {
    const { data: grants, error: grantsError } = await admin
      .from("drive_folder_shares")
      .select("object_id, shared_by")
      .eq("user_id", tenant.userId)
      .in("object_id", sharedFolderIds);
    if (grantsError) {
      return NextResponse.json(
        { error: grantsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    const grantedFolderIds = Array.from(
      new Set((grants ?? []).map((row) => (row as { object_id: string }).object_id)),
    );
    for (const row of grants ?? []) {
      const objectId = (row as { object_id?: string | null }).object_id;
      const sharedBy = (row as { shared_by?: string | null }).shared_by ?? null;
      if (typeof objectId === "string") sharedByByFolder.set(objectId, sharedBy);
      if (sharedBy) sharedByUserIds.add(sharedBy);
    }
    if (grantedFolderIds.length > 0) {
      const { data: folders, error: foldersError } = await admin
        .from("drive_objects")
        .select(
          "id, tenant_id, parent_id, kind, owner_agent_id, owner_user_id, filename, mime_type, size_bytes, r2_bucket, r2_key, etag, origin, visibility, status, trashed_at, created_at, updated_at",
        )
        .eq("tenant_id", tenant.tenantId)
        .eq("kind", "folder")
        .is("trashed_at", null)
        .in("id", grantedFolderIds);
      if (foldersError) {
        return NextResponse.json(
          { error: foldersError.message },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }
      for (const folder of (folders ?? []) as DriveObjectRow[]) {
        sharedFolders.set(folder.id, folder);
      }
    }
  }

  if (taskTicketIds.length > 0) {
    const { data: tickets, error: ticketsError } = await admin
      .from("task_tickets")
      .select("id, title, project_id")
      .eq("tenant_id", tenant.tenantId)
      .in("id", taskTicketIds);
    if (ticketsError) {
      return NextResponse.json(
        { error: ticketsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const ticket of (tickets ?? []) as TaskNotificationTicketRow[]) {
      taskTickets.set(ticket.id, ticket);
    }
  }

  // A finished run's notification opens the run's own chat thread, for the
  // person that thread belongs to (docs/inbox.md). Everyone else on the task
  // has no access to it, and a thread that was deleted has nothing to open:
  // both keep opening the task. A failed lookup reads the same way.
  const ownRunSessionIds = new Set<string>();
  const runSessionIds = Array.from(
    new Set(
      rows
        .filter((row) => row.kind === "task_comment_created")
        .map((row) => normalizeTaskCommentPayload(row.payload).runSessionId)
        .filter((id): id is string => typeof id === "string"),
    ),
  );
  if (runSessionIds.length > 0) {
    const { data: sessions } = await admin
      .from("chat_sessions")
      .select("id")
      .eq("tenant_id", tenant.tenantId)
      .eq("user_id", tenant.userId)
      .in("id", runSessionIds);
    for (const session of (sessions ?? []) as { id: string }[]) ownRunSessionIds.add(session.id);
  }

  if (commentProjectIds.length > 0) {
    const { data: projects, error: projectsError } = await admin
      .from("task_projects")
      .select("id, name")
      .eq("tenant_id", tenant.tenantId)
      .in("id", commentProjectIds);
    if (projectsError) {
      return NextResponse.json(
        { error: projectsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const project of (projects ?? []) as { id: string; name: string }[]) {
      commentProjects.set(project.id, project);
    }
  }

  if (feedChannelIds.length > 0) {
    const { data: channels, error: channelsError } = await admin
      .from("feed_channels")
      .select("id, slug, name")
      .eq("tenant_id", tenant.tenantId)
      .in("id", feedChannelIds);
    if (channelsError) {
      return NextResponse.json(
        { error: channelsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const channel of (channels ?? []) as { id: string; slug: string; name: string }[]) {
      feedChannels.set(channel.id, channel);
    }
  }

  if (taskAgentIds.size > 0) {
    const { data: agents, error: agentsError } = await admin
      .from("agents")
      .select("id, slug, name")
      .eq("tenant_id", tenant.tenantId)
      .in("id", Array.from(taskAgentIds));
    if (agentsError) {
      return NextResponse.json(
        { error: agentsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const agent of (agents ?? []) as TaskNotificationAgentRow[]) {
      taskAgents.set(agent.id, agent);
    }
  }

  if (shareAgentIds.length > 0) {
    // Current agent state, so stale share notifications drop out at read time
    // (agent deleted, sharing revoked) instead of deep-linking into a 403.
    const { data: agents, error: agentsError } = await admin
      .from("agents")
      .select("id, slug, name, run_visibility, cloneable")
      .eq("tenant_id", tenant.tenantId)
      .in("id", shareAgentIds);
    if (agentsError) {
      return NextResponse.json(
        { error: agentsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const agent of (agents ?? []) as AgentNotificationAgentRow[]) {
      shareAgents.set(agent.id, agent);
    }
    // For agent_member_granted: the notification lives only as long as the
    // recipient's grant row does.
    const { data: grants, error: grantsError } = await admin
      .from("agent_members")
      .select("agent_id")
      .eq("user_id", tenant.userId)
      .in("agent_id", shareAgentIds);
    if (grantsError) {
      return NextResponse.json(
        { error: grantsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const grant of grants ?? []) {
      grantedShareAgentIds.add((grant as { agent_id: string }).agent_id);
    }
  }

  const agentQuestions = new Map<string, AgentQuestionRow>();
  if (agentQuestionIds.length > 0) {
    // Live question state: the row is the source of truth for whether the ask
    // is still awaiting a reply — the notification renders "replied" (with the
    // recorded answer) the moment the card or the supersede sweep resolves it.
    const { data: questions, error: questionsError } = await admin
      .from("agent_questions")
      .select("id, session_id, agent_slug, status, answer")
      .eq("tenant_id", tenant.tenantId)
      .in("id", agentQuestionIds);
    if (questionsError) {
      return NextResponse.json(
        { error: questionsError.message },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }
    for (const question of (questions ?? []) as AgentQuestionRow[]) {
      agentQuestions.set(question.id, question);
    }
  }

  const [sharedByUsers, liveReplyToIds] = await Promise.all([
    hydrateAuthUsers(admin, Array.from(sharedByUserIds)),
    liveDiscussionMessageIds(admin, tenant.tenantId, replyToIds),
  ]);
  // A quoted message its author has since deleted must not live on in the
  // notifications that quote it — the same rule as a deleted message's own
  // preview.
  const serializeReplyTo = (
    replyTo: ReturnType<typeof normalizeReplyContext>,
  ): SerializedReplyContext | null => {
    if (!replyTo || !liveReplyToIds.has(replyTo.messageId)) return null;
    const user = replyTo.authorUserId ? sharedByUsers.get(replyTo.authorUserId) ?? null : null;
    const agent = replyTo.agentId ? taskAgents.get(replyTo.agentId) ?? null : null;
    return {
      authorName: agent?.name || user?.name || user?.email || null,
      isYou: replyTo.authorUserId === tenant.userId,
      preview: replyTo.preview,
    };
  };

  const notifications = rows.flatMap<SerializedInboxNotification>((row) => {
    if (row.kind === "drive_object_created") {
      const payload = normalizeDrivePayload(row.payload);
      const object = payload.driveObjectId
        ? driveObjects.get(payload.driveObjectId)
        : null;
      if (!object) return [];

      return [
        {
          id: row.id,
          kind: "drive_object_created" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: driveNotificationHref(tenant.tenantSlug, object.parent_id, object.id),
          payload: {
            driveObjectId: object.id,
            parentId: object.parent_id,
            filename: object.filename,
            mimeType: object.mime_type,
            agentId: payload.agentId ?? object.owner_agent_id,
            agentSlug: payload.agentSlug,
            agentName: payload.agentName,
          },
        },
      ];
    }

    if (row.kind === "drive_folder_shared") {
      const payload = normalizeSharedFolderPayload(row.payload);
      const folder = payload.objectId ? sharedFolders.get(payload.objectId) : null;
      if (!folder) return [];
      const sharedBy = sharedByByFolder.get(folder.id) ?? payload.sharedBy;
      const sharedByUser = sharedBy ? sharedByUsers.get(sharedBy) ?? null : null;

      return [
        {
          id: row.id,
          kind: "drive_folder_shared" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: sharedFolderHref(tenant.tenantSlug, folder.id),
          payload: {
            objectId: folder.id,
            folderName: folder.filename ?? payload.folderName ?? "Folder",
            ownerUserId: payload.ownerUserId ?? folder.owner_user_id,
            sharedBy,
            sharedByEmail: sharedByUser?.email ?? payload.sharedByEmail,
            sharedByName: sharedByUser?.name ?? payload.sharedByName,
          },
        },
      ];
    }

    if (row.kind === "chat_session_shared") {
      const payload = normalizeSharedSessionPayload(row.payload);
      const session = payload.sessionId
        ? sharedSessions.get(payload.sessionId)
        : null;
      if (!session) return [];
      const agentRel = session.agents;
      const agent = Array.isArray(agentRel) ? agentRel[0] : agentRel;
      const agentSlug = agent?.slug ?? payload.agentSlug;
      if (!agentSlug) return [];
      const sharedBy = sharedByBySession.get(session.id) ?? payload.sharedBy;
      const sharedByUser = sharedBy ? sharedByUsers.get(sharedBy) ?? null : null;

      return [
        {
          id: row.id,
          kind: "chat_session_shared" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: sharedThreadHref(tenant.tenantSlug, agentSlug, session.id),
          payload: {
            sessionId: session.id,
            title: session.title ?? payload.title,
            agentId: agent?.id ?? payload.agentId ?? session.agent_id,
            agentSlug,
            agentName: agent?.name ?? null,
            ownerUserId: payload.ownerUserId,
            sharedBy,
            sharedByEmail: sharedByUser?.email ?? payload.sharedByEmail,
            sharedByName: sharedByUser?.name ?? payload.sharedByName,
          },
        },
      ];
    }

    if (row.kind === "task_mentioned") {
      const payload = normalizeTaskMentionPayload(row.payload);
      const ticket = payload.ticketId ? taskTickets.get(payload.ticketId) : null;
      if (!ticket) return [];
      const mentionedByUser = payload.mentionedBy
        ? sharedByUsers.get(payload.mentionedBy) ?? null
        : null;

      return [
        {
          id: row.id,
          kind: "task_mentioned" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: taskNotificationHref(tenant.tenantSlug, ticket.id),
          payload: {
            ticketId: ticket.id,
            ticketTitle: ticket.title ?? payload.ticketTitle ?? "",
            projectId: ticket.project_id,
            mentionedBy: payload.mentionedBy,
            mentionedByEmail: mentionedByUser?.email ?? payload.mentionedByEmail,
            mentionedByName: mentionedByUser?.name ?? payload.mentionedByName,
          },
        },
      ];
    }

    if (row.kind === "task_completed") {
      const payload = normalizeTaskCompletedPayload(row.payload);
      const ticket = payload.ticketId ? taskTickets.get(payload.ticketId) : null;
      if (!ticket) return [];
      const completedByUser = payload.completedBy
        ? sharedByUsers.get(payload.completedBy) ?? null
        : null;

      return [
        {
          id: row.id,
          kind: "task_completed" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: taskNotificationHref(tenant.tenantSlug, ticket.id),
          payload: {
            ticketId: ticket.id,
            ticketTitle: ticket.title ?? payload.ticketTitle ?? "",
            projectId: ticket.project_id,
            completedBy: payload.completedBy,
            completedByEmail: completedByUser?.email ?? null,
            completedByName: completedByUser?.name ?? null,
          },
        },
      ];
    }

    if (row.kind === "task_comment_created") {
      const payload = normalizeTaskCommentPayload(row.payload);
      const ticket = payload.ticketId ? taskTickets.get(payload.ticketId) : null;
      if (!ticket) return [];
      const authorUser = payload.authorUserId
        ? sharedByUsers.get(payload.authorUserId) ?? null
        : null;
      const agent = payload.agentId ? taskAgents.get(payload.agentId) ?? null : null;
      const subjectDeleted = row.subject_deleted_at !== null;

      return [
        {
          id: row.id,
          kind: "task_comment_created" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          subjectDeleted,
          href: taskNotificationHref(tenant.tenantSlug, ticket.id),
          payload: {
            ticketId: ticket.id,
            ticketTitle: ticket.title ?? payload.ticketTitle ?? "",
            projectId: ticket.project_id,
            commentId: payload.commentId,
            parentId: payload.parentId,
            mentioned: payload.mentioned,
            // The preview goes with the comment: a deletion the recipient can
            // still read is not a deletion.
            preview: subjectDeleted ? null : payload.preview,
            authorUserId: payload.authorUserId,
            authorUserEmail: authorUser?.email ?? payload.authorUserEmail,
            authorUserName: authorUser?.name ?? payload.authorUserName,
            agentId: agent?.id ?? payload.agentId,
            agentSlug: agent?.slug ?? payload.agentSlug,
            agentName: agent?.name ?? payload.agentName,
            answered: payload.answered,
            runStatus: payload.runStatus,
            runSessionId:
              payload.runSessionId && ownRunSessionIds.has(payload.runSessionId)
                ? payload.runSessionId
                : null,
            replyTo: subjectDeleted ? null : serializeReplyTo(payload.replyTo),
          },
        },
      ];
    }

    if (row.kind === "project_comment_created") {
      const payload = normalizeProjectCommentPayload(row.payload);
      const project = payload.projectId ? commentProjects.get(payload.projectId) : null;
      if (!project) return []; // project deleted → stale
      const authorUser = payload.authorUserId
        ? sharedByUsers.get(payload.authorUserId) ?? null
        : null;
      const agent = payload.agentId ? taskAgents.get(payload.agentId) ?? null : null;
      const subjectDeleted = row.subject_deleted_at !== null;

      return [
        {
          id: row.id,
          kind: "project_comment_created" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          subjectDeleted,
          href: projectCommentHref(tenant.tenantSlug, project.id, payload),
          payload: {
            projectId: project.id,
            projectName: project.name || payload.projectName || "Project",
            topicId: payload.topicId,
            anchorKind: payload.anchorKind,
            anchorRef: payload.anchorRef,
            anchorName: payload.anchorName,
            mentioned: payload.mentioned,
            commentId: payload.commentId,
            parentId: payload.parentId,
            preview: subjectDeleted ? null : payload.preview,
            authorUserId: payload.authorUserId,
            authorUserEmail: authorUser?.email ?? payload.authorUserEmail,
            authorUserName: authorUser?.name ?? payload.authorUserName,
            agentId: agent?.id ?? payload.agentId,
            agentSlug: agent?.slug ?? payload.agentSlug,
            agentName: agent?.name ?? payload.agentName,
            answered: payload.answered,
            replyTo: subjectDeleted ? null : serializeReplyTo(payload.replyTo),
          },
        },
      ];
    }

    if (row.kind === "feed_message_created") {
      const payload = normalizeFeedMessagePayload(row.payload);
      const channel = payload.channelId ? feedChannels.get(payload.channelId) : null;
      const subjectDeleted = row.subject_deleted_at !== null;
      // A group can now be deleted outright by its creator, which takes every
      // message in it — so the group being gone is a product outcome, not only
      // the stale row it used to be. Dropping those rows would recreate the
      // complaint this stamp exists to fix (#648): the email went out, and the
      // inbox denies it ever happened. A stamped row therefore renders from the
      // slug/name denormalized into the payload when it was sent. An unstamped
      // orphan is still genuinely stale.
      const channelId = channel?.id ?? (subjectDeleted ? payload.channelId : null);
      if (!channelId) return [];
      const authorUser = payload.authorUserId
        ? sharedByUsers.get(payload.authorUserId) ?? null
        : null;
      const agent = payload.agentId ? taskAgents.get(payload.agentId) ?? null : null;

      return [
        {
          id: row.id,
          kind: "feed_message_created" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          subjectDeleted,
          href: feedMessageHref(tenant.tenantSlug, channelId, {
            // Deep-linking to a message that is gone lands the reader in the
            // group scrolling for something that will never appear; without
            // the anchor they simply arrive at the group. When the group itself
            // is gone the id no longer resolves and the feed opens on the
            // default group, which is as close as the reader can get.
            messageId: subjectDeleted ? null : payload.messageId,
          }),
          payload: {
            channelId,
            channelSlug: channel?.slug || payload.channelSlug,
            channelName: channel?.name || payload.channelName || "Feed",
            mentioned: payload.mentioned,
            messageId: payload.messageId,
            parentId: payload.parentId,
            preview: subjectDeleted ? null : payload.preview,
            authorUserId: payload.authorUserId,
            authorUserEmail: authorUser?.email ?? payload.authorUserEmail,
            authorUserName: authorUser?.name ?? payload.authorUserName,
            agentId: agent?.id ?? payload.agentId,
            agentSlug: agent?.slug ?? payload.agentSlug,
            agentName: agent?.name ?? payload.agentName,
            answered: payload.answered,
            replyTo: subjectDeleted ? null : serializeReplyTo(payload.replyTo),
          },
        },
      ];
    }

    if (isAgentShareKind(row.kind)) {
      const payload = normalizeAgentSharePayload(row.payload);
      const agent = payload.agentId ? shareAgents.get(payload.agentId) : null;
      if (row.kind === "agent_deleted") {
        // Reports the row's removal, so it never goes stale with it: render
        // from the payload snapshot and land on the agents list.
        const actor = payload.actorUserId
          ? sharedByUsers.get(payload.actorUserId) ?? null
          : null;
        return [
          {
            id: row.id,
            kind: row.kind,
            createdAt: row.created_at,
            readAt: row.read_at,
            href: `/${tenant.tenantSlug}/agents`,
            payload: {
              agentId: payload.agentId ?? "",
              agentSlug: payload.agentSlug ?? "",
              agentName: payload.agentName ?? payload.agentSlug ?? "Agent",
              actorUserId: payload.actorUserId,
              actorEmail: actor?.email ?? null,
              actorName: actor?.name ?? null,
            },
          },
        ];
      }
      if (!agent) return []; // agent deleted → stale
      const isPublic = (agent.run_visibility ?? "public") === "public";
      // Keep-alive rules per kind: a notification must still describe reality.
      if (row.kind === "agent_shared_workspace" && !isPublic) return [];
      if (row.kind === "agent_introduced" && !(agent.cloneable === true || isPublic)) return [];
      if (
        row.kind === "agent_member_granted" &&
        !isPublic &&
        !grantedShareAgentIds.has(agent.id)
      ) {
        return [];
      }
      const actor = payload.actorUserId
        ? sharedByUsers.get(payload.actorUserId) ?? null
        : null;

      return [
        {
          id: row.id,
          kind: row.kind,
          createdAt: row.created_at,
          readAt: row.read_at,
          // An introduction opens the agent's chat page, where its clone card
          // is; every other kind opens the agent's page.
          href:
            row.kind === "agent_introduced"
              ? agentChatHref(tenant.tenantSlug, agent.slug)
              : agentNotificationHref(tenant.tenantSlug, agent.slug),
          payload: {
            agentId: agent.id,
            agentSlug: agent.slug,
            agentName: agent.name ?? payload.agentName ?? "Agent",
            actorUserId: payload.actorUserId,
            actorEmail: actor?.email ?? null,
            actorName: actor?.name ?? null,
            ...(row.kind === "agent_config_edited" && payload.changes.length
              ? { changes: payload.changes }
              : {}),
          },
        },
      ];
    }

    if (row.kind === "agent_question") {
      const payload = normalizeAgentQuestionPayload(row.payload);
      const question = payload.questionId ? agentQuestions.get(payload.questionId) : null;
      if (!question) return []; // question (or its session) deleted → stale
      return [
        {
          id: row.id,
          kind: "agent_question" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: sharedThreadHref(tenant.tenantSlug, question.agent_slug, question.session_id),
          payload: {
            questionId: question.id,
            sessionId: question.session_id,
            agentSlug: question.agent_slug,
            agentName: payload.agentName ?? question.agent_slug,
            preview: payload.preview ?? "",
            status: question.status,
            answerSummary: agentQuestionAnswerSummary(question.answer),
          },
        },
      ];
    }

    if (row.kind === "specialist_updated") {
      // Auto-update receipts render from their stored payload (the versions
      // named are historical facts, not live state to re-hydrate).
      const p = (row.payload ?? {}) as Record<string, unknown>;
      const agentSlug = typeof p.agentSlug === "string" ? p.agentSlug : null;
      if (!agentSlug) return [];
      return [
        {
          id: row.id,
          kind: "specialist_updated" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: agentNotificationHref(tenant.tenantSlug, agentSlug),
          payload: {
            agentSlug,
            agentName: typeof p.agentName === "string" ? p.agentName : agentSlug,
            templateId: typeof p.templateId === "string" ? p.templateId : "",
            fromVersion: typeof p.fromVersion === "string" ? p.fromVersion : null,
            toVersion: typeof p.toVersion === "string" ? p.toVersion : "",
            summary: typeof p.summary === "string" ? p.summary : null,
          },
        },
      ];
    }

    if (row.kind === "agent_run_interrupted") {
      // Renders from the stored payload: the run it describes is gone from the
      // runtime (its record ages out) and the turn was never written to the
      // thread, so there is nothing left to re-hydrate from. Links back to the
      // thread when there was one, so the operator can resend what they lost.
      const p = (row.payload ?? {}) as Record<string, unknown>;
      const runId = typeof p.runId === "string" ? p.runId : null;
      if (!runId) return [];
      const sessionId = typeof p.sessionId === "string" ? p.sessionId : null;
      const agentSlug = typeof p.agentSlug === "string" ? p.agentSlug : null;
      return [
        {
          id: row.id,
          kind: "agent_run_interrupted" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href:
            sessionId && agentSlug
              ? sharedThreadHref(tenant.tenantSlug, agentSlug, sessionId)
              : `/${tenant.tenantSlug}/hq/direct-messages`,
          payload: {
            runId,
            sessionId,
            agentId: typeof p.agentId === "string" ? p.agentId : null,
            agentName: typeof p.agentName === "string" ? p.agentName : null,
            agentSlug,
            threadTitle: typeof p.threadTitle === "string" ? p.threadTitle : null,
          },
        },
      ];
    }

    if (row.kind === "model_fallback_engaged") {
      // A cost warning, so it renders from the stored payload (the models
      // named are what ran at the time) and links to where the fallback and
      // the subscription are configured.
      const p = (row.payload ?? {}) as Record<string, unknown>;
      const fallbackModel = typeof p.fallbackModel === "string" ? p.fallbackModel : null;
      const agentSlug = typeof p.agentSlug === "string" ? p.agentSlug : null;
      if (!fallbackModel || !agentSlug) return [];
      return [
        {
          id: row.id,
          kind: "model_fallback_engaged" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: `/${tenant.tenantSlug}/settings/providers`,
          payload: {
            agentSlug,
            agentName: typeof p.agentName === "string" ? p.agentName : agentSlug,
            primaryModel: typeof p.primaryModel === "string" ? p.primaryModel : null,
            fallbackModel,
          },
        },
      ];
    }

    if (row.kind === "line_quota_alert") {
      // A cost warning like the one above: rendered from the stored numbers
      // (what LINE reported at the time), linking to the agent that runs the
      // account.
      const payload = parseLineQuotaAlertPayload(row.payload);
      if (!payload) return [];
      return [
        {
          id: row.id,
          kind: "line_quota_alert" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: agentNotificationHref(tenant.tenantSlug, payload.agentSlug),
          payload: {
            agentSlug: payload.agentSlug,
            agentName: payload.agentName,
            level: payload.level,
            limit: payload.limit,
            used: payload.used,
          },
        },
      ];
    }

    if (row.kind === "lark_signin_ended") {
      // Rendered from the stored payload (who was signed in, and how it
      // ended), linking to a chat with the agent: signing in again is
      // something the person asks the agent for there. Lark's id for the
      // person stays on the server; the row only needs the name.
      const payload = parseLarkSignInEndedPayload(row.payload);
      if (!payload) return [];
      return [
        {
          id: row.id,
          kind: "lark_signin_ended" as const,
          createdAt: row.created_at,
          readAt: row.read_at,
          href: agentChatHref(tenant.tenantSlug, payload.agentSlug),
          payload: {
            agentSlug: payload.agentSlug,
            agentName: payload.agentName,
            userName: payload.userName,
            reason: payload.reason,
          },
        },
      ];
    }

    return [];
  });

  return NextResponse.json(
    {
      notifications,
      has_more: hasMore,
      next_before: nextBefore,
      unread_count: unreadCount,
      // The server's clock, the one `createdAt` is read by: where the Mac app
      // starts counting a notification as new, whatever the Mac's own clock says.
      server_time: new Date().toISOString(),
    },
    { headers: NO_STORE_HEADERS },
  );
}

function driveNotificationHref(
  tenantSlug: string,
  parentId: string | null,
  objectId: string,
): string {
  const params = new URLSearchParams();
  if (parentId) params.set("folder", parentId);
  params.set("object", objectId);
  return `/${tenantSlug}/drive/files?${params.toString()}`;
}

function sharedThreadHref(
  tenantSlug: string,
  agentSlug: string,
  sessionId: string,
): string {
  const params = new URLSearchParams();
  params.set("agent", agentSlug);
  params.set("thread", sessionId);
  return `/${tenantSlug}/hq/direct-messages?${params.toString()}`;
}

function sharedFolderHref(tenantSlug: string, objectId: string): string {
  const params = new URLSearchParams();
  params.set("folder", objectId);
  return `/${tenantSlug}/drive/shared-with-me?${params.toString()}`;
}

function taskNotificationHref(tenantSlug: string, ticketId: string): string {
  return `/${tenantSlug}/hq/tasks/${encodeURIComponent(ticketId)}`;
}

/**
 * Land on the message the notification is about, not merely its channel.
 *
 * `message` alone. The thread root is deliberately NOT in the URL: the feed
 * lives inside the chat module, `?thread=` is that module's parameter for
 * selecting a conversation, and the shell binds it to `selectedConversationId`
 * before the feed ever sees it — so a feed message id there is read as a chat
 * thread that doesn't exist, and the param is cleared on the way in. The feed
 * reads the root off the target's own `parent_id` instead, which it has as
 * soon as the message loads.
 *
 * Dropped from the URL once the feed has acted on it, so a reload or a
 * back-navigation doesn't re-scroll.
 */
function feedMessageHref(
  tenantSlug: string,
  channelId: string,
  payload: { messageId: string | null },
): string {
  const base = buildFeedGroupUrl(tenantSlug, channelId);
  if (!payload.messageId) return base;
  return `${base}?message=${encodeURIComponent(payload.messageId)}`;
}

function agentNotificationHref(tenantSlug: string, agentSlug: string): string {
  return `/${tenantSlug}/agents/a/${encodeURIComponent(agentSlug)}`;
}

/** Opens a chat with the agent, not the agent's page. */
function agentChatHref(tenantSlug: string, agentSlug: string): string {
  return `/${tenantSlug}/hq/direct-messages?agent=${encodeURIComponent(agentSlug)}`;
}

function notificationDriveObjectId(payload: unknown): string | null {
  return normalizeDrivePayload(payload).driveObjectId;
}

function notificationAgentQuestionId(payload: unknown): string | null {
  return normalizeAgentQuestionPayload(payload).questionId;
}

function normalizeAgentQuestionPayload(payload: unknown): {
  questionId: string | null;
  agentName: string | null;
  preview: string | null;
} {
  const p = (payload ?? {}) as AgentQuestionPayload;
  return {
    questionId: typeof p.questionId === "string" ? p.questionId : null,
    agentName: typeof p.agentName === "string" ? p.agentName : null,
    preview: typeof p.preview === "string" ? p.preview : null,
  };
}

function agentQuestionAnswerSummary(answer: unknown): string | null {
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
  const record = answer as { selected?: unknown; freeText?: unknown };
  const parts: string[] = [];
  if (Array.isArray(record.selected)) {
    const labels = record.selected.filter((v): v is string => typeof v === "string");
    if (labels.length > 0) parts.push(labels.join(", "));
  }
  if (typeof record.freeText === "string" && record.freeText.trim()) {
    parts.push(record.freeText.trim());
  }
  return parts.length > 0 ? parts.join(" — ") : null;
}

function notificationSharedSessionId(payload: unknown): string | null {
  return normalizeSharedSessionPayload(payload).sessionId;
}

function notificationSharedFolderId(payload: unknown): string | null {
  return normalizeSharedFolderPayload(payload).objectId;
}

function notificationTaskTicketId(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  return stringValue((payload as { ticketId?: unknown }).ticketId);
}

function normalizeDrivePayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as DriveObjectCreatedPayload) : {};
  return {
    driveObjectId: stringValue(raw.driveObjectId),
    parentId: stringValue(raw.parentId),
    filename: stringValue(raw.filename),
    mimeType: stringValue(raw.mimeType),
    agentId: stringValue(raw.agentId),
    agentSlug: stringValue(raw.agentSlug),
    agentName: stringValue(raw.agentName),
  };
}

function normalizeSharedSessionPayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as ChatSessionSharedPayload) : {};
  return {
    sessionId: stringValue(raw.sessionId),
    title: stringValue(raw.title),
    agentId: stringValue(raw.agentId),
    agentSlug: stringValue(raw.agentSlug),
    ownerUserId: stringValue(raw.ownerUserId),
    sharedBy: stringValue(raw.sharedBy),
    sharedByEmail: stringValue(raw.sharedByEmail),
    sharedByName: stringValue(raw.sharedByName),
  };
}

function normalizeSharedFolderPayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as DriveFolderSharedPayload) : {};
  return {
    objectId: stringValue(raw.objectId),
    folderName: stringValue(raw.folderName),
    ownerUserId: stringValue(raw.ownerUserId),
    sharedBy: stringValue(raw.sharedBy),
    sharedByEmail: stringValue(raw.sharedByEmail),
    sharedByName: stringValue(raw.sharedByName),
  };
}

function normalizeAgentSharePayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as AgentSharePayload) : {};
  return {
    agentId: stringValue(raw.agentId),
    agentSlug: stringValue(raw.agentSlug),
    agentName: stringValue(raw.agentName),
    // One actor slot, under whichever name the kind writes it: sharedBy on the
    // share kinds, clonedBy on agent_cloned, editedBy on agent_config_edited,
    // changedBy on agent_owner_changed, deletedBy on agent_deleted.
    actorUserId:
      stringValue(raw.sharedBy) ??
      stringValue(raw.clonedBy) ??
      stringValue(raw.editedBy) ??
      stringValue(raw.changedBy) ??
      stringValue(raw.deletedBy),
    changes: parseAgentEditChanges(raw.changes),
  };
}

function normalizeTaskMentionPayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as TaskMentionPayload) : {};
  return {
    ticketId: stringValue(raw.ticketId),
    ticketTitle: stringValue(raw.ticketTitle),
    mentionedBy: stringValue(raw.mentionedBy),
    mentionedByEmail: stringValue(raw.mentionedByEmail),
    mentionedByName: stringValue(raw.mentionedByName),
  };
}

function normalizeTaskCompletedPayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as TaskCompletedPayload) : {};
  return {
    ticketId: stringValue(raw.ticketId),
    ticketTitle: stringValue(raw.ticketTitle),
    completedBy: stringValue(raw.completedBy),
  };
}

function taskRunStatus(value: unknown): "succeeded" | "failed" | "cancelled" | null {
  return value === "succeeded" || value === "failed" || value === "cancelled" ? value : null;
}

function normalizeTaskCommentPayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as TaskCommentCreatedPayload) : {};
  return {
    ticketId: stringValue(raw.ticketId),
    ticketTitle: stringValue(raw.ticketTitle),
    commentId: stringValue(raw.commentId),
    parentId: stringValue(raw.parentId),
    mentioned: raw.mentioned === true,
    preview: stringValue(raw.preview),
    authorUserId: stringValue(raw.authorUserId),
    authorUserEmail: stringValue(raw.authorUserEmail),
    authorUserName: stringValue(raw.authorUserName),
    agentId: stringValue(raw.agentId),
    agentSlug: stringValue(raw.agentSlug),
    agentName: stringValue(raw.agentName),
    answered: raw.answered === true,
    runStatus: taskRunStatus(raw.runStatus),
    runSessionId: stringValue(raw.runSessionId),
    replyTo: normalizeReplyContext(raw.replyTo),
  };
}

function notificationCommentProjectId(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  return stringValue((payload as { projectId?: unknown }).projectId);
}

function notificationFeedChannelId(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  return stringValue((payload as { channelId?: unknown }).channelId);
}

function normalizeFeedMessagePayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as FeedMessageCreatedPayload) : {};
  return {
    channelId: stringValue(raw.channelId),
    channelSlug: stringValue(raw.channelSlug),
    channelName: stringValue(raw.channelName),
    mentioned: raw.mentioned === true,
    messageId: stringValue(raw.messageId),
    parentId: stringValue(raw.parentId),
    preview: stringValue(raw.preview),
    authorUserId: stringValue(raw.authorUserId),
    authorUserEmail: stringValue(raw.authorUserEmail),
    authorUserName: stringValue(raw.authorUserName),
    agentId: stringValue(raw.agentId),
    agentSlug: stringValue(raw.agentSlug),
    agentName: stringValue(raw.agentName),
    answered: raw.answered === true,
    replyTo: normalizeReplyContext(raw.replyTo),
  };
}

function normalizeProjectCommentPayload(payload: unknown) {
  const raw = isRecord(payload) ? (payload as ProjectCommentCreatedPayload) : {};
  return {
    projectId: stringValue(raw.projectId),
    projectName: stringValue(raw.projectName),
    topicId: stringValue(raw.topicId),
    anchorKind: stringValue(raw.anchorKind),
    anchorRef: stringValue(raw.anchorRef),
    anchorName: stringValue(raw.anchorName),
    mentioned: raw.mentioned === true,
    commentId: stringValue(raw.commentId),
    parentId: stringValue(raw.parentId),
    preview: stringValue(raw.preview),
    authorUserId: stringValue(raw.authorUserId),
    authorUserEmail: stringValue(raw.authorUserEmail),
    authorUserName: stringValue(raw.authorUserName),
    agentId: stringValue(raw.agentId),
    agentSlug: stringValue(raw.agentSlug),
    agentName: stringValue(raw.agentName),
    answered: raw.answered === true,
    replyTo: normalizeReplyContext(raw.replyTo),
  };
}

function normalizeReplyContext(value: unknown) {
  if (!isRecord(value)) return null;
  const raw = value as { messageId?: unknown; authorUserId?: unknown; agentId?: unknown; preview?: unknown };
  const messageId = stringValue(raw.messageId);
  const preview = stringValue(raw.preview);
  if (!messageId || !preview) return null;
  return {
    messageId,
    authorUserId: stringValue(raw.authorUserId),
    agentId: stringValue(raw.agentId),
    preview,
  };
}

/**
 * Which of the quoted (`replyTo`) messages still exist. Deleting a message
 * removes its row, so presence is the whole test. A failed read counts them
 * all as gone: a missing quote costs a row some context, a resurrected one
 * shows words their author took back.
 */
async function liveDiscussionMessageIds(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ids: Record<DiscussionMessageTable, Set<string>>,
): Promise<Set<string>> {
  const live = new Set<string>();
  const tables = Object.keys(ids) as DiscussionMessageTable[];
  await Promise.all(
    tables.map(async (table) => {
      if (ids[table].size === 0) return;
      const { data, error } = await admin
        .from(table)
        .select("id")
        .eq("tenant_id", tenantId)
        .in("id", Array.from(ids[table]));
      if (error) {
        console.error(`[inbox] failed to check quoted messages in ${table}`, error.message);
        return;
      }
      for (const row of data ?? []) live.add(row.id);
    }),
  );
  return live;
}

async function hydrateAuthUsers(
  admin: ReturnType<typeof supabaseAdmin>,
  userIds: string[],
): Promise<Map<string, { email: string | null; name: string | null }>> {
  const out = new Map<string, { email: string | null; name: string | null }>();
  await Promise.all(
    userIds.map(async (userId) => {
      const { data, error } = await admin.auth.admin.getUserById(userId);
      const user = data?.user;
      if (error || !user) return;
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      out.set(userId, {
        email: user.email ?? null,
        name:
          stringValue(meta.username) ??
          stringValue(meta.full_name) ??
          stringValue(meta.name) ??
          null,
      });
    }),
  );
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
