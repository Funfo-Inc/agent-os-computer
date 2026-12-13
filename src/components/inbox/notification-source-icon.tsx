import { HardDrive, Hash } from "lucide-react";
import type * as React from "react";

import { AgentIcon, HqIcon, ProjectsIcon, TasksIcon } from "@/components/icons/emblems";
import type { InboxNotification } from "@/components/shell/types";

/**
 * The icon a row wears: the icon of the SURFACE it came from, matching the
 * left nav.
 *
 * Rows used to pick an icon per notification kind — a speech bubble here, an
 * at-sign there, a sparkle for specialist updates — so a column of thirteen
 * different glyphs told the reader nothing about where anything happened. The
 * nav's own icons already carry that meaning, and the inbox is a list of
 * things that happened *somewhere*, so scanning it by place is the useful cut.
 *
 * State is carried by colour instead (violet for unread, amber for the two
 * "something went wrong" kinds), which is why swapping the warning triangle
 * out of those rows loses nothing.
 */
const NOTIFICATION_SOURCE_ICON: Record<
  InboxNotification["kind"],
  React.ComponentType<{ className?: string }>
> = {
  // The feed's nav item is `#`, the same handle its channels are named by.
  feed_message_created: Hash,
  project_comment_created: ProjectsIcon,
  task_mentioned: TasksIcon,
  task_completed: TasksIcon,
  task_comment_created: TasksIcon,
  // A shared thread and an interrupted run both live in Agent HQ.
  chat_session_shared: HqIcon,
  agent_run_interrupted: HqIcon,
  agent_question: AgentIcon,
  model_fallback_engaged: AgentIcon,
  line_quota_alert: AgentIcon,
  lark_signin_ended: AgentIcon,
  agent_shared_workspace: AgentIcon,
  agent_introduced: AgentIcon,
  agent_member_granted: AgentIcon,
  agent_cloned: AgentIcon,
  agent_config_edited: AgentIcon,
  agent_owner_changed: AgentIcon,
  agent_deleted: AgentIcon,
  specialist_updated: AgentIcon,
  drive_object_created: HardDrive,
  drive_folder_shared: HardDrive,
};

export function NotificationSourceIcon({
  kind,
  className,
}: {
  kind: InboxNotification["kind"];
  className?: string;
}) {
  const Icon = NOTIFICATION_SOURCE_ICON[kind] ?? Hash;
  return <Icon className={className} />;
}
