import type { InboxNotification, PendingWorkspaceInvitation } from "@/components/shell/types";
import { previewText } from "@/lib/inbox/preview-text";
import { validProjectChatAnchor } from "@/lib/projects/project-chats";

/**
 * The Inbox as plain rules: what goes in the list column, what each row says,
 * and what the wide area shows when a row is picked.
 *
 * The Inbox is two panes. The list of notifications sits in the left column
 * (where a module's menu usually is), and the wide area opens what the picked
 * notification is about: the chat thread, the project discussion, the group or
 * the task, live, so the person answers there and moves to the next one. A
 * notification about something with no conversation (an agent changed hands, a
 * specialist was updated, an invitation) opens as a card with its own actions.
 *
 * No React here, so the rules are testable on their own.
 */

type Translate = (key: string, values?: Record<string, string | number | null | undefined>) => string;

/** One row of the list: an invitation to an agent computer, or a notification. */
export type InboxItem =
  | { kind: "invitation"; id: string; createdAt: string; invitation: PendingWorkspaceInvitation }
  | { kind: "notification"; id: string; createdAt: string; notification: InboxNotification };

/**
 * What names a row in the address bar (`?n=`). A notification is named by its
 * id. An invitation is a different record with its own ids, so it carries a
 * prefix and the two can never be confused.
 */
const INVITATION_KEY_PREFIX = "inv:";

export function inboxItemKey(item: InboxItem): string {
  return item.kind === "invitation" ? `${INVITATION_KEY_PREFIX}${item.id}` : item.id;
}

/** The notification id a key names, or null when it names an invitation. */
export function notificationIdOfKey(key: string): string | null {
  return key.startsWith(INVITATION_KEY_PREFIX) ? null : key;
}

