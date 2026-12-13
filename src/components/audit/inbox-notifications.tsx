"use client";

import { CircleCheck, ChevronRight, ExternalLink, Users } from "lucide-react";
import { useSearchParams } from "next/navigation";
import * as React from "react";

import { formatChatRelative } from "@/components/chat/hooks";
import type { InboxItem } from "@/components/inbox/inbox-items";
import { NotificationSourceIcon } from "@/components/inbox/notification-source-icon";
import { updateShellUrl } from "@/components/shell/navigation";
import type {
  AgentShareNotificationKind,
  InboxNotification,
  InboxNotificationsResponse,
  InboxReplyContext,
  PendingWorkspaceInvitation,
} from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { projectSearchHitUrl } from "@/components/projects/project-paths";
import { previewSegments, previewText } from "@/lib/inbox/preview-text";
import { formatAgentEditChanges } from "@/lib/agents/edit-notification-changes";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Translator = ReturnType<typeof useT>;

/**
 * `?open=<id>`: the button in a notification email names one notification.
 * Mark it read and go where its row would — the message itself — so the mail
 * lands on what it was about and the inbox doesn't keep showing it as unread
 * (opening a message directly never marks its notification read). A
 * notification that no longer resolves, its target gone, leaves the reader on
 * the list. True while that is underway.
 */
export function useOpenNotificationParam(): boolean {
  const searchParams = useSearchParams();
  const apiFetch = useWorkspaceApi();
  const openId = searchParams?.get("open") ?? null;
  const [failedId, setFailedId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!openId) return;
    let cancelled = false;
    void (async () => {
      let href: string | null = null;
      try {
        const res = await apiFetch(
          `/api/inbox/notifications?id=${encodeURIComponent(openId)}`,
          { cache: "no-store" },
        );
        const notification = res.ok
          ? ((await res.json()) as InboxNotificationsResponse).notifications?.[0] ?? null
          : null;
        if (notification && !cancelled) {
          href = notification.href;
          if (!notification.readAt) {
            await apiFetch(`/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`, {
              method: "POST",
              cache: "no-store",
            });
          }
        }
      } catch (err) {
        console.error("[inbox] opening a notification from its email failed", err);
      }
      if (cancelled) return;
      if (href) {
        // The same full navigation the row's own link makes; replaced, so
        // Back doesn't bounce through this hop again.
        window.location.replace(href);
        return;
      }
      setFailedId(openId);
      const url = new URL(window.location.href);
      url.searchParams.delete("open");
      updateShellUrl(`${url.pathname}${url.search}`, "replace");
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, openId]);

  return openId !== null && openId !== failedId;
}

/**
 * One notification in full, as a list row: its icon, what happened, the text
 * and its own actions (an invitation's review link, an agent's page, …). The
 * Inbox shows it as a card when what it is about has no conversation to open.
 */