/** Invitations and notifications in one list, newest first. */
export function mergeInboxItems(
  invitations: readonly PendingWorkspaceInvitation[],
  notifications: readonly InboxNotification[],
): InboxItem[] {
  return [
    ...invitations.map(
      (invitation): InboxItem => ({
        kind: "invitation",
        id: invitation.id,
        createdAt: invitation.createdAt,
        invitation,
      }),
    ),
    ...notifications.map(
      (notification): InboxItem => ({
        kind: "notification",
        id: notification.id,
        createdAt: notification.createdAt,
        notification,
      }),
    ),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** A pending invitation counts as unread: it still waits for an answer. */
export function isInboxItemUnread(item: InboxItem): boolean {
  return item.kind === "invitation"
    ? item.invitation.status === "pending"
    : !item.notification.readAt;
}

// ---------------------------------------------------------------- lanes

/** The kinds the list can be narrowed to. */
export type InboxLane = "all" | "invitations" | "threads" | "tasks" | "agents" | "drive";

export const INBOX_LANES: ReadonlyArray<{ id: InboxLane; label: string }> = [
  { id: "all", label: "All" },
  { id: "invitations", label: "Invitations" },
  { id: "threads", label: "Threads" },
  { id: "tasks", label: "Tasks" },
  { id: "agents", label: "Agents" },
  { id: "drive", label: "Drive" },
];

/**
 * The lanes a personal edition (the Mac app) never fills. One person: nobody
 * invites them. Drive's one live notification is a folder another person
 * shared, so Drive never notifies there either. "Threads" stays: besides
 * shared threads it holds an agent's question, a reply in a group or a
 * project discussion and an interrupted run, which all happen with one person.
 */
export const LOCAL_HIDDEN_LANES: ReadonlySet<InboxLane> = new Set(["invitations", "drive"]);

export function notificationLane(kind: InboxNotification["kind"]): Exclude<InboxLane, "all" | "invitations"> {
  if (
    kind === "chat_session_shared" ||
    kind === "agent_question" ||
    kind === "project_comment_created" ||
    kind === "feed_message_created" ||
    kind === "agent_run_interrupted"
  ) {
    return "threads";
  }
  if (kind === "task_mentioned" || kind === "task_completed" || kind === "task_comment_created") return "tasks";
  if (
    kind === "agent_shared_workspace" ||
    kind === "agent_introduced" ||
    kind === "agent_member_granted" ||
    kind === "agent_cloned" ||
    kind === "agent_config_edited" ||
    kind === "agent_owner_changed" ||
    kind === "agent_deleted" ||
    kind === "specialist_updated" ||
    kind === "model_fallback_engaged" ||
    kind === "line_quota_alert" ||
    kind === "lark_signin_ended"
  ) {
    return "agents";
  }
  return "drive";
}

export function inboxItemLane(item: InboxItem): Exclude<InboxLane, "all"> {
  return item.kind === "invitation" ? "invitations" : notificationLane(item.notification.kind);
}

/**
 * The rows the list shows. `keepKey` is the open row: it stays listed while it
 * is open even when it no longer matches "unread only", because opening a row
 * marks it read and a row must not vanish from under the reader.
 */
export function filterInboxItems(
  items: readonly InboxItem[],
  filter: { lane: InboxLane; unreadOnly: boolean; keepKey?: string | null },
): InboxItem[] {
  return items.filter((item) => {
    if (filter.lane !== "all" && inboxItemLane(item) !== filter.lane) return false;
    if (!filter.unreadOnly) return true;
    return isInboxItemUnread(item) || inboxItemKey(item) === filter.keepKey;
  });
}

// ---------------------------------------------------------------- what a row opens

/** What the wide area shows for a picked notification. */
export type InboxDetailTarget =
  /**
   * The chat thread with an agent, live: the composer and the agent's cards.
   * `task` is set when the thread is one run of a task: the bar over it names
   * the task and links to it, where its schedule and every other run are.
   */
  | { view: "chat"; agentSlug: string; sessionId: string; task?: { ticketId: string; title: string } }
  /** A project's discussion, on the project channel or on one page, table or dashboard. */
  | { view: "discussion"; projectId: string; anchorKind: string; anchorRef: string; title: string | null }
  /** A group, scrolled to the message when it still exists. */
  | { view: "group"; channelId: string; messageId: string | null }
  /** A task, with its discussion. */
  | { view: "task"; ticketId: string }
  /** An invitation to clone: the agent itself, with the button that adds a copy. */
  | { view: "clone-invitation"; agentSlug: string }
  /** No conversation behind it: the notification itself, with its actions. */
  | { view: "card" };

export function inboxDetailTarget(notification: InboxNotification): InboxDetailTarget {
  switch (notification.kind) {
    case "agent_question":
    case "chat_session_shared": {
      const { agentSlug, sessionId } = notification.payload;
      return agentSlug && sessionId ? { view: "chat", agentSlug, sessionId } : { view: "card" };
    }
    case "agent_run_interrupted": {
      // A run with no chat thread (one agent asking another) has nowhere to open.
      const { agentSlug, sessionId } = notification.payload;
      return agentSlug && sessionId ? { view: "chat", agentSlug, sessionId } : { view: "card" };
    }
    case "project_comment_created": {
      const { projectId, anchorKind, anchorRef, anchorName, topicId } = notification.payload;
      // On a page, table or dashboard: that artifact's own discussion.
      if (anchorKind && anchorKind !== "topic") {
        return anchorRef && validProjectChatAnchor(anchorKind, anchorRef)
          ? { view: "discussion", projectId, anchorKind, anchorRef, title: anchorName ?? null }
          : { view: "card" };
      }
      // Anything else is the project's own channel, stored as its default topic.
      return topicId && validProjectChatAnchor("topic", topicId)
        ? { view: "discussion", projectId, anchorKind: "topic", anchorRef: topicId, title: null }
        : { view: "card" };
    }
    case "feed_message_created": {
      const { channelId, messageId } = notification.payload;
      // A deleted group has nothing to open, and a deleted message nothing to scroll to.
      if (!channelId) return { view: "card" };
      return {
        view: "group",
        channelId,
        messageId: notification.subjectDeleted ? null : messageId,
      };
    }
    case "task_mentioned":
    case "task_completed":
      return notification.payload.ticketId
        ? { view: "task", ticketId: notification.payload.ticketId }
        : { view: "card" };
    case "agent_introduced":
      return notification.payload.agentSlug
        ? { view: "clone-invitation", agentSlug: notification.payload.agentSlug }
        : { view: "card" };
    case "task_comment_created": {
      const { ticketId, ticketTitle, runSessionId, agentSlug } = notification.payload;
      if (!ticketId) return { view: "card" };
      // A finished run: its own chat thread, where the whole reply is and a
      // follow-up question still has what the run read. The API sends the
      // thread only to the person it belongs to; everyone else, and every
      // message a person wrote on the task, opens the task.
      if (runSessionId && agentSlug) {
        return {
          view: "chat",
          agentSlug,
          sessionId: runSessionId,
          task: { ticketId, title: ticketTitle },
        };
      }
      return { view: "task", ticketId };
    }
    default:
      return { view: "card" };
  }
}

// ---------------------------------------------------------------- what a row says

export type InboxItemDigest = {
  /** Complete sentence for accessibility and notifications without a conversation. */
  title: string;
  /** Separate labels keep long names from burying the subject in a narrow list. */
  context?: { event: string; sender?: string | null; subject?: string | null };
  /** One more line: the message itself, or the thing it is about. */
  preview: string | null;
  unread: boolean;
  /** Waits on the person (an unanswered question) or something went wrong. */
  attention: boolean;
};

function actorOf(payload: {
  agentName?: string | null;
  authorUserName?: string | null;
  authorUserEmail?: string | null;
}, t: Translate): string {
  return (
    payload.agentName?.trim() ||
    payload.authorUserName?.trim() ||
    payload.authorUserEmail?.trim() ||
    t("Someone")
  );
}

/** "{who} replied to you in {place}" and its three siblings, as the rows word them. */
function discussionTitle(
  t: Translate,
  commenter: string,
  place: string,
  flags: { answered: boolean; mentioned: boolean; isReply: boolean },
): string {
  if (flags.answered) return t("{commenter} replied to you in {projectName}", { commenter, projectName: place });
  if (flags.mentioned) return t("{commenter} mentioned you in {projectName}", { commenter, projectName: place });
  if (flags.isReply) return t("{commenter} replied in {projectName}", { commenter, projectName: place });
  return t("{commenter} commented in {projectName}", { commenter, projectName: place });
}

function discussionEvent(t: Translate, flags: { answered?: boolean; mentioned?: boolean; parentId?: string | null }): string {
  if (flags.answered) return t("Replied to you");
  if (flags.mentioned) return t("Mentioned you");
  return t(flags.parentId ? "Reply" : "Comment");
}

function messagePreview(
  t: Translate,
  rawPreview: string | null | undefined,
  subjectDeleted: boolean,
): string | null {
  if (subjectDeleted) return t("This message was deleted");
  return previewText(rawPreview?.trim() ?? "") || null;
}

function agentShareTitle(kind: InboxNotification["kind"], t: Translate): string {
  switch (kind) {
    case "agent_shared_workspace":
      return t("An agent was shared with the agent computer");
    case "agent_introduced":
      return t("You're invited to clone an agent");
    case "agent_member_granted":
      return t("You were given access to an agent");
    case "agent_config_edited":
      return t("Someone else changed your agent");
    case "agent_owner_changed":
      return t("An agent changed hands");
    case "agent_deleted":
      return t("Someone deleted your agent");
    default:
      return t("Your agent was cloned");
  }
}

/** A compact conversation summary, with a full sentence for its accessible name. */
export function inboxItemDigest(item: InboxItem, t: Translate): InboxItemDigest {
  if (item.kind === "invitation") {
    const { invitation } = item;
    const name = invitation.tenant?.name ?? invitation.tenant?.slug ?? t("this agent computer");
    const pending = invitation.status === "pending";
    return {
      title: pending
        ? t("You've been invited to join {name}", { name })
        : t("Invitation to {name}", { name }),
      preview: null,
      unread: pending,
      attention: pending,
    };
  }

  const { notification } = item;
  const unread = !notification.readAt;
  const base = { unread, attention: false };

  switch (notification.kind) {
    case "agent_question": {
      const { agentName, preview, status, answerSummary } = notification.payload;
      return {
        title: t("{agent} asked you a question", { agent: agentName }),
        context: { event: t(status === "pending" ? "Needs your answer" : "Question"), sender: agentName },
        preview: previewText((status === "answered" && answerSummary ? answerSummary : preview) ?? "") || null,
        unread,
        attention: status === "pending",
      };
    }
    case "project_comment_created": {
      const payload = notification.payload;
      const place = payload.anchorName?.trim() || payload.projectName || t("Project");
      return {
        ...base,
        title: discussionTitle(t, actorOf(payload, t), place, {
          answered: payload.answered === true,
          mentioned: payload.mentioned === true,
          isReply: Boolean(payload.parentId),
        }),
        context: { event: discussionEvent(t, payload), sender: actorOf(payload, t), subject: place },
        preview: messagePreview(t, payload.preview, notification.subjectDeleted === true),
      };
    }
    case "feed_message_created": {
      const payload = notification.payload;
      return {
        ...base,
        title: discussionTitle(t, actorOf(payload, t), `#${payload.channelName || t("Feed")}`, {
          answered: payload.answered === true,
          mentioned: payload.mentioned === true,
          isReply: Boolean(payload.parentId),
        }),
        context: {
          event: discussionEvent(t, payload),
          sender: actorOf(payload, t),
          subject: `#${payload.channelName || t("Feed")}`,
        },
        preview: messagePreview(t, payload.preview, notification.subjectDeleted === true),
      };
    }
    case "task_comment_created": {
      const payload = notification.payload;
      const commenter = actorOf(payload, t);
      const preview =
        messagePreview(t, payload.preview, notification.subjectDeleted === true) ??
        (payload.ticketTitle || null);
      // The line a finished run leaves is not a comment anyone wrote: the row
      // says what happened to the task, and a failure asks for a look.
      if (payload.runStatus) {
        const failed = payload.runStatus === "failed";
        return {
          ...base,
          attention: failed && unread,
          title:
            payload.runStatus === "succeeded"
              ? t("{commenter} finished a task", { commenter })
              : failed
                ? t("{commenter} could not finish a task", { commenter })
                : t("A task's run was cancelled"),
          context: {
            event:
              payload.runStatus === "succeeded"
                ? t("Task finished")
                : failed
                  ? t("Task failed")
                  : t("Task cancelled"),
            sender: commenter,
            subject: payload.ticketTitle || t("Task"),
          },
          preview,
        };
      }
      const title = payload.answered
        ? t("{commenter} replied to you on a task", { commenter })
        : payload.mentioned
          ? t("{commenter} mentioned you on a task", { commenter })
          : payload.parentId
            ? t("{commenter} replied on a task", { commenter })
            : t("{commenter} commented on a task", { commenter });
      return {
        ...base,
        title,
        context: {
          event: discussionEvent(t, payload),
          sender: commenter,
          subject: payload.ticketTitle || t("Task"),
        },
        preview,
      };
    }
    case "task_mentioned": {
      // Sent when someone puts the person on a task: by hand on the task's
      // page, or through their agent (`task_assign`).
      const payload = notification.payload;
      const by = payload.mentionedByName?.trim() || payload.mentionedByEmail?.trim() || null;
      return {
        ...base,
        title: by ? t("{name} gave you a task", { name: by }) : t("You were given a task"),
        context: { event: t("Gave you a task"), sender: by, subject: payload.ticketTitle || t("Task") },
        preview: null,
      };
    }
    case "task_completed": {
      const payload = notification.payload;
      const by = payload.completedByName?.trim() || payload.completedByEmail?.trim() || null;
      return {
        ...base,
        title: by ? t("{name} finished a task you asked for", { name: by }) : t("A task you asked for is done"),
        // The same label as an agent's run that ended: either way, the work is done.
        context: { event: t("Task finished"), sender: by, subject: payload.ticketTitle || t("Task") },
        preview: null,
      };
    }
    case "chat_session_shared":
      return {
        ...base,
        title: t("A thread was shared with you"),
        context: {
          event: t("Shared thread"),
          sender: notification.payload.sharedByName || notification.payload.sharedByEmail || notification.payload.agentName,
          subject: notification.payload.title || t("Shared thread"),
        },
        preview: null,
      };
    case "drive_folder_shared":
      return {
        ...base,
        title: t("A Drive folder was shared with you"),
        preview: notification.payload.folderName || t("Shared folder"),
      };
    case "drive_object_created":
      return {
        ...base,
        title: t("{agentName} added {filename} to your Drive", {
          agentName: notification.payload.agentName ?? t("An agent"),
          filename: notification.payload.filename || t("a file"),
        }),
        preview: null,
      };
    case "specialist_updated": {
      const { agentName, toVersion, summary } = notification.payload;
      return {
        ...base,
        title: t("{agent} was updated to {version}", { agent: agentName, version: toVersion }),
        preview: summary ? t(summary) : null,
      };
    }
    case "agent_run_interrupted": {
      const { agentName, threadTitle } = notification.payload;
      return {
        title: agentName
          ? t("{agent} was interrupted before it could reply", { agent: agentName })
          : t("An agent was interrupted before it could reply"),
        context: { event: t("Interrupted"), sender: agentName, subject: threadTitle },
        preview: null,
        unread,
        attention: unread,
      };
    }
    case "model_fallback_engaged":
      return {
        title: t("{agent} switched to the fallback model", { agent: notification.payload.agentName }),
        preview: notification.payload.fallbackModel || null,
        unread,
        attention: unread,
      };
    case "line_quota_alert": {
      const { agentName, level, limit, used } = notification.payload;
      return {
        title:
          level === "out"
            ? t("{agent}'s LINE account is out of messages", { agent: agentName })
            : t("{agent}'s LINE account is running out of messages", { agent: agentName }),
        preview:
          limit !== null && used !== null
            ? t("{used} of {limit} messages used this month.", { used: String(used), limit: String(limit) })
            : null,
        unread,
        attention: unread,
      };
    }
    case "lark_signin_ended": {
      const { agentName, userName } = notification.payload;
      return {
        title: userName
          ? t("{agent} is signed out of {name}'s Lark account", { agent: agentName, name: userName })
          : t("{agent} is signed out of a personal Lark account", { agent: agentName }),
        preview: null,
        unread,
        attention: unread,
      };
    }
    default:
      // The agent-sharing kinds: someone shared, introduced, cloned, changed,
      // handed over or deleted an agent.
      return {
        ...base,
        title: agentShareTitle(notification.kind, t),
        preview: notification.payload.agentName || null,
      };
  }
}