export function InboxNotificationRow({ item }: { item: InboxItem }) {
  return (
    item.kind === "invitation" ? (
      <WorkspaceInvitationNotification
        key={`invitation:${item.id}`}
        invitation={item.invitation}
      />
    ) : item.notification.kind === "chat_session_shared" ? (
      <SharedThreadNotificationItem
        key={`shared-thread:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "drive_folder_shared" ? (
      <SharedFolderNotificationItem
        key={`shared-folder:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "task_mentioned" || item.notification.kind === "task_completed" ? (
      <TaskMentionNotificationItem
        key={`${item.notification.kind}:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "task_comment_created" ? (
      <TaskCommentNotificationItem
        key={`task-comment:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "project_comment_created" ? (
      <ProjectCommentNotificationItem
        key={`project-comment:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "feed_message_created" ? (
      <FeedMessageNotificationItem
        key={`feed-message:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "agent_shared_workspace" ||
      item.notification.kind === "agent_introduced" ||
      item.notification.kind === "agent_member_granted" ||
      item.notification.kind === "agent_cloned" ||
      item.notification.kind === "agent_config_edited" ||
      item.notification.kind === "agent_owner_changed" ||
      item.notification.kind === "agent_deleted" ? (
      <AgentShareNotificationItem
        key={`agent-share:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "specialist_updated" ? (
      <SpecialistUpdatedNotificationItem
        key={`specialist-updated:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "agent_run_interrupted" ? (
      <RunInterruptedNotificationItem
        key={`run-interrupted:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "model_fallback_engaged" ? (
      <ModelFallbackNotificationItem
        key={`model-fallback:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "line_quota_alert" ? (
      <LineQuotaAlertNotificationItem
        key={`line-quota:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "lark_signin_ended" ? (
      <LarkSignInEndedNotificationItem
        key={`lark-signin-ended:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "agent_question" ? (
      <AgentQuestionNotificationItem
        key={`agent-question:${item.id}`}
        notification={item.notification}
      />
    ) : item.notification.kind === "drive_object_created" ? (
      <DriveNotificationItem
        key={`drive:${item.id}`}
        notification={item.notification}
      />
    ) : null
  );
}

function WorkspaceInvitationNotification({
  invitation,
}: {
  invitation: PendingWorkspaceInvitation;
}) {
  const t = useT();
  const workspaceName =
    invitation.tenant?.name ?? invitation.tenant?.slug ?? t("this agent computer");
  const expires = formatInviteExpiry(invitation.expiresAt, t);
  const isPending = invitation.status === "pending";
  const href = invitation.href;
  const statusKey = invitationStatusKey(invitation);
  const statusLabel = t(statusKey);
  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isPending
            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        {isPending ? <Users className="size-4" /> : <CircleCheck className="size-4" />}
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {isPending
              ? t("You've been invited to join {name}", { name: workspaceName })
              : t("Invitation to {name}", { name: workspaceName })}
          </p>
          <Badge variant="outline" className="font-mono text-[10px]">
            {invitation.role}
          </Badge>
          {!isPending ? (
            <Badge variant="secondary" className="text-[10px]">
              {statusLabel}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {isPending
            ? t("Review the invitation before joining. {expires}", { expires })
            : t("{status} invitation sent {time}.", {
                status: statusLabel,
                time: formatChatRelative(invitation.createdAt),
              })}
        </p>
      </div>
      {/* A settled invitation is a record, not an errand — only a pending one
          is worth clicking through to. */}
      {isPending && href ? (
        <NotificationRowLink href={href} label={t("Review invitation")} />
      ) : null}
    </li>
  );
}

/**
 * Placeholder stood into a translated template in place of the preview, so the
 * rendered body can be swapped back in at the right spot.
 *
 * The alternative — splitting the sentence into "{title}: ", the body, and
 * " ({time} ago)" — would hard-code English word order into every locale. A
 * sentinel keeps the translation one string, which is what translators see.
 */
const PREVIEW_SLOT = "\u0000";

function PreviewInTemplate({ template, body }: { template: string; body: string }) {
  const [head, tail = ""] = template.split(PREVIEW_SLOT);
  return (
    <>
      {head}
      <NotificationPreview body={body} />
      {tail}
    </>
  );
}

/**
 * What a discussion message answers, quoted in one muted line above it: the
 * request an agent's reply answers, or the thread's first message. Without it
 * a reply reads as a bare answer to a question the reader has to go and find.
 */
function ReplyContextLine({ replyTo }: { replyTo: InboxReplyContext | null | undefined }) {
  const t = useT();
  const text = replyTo ? previewText(replyTo.preview) : "";
  if (!replyTo || !text) return null;
  const author = replyTo.isYou ? t("You") : replyTo.authorName || t("Someone");
  return (
    <p className="mt-1 truncate border-l-2 border-border pl-2 text-xs text-muted-foreground/80">
      {t("{name}: {message}", { name: author, message: text })}
    </p>
  );
}

/**
 * The second line of a discussion notification: where it happened, then either
 * the message's own preview or — once the message has been deleted — a plain
 * note in its place.
 *
 * A deleted message keeps its notification, because the email announcing it
 * went out at post time and cannot be recalled; a row that vanished left the
 * recipient holding a mail for something their inbox denied ever happened. But
 * the row must not keep showing text its author took back, so the preview is
 * replaced rather than struck through, and the row links to the channel it
 * happened in instead of to a message that is gone.
 */
function DiscussionNotificationPreview({
  title,
  rawPreview,
  createdAt,
  subjectDeleted,
}: {
  title: string;
  rawPreview: string;
  createdAt: string;
  subjectDeleted: boolean;
}) {
  const t = useT();
  const time = formatChatRelative(createdAt);
  // Flattened only to decide whether there is anything worth showing — the row
  // renders the body itself, so its links survive.
  const preview = previewText(rawPreview) || null;

  if (subjectDeleted) {
    return (
      <p className="mt-1 line-clamp-2 text-xs italic text-muted-foreground">
        {t("{title}: this message was deleted ({time} ago)", { title, time })}
      </p>
    );
  }
  return (
    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
      {preview ? (
        <PreviewInTemplate
          template={t("{title}: {preview} ({time} ago)", {
            title,
            preview: PREVIEW_SLOT,
            time,
          })}
          body={rawPreview}
        />
      ) : (
        t("{title} ({time} ago)", { title, time })
      )}
    </p>
  );
}

/**
 * A preview's Markdown links, rendered as real links.
 *
 * The row overlay is a *sibling* of this column, not its parent, so an anchor
 * here is not nested inside one — it only has to win the click. The column is
 * `pointer-events-none` so clicking the prose still falls through to the row;
 * each link takes pointer events back for itself.
 */
function NotificationPreview({
  body,
  className,
}: {
  body: string;
  className?: string;
}) {
  const workspaceSlug = useWorkspaceSlug();
  const segments = React.useMemo(() => previewSegments(body), [body]);
  return (
    <span className={className}>
      {segments.map((segment, index) => {
        if (segment.type === "text") {
          return <React.Fragment key={index}>{segment.value}</React.Fragment>;
        }
        const href =
          segment.type === "project"
            ? projectSearchHitUrl(workspaceSlug, segment.projectId, segment.path)
            : segment.url;
        const external = segment.type === "link";
        return (
          <a
            key={index}
            href={href}
            title={segment.type === "project" ? segment.path : segment.url}
            {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            onClick={(event) => event.stopPropagation()}
            className="pointer-events-auto font-medium text-foreground underline decoration-muted-foreground/40 underline-offset-2 hover:decoration-foreground"
          >
            {segment.label}
          </a>
        );
      })}
    </span>
  );
}

/**
 * A notification row is a link to the thing it is about, so the row itself is
 * the target — the per-type "Open thread" / "Open task" / "Open discussion"
 * buttons all said the same thing in different words while eating the row's
 * width. The label survives as the link's accessible name, and a chevron marks
 * the row as navigable on hover.
 */
const NOTIFICATION_ROW_CLASS =
  "group/row relative flex flex-wrap items-center gap-3 px-4 py-4 text-sm transition-colors hover:bg-muted/40";

function NotificationRowLink({
  href,
  label,
  onNavigate,
  external,
}: {
  href: string;
  /** What the old button said — now the link's accessible name. */
  label: string;
  onNavigate?: React.MouseEventHandler<HTMLAnchorElement>;
  /** Drive links leave the app, so they keep opening in a new tab. */
  external?: boolean;
}) {
  return (
    <>
      <a
        href={href}
        aria-label={label}
        title={label}
        onClick={onNavigate}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        className="absolute inset-0 rounded-lg focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      />
      {external ? (
        <ExternalLink className="pointer-events-none size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100" />
      ) : (
        <ChevronRight className="pointer-events-none size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100" />
      )}
    </>
  );
}

function DriveNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "drive_object_created" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const agentName = notification.payload.agentName ?? t("An agent");
  const filename = notification.payload.filename || t("a file");
  const isUnread = !notification.readAt;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        if (isUnread) {
          const res = await apiFetch(
            `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
            {
              method: "POST",
              cache: "no-store",
            },
          );
          if (!res.ok) {
            console.error("[inbox] mark drive notification read failed", res.status);
          } else {
            window.dispatchEvent(new Event("agent-os:inbox-changed"));
          }
        }
      } catch (err) {
        console.error("[inbox] mark drive notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="drive_object_created" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {t("{agentName} added {filename} to your Drive", {
              agentName,
              filename,
            })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("Added {time} ago.", {
            time: formatChatRelative(notification.createdAt),
          })}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open")}
        onNavigate={markRead} external
      />
    </li>
  );
}

// One card for all four agent-sharing kinds — they differ only in icon,
// title, body template, and the action label (the introduce kind opens the
// agent's chat page, where its clone card is).
function agentShareCopy(
  t: Translator,
  kind: AgentShareNotificationKind,
  agentName: string,
  actor: string | null,
  time: string,
): { title: string; body: string; action: string; icon: "users" | "clone" } {
  if (kind === "agent_shared_workspace") {
    return {
      title: t("An agent was shared with the agent computer"),
      body: actor
        ? t("{actor} shared {agentName} ({time} ago)", { actor, agentName, time })
        : t("{agentName} was shared {time} ago", { agentName, time }),
      action: t("Open agent"),
      icon: "users",
    };
  }
  if (kind === "agent_introduced") {
    return {
      title: t("You're invited to clone an agent"),
      body: actor
        ? t("{actor} introduced {agentName} — clone it to add a copy to your team ({time} ago)", {
            actor,
            agentName,
            time,
          })
        : t("{agentName} was introduced {time} ago", { agentName, time }),
      action: t("View invitation"),
      icon: "clone",
    };
  }
  if (kind === "agent_member_granted") {
    return {
      title: t("You were given access to an agent"),
      body: actor
        ? t("{actor} gave you access to {agentName} ({time} ago)", { actor, agentName, time })
        : t("You were given access to {agentName} {time} ago", { agentName, time }),
      action: t("Open agent"),
      icon: "users",
    };
  }
  if (kind === "agent_config_edited") {
    return {
      title: t("Someone else changed your agent"),
      body: actor
        ? t("{actor} changed {agentName} ({time} ago) — check its version history", {
            actor,
            agentName,
            time,
          })
        : t("{agentName} was changed {time} ago — check its version history", { agentName, time }),
      action: t("Open agent"),
      icon: "users",
    };
  }
  if (kind === "agent_owner_changed") {
    return {
      title: t("An agent changed hands"),
      body: actor
        ? t("{actor} changed who owns {agentName} ({time} ago)", { actor, agentName, time })
        : t("Ownership of {agentName} changed {time} ago", { agentName, time }),
      action: t("Open agent"),
      icon: "users",
    };
  }
  if (kind === "agent_deleted") {
    return {
      title: t("Someone deleted your agent"),
      body: actor
        ? t("{actor} deleted {agentName} ({time} ago)", { actor, agentName, time })
        : t("{agentName} was deleted {time} ago", { agentName, time }),
      action: t("Open agents"),
      icon: "users",
    };
  }
  return {
    title: t("Your agent was cloned"),
    body: actor
      ? t("{actor} cloned {agentName} ({time} ago)", { actor, agentName, time })
      : t("{agentName} was cloned {time} ago", { agentName, time }),
    action: t("Open agent"),
    icon: "clone",
  };
}

function AgentShareNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: AgentShareNotificationKind }>;
}) {
  const t = useT();
  const { locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const actorLabel =
    notification.payload.actorName?.trim() ||
    notification.payload.actorEmail?.trim() ||
    null;
  const copy = agentShareCopy(
    t,
    notification.kind,
    notification.payload.agentName,
    actorLabel,
    formatChatRelative(notification.createdAt),
  );
  // An edit by someone else lists what it changed, as its email does.
  const changeLines = formatAgentEditChanges(notification.payload.changes ?? [], locale);

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark agent share notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark agent share notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="agent_shared_workspace" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{copy.title}</p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{copy.body}</p>
        {changeLines.length > 0 ? (
          <ul className="mt-1.5 space-y-0.5 text-xs text-foreground/80">
            {changeLines.map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <NotificationRowLink
        href={notification.href}
        label={copy.action}
        onNavigate={markRead}
      />
    </li>
  );
}

function SpecialistUpdatedNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "specialist_updated" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const { agentName, toVersion, summary } = notification.payload;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) {
          console.error("[inbox] mark specialist update read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark specialist update read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="specialist_updated" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {t("{agent} was updated to {version}", { agent: agentName, version: toVersion })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {summary ? t(summary) : t("Your specialist received the latest improvements automatically.")}
          {" · "}
          {formatChatRelative(notification.createdAt)}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open agent")}
        onNavigate={markRead}
      />
    </li>
  );
}

/**
 * The usage-limit failover: agents kept working, but on the workspace's own
 * API key instead of the flat-rate ChatGPT subscription. Styled as a warning
 * rather than a receipt — it is a bill accruing, and the row links to the page
 * where the subscription and the fallback are configured.
 */
/**
 * A run that died with the agent computer instead of finishing.
 *
 * Unlike every other notification here, the thing this describes left no trace
 * anywhere the user can look: the server process restarted mid-run, so the turn
 * was never persisted to the thread and the agent never got to say it failed.
 * The row therefore has to carry the whole story itself, and it says plainly
 * that the message needs resending — there is nothing to resume.
 */
function RunInterruptedNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "agent_run_interrupted" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const { agentName, threadTitle, sessionId } = notification.payload;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) {
          console.error("[inbox] mark run interrupted read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark run interrupted read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="agent_run_interrupted" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {agentName
              ? t("{agent} was interrupted before it could reply", { agent: agentName })
              : t("An agent was interrupted before it could reply")}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            "The agent computer restarted mid-run, so this turn was lost and never saved. Send your message again to retry.",
          )}
          {threadTitle ? ` · ${threadTitle}` : null}
          {" · "}
          {formatChatRelative(notification.createdAt)}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={sessionId ? t("Open thread") : t("Open chats")}
        onNavigate={markRead}
      />
    </li>
  );
}

function ModelFallbackNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "model_fallback_engaged" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const { agentName, fallbackModel } = notification.payload;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) {
          console.error("[inbox] mark model fallback read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark model fallback read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="model_fallback_engaged" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {t("{agent} switched to the fallback model", { agent: agentName })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            "The ChatGPT subscription hit its usage limit. Calls run on {model} and bill your API key until it resets.",
            { model: fallbackModel },
          )}
          {" · "}
          {formatChatRelative(notification.createdAt)}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open Providers")}
        onNavigate={markRead}
      />
    </li>
  );
}

function LineQuotaAlertNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "line_quota_alert" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const { agentName, level, limit, used } = notification.payload;
  const counted = limit !== null && used !== null;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) {
          console.error("[inbox] mark LINE quota alert read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark LINE quota alert read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="line_quota_alert" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {level === "out"
              ? t("{agent}'s LINE account is out of messages", { agent: agentName })
              : t("{agent}'s LINE account is running out of messages", { agent: agentName })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {counted ? (
            <>
              {t("{used} of {limit} messages used this month.", {
                used: String(used),
                limit: String(limit),
              })}{" "}
            </>
          ) : null}
          {level === "out"
            ? t(
                "Until the allowance resets next month, messages the agent starts and answers that take over a minute won't arrive. Raise the plan in LINE Official Account Manager to keep sending.",
              )
            : t(
                "Quick answers to people who write in are free. Messages the agent starts, and answers that take over a minute, count. Raise the plan in LINE Official Account Manager if you need more.",
              )}
          {" · "}
          {formatChatRelative(notification.createdAt)}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open agent")}
        onNavigate={markRead}
      />
    </li>
  );
}

function LarkSignInEndedNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "lark_signin_ended" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const { agentName, userName, reason } = notification.payload;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) {
          console.error("[inbox] mark Lark sign-in ended read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark Lark sign-in ended read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="lark_signin_ended" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {userName
              ? t("{agent} is signed out of {name}'s Lark account", {
                  agent: agentName,
                  name: userName,
                })
              : t("{agent} is signed out of a personal Lark account", { agent: agentName })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {reason === "removed"
            ? t(
                "Lark refused to renew the sign-in, so it was removed. Open a chat with {agent} and ask it to sign in to Lark again.",
                { agent: agentName },
              )
            : t(
                "Lark ends a sign-in that goes 7 days without use. Open a chat with {agent} and ask it to sign in to Lark again.",
                { agent: agentName },
              )}
          {" · "}
          {formatChatRelative(notification.createdAt)}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open chat")}
        onNavigate={markRead}
      />
    </li>
  );
}

function AgentQuestionNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "agent_question" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const { agentName, preview, status, answerSummary } = notification.payload;
  const isPending = status === "pending";

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) {
          console.error("[inbox] mark agent question read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark agent question read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isPending
            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="agent_question" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {t("{agent} asked you a question", { agent: agentName })}
          </p>
          {isPending ? (
            <Badge
              variant="secondary"
              className="bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
            >
              {t("Awaiting your reply")}
            </Badge>
          ) : status === "answered" ? (
            <Badge variant="secondary" className="gap-1 text-[10px]">
              <CircleCheck className="size-3" />
              {t("Replied")}
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-[10px]">
              {t("Answered in chat")}
            </Badge>
          )}
        </div>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          <NotificationPreview
            body={(status === "answered" && answerSummary ? answerSummary : preview) ?? ""}
          />
          {" · "}
          {formatChatRelative(notification.createdAt)}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open thread")}
        onNavigate={markRead}
      />
    </li>
  );
}

function SharedFolderNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "drive_folder_shared" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const folderName = notification.payload.folderName || t("Shared folder");
  const sharedByLabel =
    notification.payload.sharedByName?.trim() ||
    notification.payload.sharedByEmail?.trim() ||
    null;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark shared folder notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark shared folder notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="drive_folder_shared" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{t("A Drive folder was shared with you")}</p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {sharedByLabel
            ? t("{sharedBy} shared {folderName} ({time} ago)", {
                sharedBy: sharedByLabel,
                folderName,
                time: formatChatRelative(notification.createdAt),
              })
            : t("{folderName} was shared {time} ago", {
                folderName,
                time: formatChatRelative(notification.createdAt),
              })}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open folder")}
        onNavigate={markRead}
      />
    </li>
  );
}

function SharedThreadNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "chat_session_shared" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const title = stripTrailingSentencePunctuation(
    notification.payload.title || t("Shared thread"),
  );
  const agentName = notification.payload.agentName ?? t("an agent");
  const sharedByLabel =
    notification.payload.sharedByName?.trim() ||
    notification.payload.sharedByEmail?.trim() ||
    null;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark shared thread notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark shared thread notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-violet-500/10 text-violet-700 dark:text-violet-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="chat_session_shared" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {t("A thread was shared with you")}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {sharedByLabel
            ? t("{sharedBy} shared {title} in {agentName} ({time} ago)", {
                sharedBy: sharedByLabel,
                title,
                agentName,
                time: formatChatRelative(notification.createdAt),
              })
            : t("{title} in {agentName} ({time} ago)", {
                title,
                agentName,
                time: formatChatRelative(notification.createdAt),
              })}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open thread")}
        onNavigate={markRead}
      />
    </li>
  );
}

/**
 * A person was given a task (`task_mentioned`), or a task they asked for was
 * finished (`task_completed`). Both open the task.
 */
function TaskMentionNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "task_mentioned" | "task_completed" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const title = stripTrailingSentencePunctuation(notification.payload.ticketTitle || t("Task"));
  const completed = notification.kind === "task_completed";
  const byLabel =
    notification.kind === "task_completed"
      ? notification.payload.completedByName?.trim() || notification.payload.completedByEmail?.trim() || null
      : notification.payload.mentionedByName?.trim() || notification.payload.mentionedByEmail?.trim() || null;
  const time = formatChatRelative(notification.createdAt);

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark task mention notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark task mention notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind={notification.kind} className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {completed ? t("A task you asked for is done") : t("You were given a task")}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {completed
            ? byLabel
              ? t("{name} finished {title} ({time} ago)", { name: byLabel, title, time })
              : t("{title} is done ({time} ago)", { title, time })
            : byLabel
              ? t("{name} gave you the task {title} ({time} ago)", { name: byLabel, title, time })
              : t("You were given the task {title} ({time} ago)", { title, time })}
        </p>
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open task")}
        onNavigate={markRead}
      />
    </li>
  );
}

function TaskCommentNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "task_comment_created" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const title = stripTrailingSentencePunctuation(notification.payload.ticketTitle || t("Task"));
  const commenter =
    notification.payload.agentName?.trim() ||
    notification.payload.authorUserName?.trim() ||
    notification.payload.authorUserEmail?.trim() ||
    t("Someone");
  // The body arrives as Markdown; a one-line preview shows its prose, not
  // its link targets (the row is already a link to the thing).
  const rawPreview = notification.payload.preview?.trim() ?? "";
  // A ticket's comments are a discussion channel now, so the card distinguishes
  // being addressed from a thread reply, the same way the project one does.
  const mentioned = notification.payload.mentioned === true;
  const answered = notification.payload.answered === true;
  const isReply = Boolean(notification.payload.parentId);

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark task comment notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark task comment notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-violet-500/10 text-violet-700 dark:text-violet-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="task_comment_created" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {answered
              ? t("{commenter} replied to you on a task", { commenter })
              : mentioned
                ? t("{commenter} mentioned you on a task", { commenter })
                : isReply
                  ? t("{commenter} replied on a task", { commenter })
                  : t("{commenter} commented on a task", { commenter })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <ReplyContextLine replyTo={notification.subjectDeleted ? null : notification.payload.replyTo} />
        <DiscussionNotificationPreview
          title={title}
          rawPreview={rawPreview}
          createdAt={notification.createdAt}
          subjectDeleted={notification.subjectDeleted}
        />
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open task")}
        onNavigate={markRead}
      />
    </li>
  );
}

function ProjectCommentNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "project_comment_created" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const projectName = notification.payload.projectName || t("Project");
  const commenter =
    notification.payload.agentName?.trim() ||
    notification.payload.authorUserName?.trim() ||
    notification.payload.authorUserEmail?.trim() ||
    t("Someone");
  const isReply = Boolean(notification.payload.parentId);
  // The body arrives as Markdown; a one-line preview shows its prose, not
  // its link targets (the row is already a link to the thing).
  const rawPreview = notification.payload.preview?.trim() ?? "";
  // Where it happened: the artifact's name for artifact channels, the project
  // name for the project channel.
  const anchorName = notification.payload.anchorName?.trim() || null;
  const place = anchorName ?? projectName;
  const mentioned = notification.payload.mentioned === true;
  const answered = notification.payload.answered === true;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark project comment notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark project comment notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-violet-500/10 text-violet-700 dark:text-violet-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="project_comment_created" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {answered
              ? t("{commenter} replied to you in {projectName}", { commenter, projectName: place })
              : mentioned
                ? t("{commenter} mentioned you in {projectName}", { commenter, projectName: place })
                : isReply
                  ? t("{commenter} replied in {projectName}", { commenter, projectName: place })
                  : t("{commenter} commented in {projectName}", { commenter, projectName: place })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <ReplyContextLine replyTo={notification.subjectDeleted ? null : notification.payload.replyTo} />
        <DiscussionNotificationPreview
          title={projectName}
          rawPreview={rawPreview}
          createdAt={notification.createdAt}
          subjectDeleted={notification.subjectDeleted}
        />
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open discussion")}
        onNavigate={markRead}
      />
    </li>
  );
}

function FeedMessageNotificationItem({
  notification,
}: {
  notification: Extract<InboxNotification, { kind: "feed_message_created" }>;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [markingRead, setMarkingRead] = React.useState(false);
  const isUnread = !notification.readAt;
  const channelName = notification.payload.channelName || t("Feed");
  const commenter =
    notification.payload.agentName?.trim() ||
    notification.payload.authorUserName?.trim() ||
    notification.payload.authorUserEmail?.trim() ||
    t("Someone");
  const isReply = Boolean(notification.payload.parentId);
  const rawPreview = notification.payload.preview?.trim() ?? "";
  // Where it happened: the group by its name, `#`-prefixed the way its
  // composer is — never the slug, which keeps only ASCII and turns
  // 「群组2 仅成员」 into `#2`.
  const place = `#${channelName}`;
  const mentioned = notification.payload.mentioned === true;
  const answered = notification.payload.answered === true;

  const markRead = React.useCallback(() => {
    if (!isUnread || markingRead) return;
    setMarkingRead(true);
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/inbox/notifications/${encodeURIComponent(notification.id)}/read`,
          {
            method: "POST",
            cache: "no-store",
          },
        );
        if (!res.ok) {
          console.error("[inbox] mark feed message notification read failed", res.status);
        } else {
          window.dispatchEvent(new Event("agent-os:inbox-changed"));
        }
      } catch (err) {
        console.error("[inbox] mark feed message notification read failed", err);
      } finally {
        setMarkingRead(false);
      }
    })();
  }, [apiFetch, isUnread, markingRead, notification.id]);

  return (
    <li className={NOTIFICATION_ROW_CLASS}>
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          isUnread
            ? "bg-violet-500/10 text-violet-700 dark:text-violet-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        <NotificationSourceIcon kind="feed_message_created" className="size-4" />
      </div>
      <div className="relative z-10 min-w-0 flex-1 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">
            {answered
              ? t("{commenter} replied to you in {projectName}", { commenter, projectName: place })
              : mentioned
                ? t("{commenter} mentioned you in {projectName}", { commenter, projectName: place })
                : isReply
                  ? t("{commenter} replied in {projectName}", { commenter, projectName: place })
                  : t("{commenter} commented in {projectName}", { commenter, projectName: place })}
          </p>
          {isUnread ? (
            <Badge variant="secondary" className="text-[10px]">
              {t("New")}
            </Badge>
          ) : null}
        </div>
        <ReplyContextLine replyTo={notification.subjectDeleted ? null : notification.payload.replyTo} />
        <DiscussionNotificationPreview
          title={channelName}
          rawPreview={rawPreview}
          createdAt={notification.createdAt}
          subjectDeleted={notification.subjectDeleted}
        />
      </div>
      <NotificationRowLink
        href={notification.href}
        label={t("Open discussion")}
        onNavigate={markRead}
      />
    </li>
  );
}

function stripTrailingSentencePunctuation(value: string): string {
  return value.trim().replace(/[。.!?！？]+$/u, "");
}

function invitationStatusKey(invitation: PendingWorkspaceInvitation): string {
  if (
    invitation.status === "pending" &&
    new Date(invitation.expiresAt).getTime() <= Date.now()
  ) {
    return "expired";
  }
  return invitation.status;
}

function formatInviteExpiry(iso: string, t: Translator): string {
  const expiresAt = new Date(iso).getTime();
  if (Number.isNaN(expiresAt)) return "";
  const diff = expiresAt - Date.now();
  if (diff <= 0) return t("This invitation is expiring now.");
  const hours = Math.ceil(diff / 3_600_000);
  if (hours < 24) return t("Expires in {count}h.", { count: hours });
  return t("Expires in {count}d.", { count: Math.ceil(hours / 24) });
}
