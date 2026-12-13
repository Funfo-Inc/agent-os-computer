import type { AgentEditChange } from "@/lib/agents/edit-notification-changes";
import type { DispatchProgress } from "@/lib/chat/dispatch-progress";
import type { ImageMarkupRef } from "@/lib/chat/image-markup";
export type RuntimeAgentRow = {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
  model?: string | null;
  instructions?: string | null;
  tool_names?: string[] | null;
  mcp_client_ids?: string[] | null;
  skill_names?: string[] | null;
  subagent_slugs?: string[] | null;
  /**
   * Admin-agent-generated HTML presentation for the chat page's profile card,
   * rendered in a sandboxed iframe (control-plane only; falls back to
   * description when absent). See docs/plans/agent-profile-html.md.
   */
  profile_html?: string | null;
  skillsFormat?: "xml" | "json" | "markdown" | null;
  status: "provisioning" | "active" | "failed";
  editor_status?: "published" | "archived" | string | null;
  kind?: "standard" | "serverless" | null;
  /** Run-access fields (see src/lib/agents/run-access.ts). */
  run_visibility?: "public" | "private" | null;
  owner_user_id?: string | null;
  cloned_from_agent_id?: string | null;
  /** Blueprint sharing: members may clone this agent while it stays private. */
  cloneable?: boolean | null;
  /** "Share chat history": since when the owner reads other people's chats; null = off. */
  chat_history_shared_at?: string | null;
  /** Specialist provenance (control-plane only) — drives "update available". */
  template_id?: string | null;
  template_version?: string | null;
  /** Computed per caller by GET /api/agents. */
  can_run?: boolean;
  is_owner?: boolean;
  can_edit?: boolean;
  can_change_model?: boolean;
  can_delete?: boolean;
  communicationRules?: string | null;
  systemPrompt?: string | null;
  activeVersionId?: string | null;
  publishedVersionId?: string | null;
  activeVersionNumber?: number | null;
  publishedVersionNumber?: number | null;
  activeVersionCreatedAt?: string | null;
  publishedVersionCreatedAt?: string | null;
};

export type RuntimeAgentVersion = {
  editor?: { kind: "user" | "agent" | "system"; id?: string; name?: string } | null;
  id: string;
  agentId: string;
  versionNumber: number;
  name: string;
  description?: string | null;
  instructions: string;
  model: string;
  tool_names: string[];
  mcp_client_ids: string[];
  skill_names: string[];
  /** Absent on runtimes older than the subagent version round-trip fix. */
  subagent_slugs?: string[];
  skillsFormat?: "xml" | "json" | "markdown";
  changedFields: string[];
  changeMessage?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  isPublished: boolean;
  isActive: boolean;
};

/**
 * `GET /api/agents?view=summary`: the Supabase index only — no runtime
 * fields, no `instructions` / `profile_html`. Enough to list agents.
 */
export type AgentSummariesResponse = {
  agents: RuntimeAgentRow[];
};

/**
 * `GET /api/agents/[agentId]`: one agent's full row — the prompt text and
 * profile card the default list leaves out — plus whether the agent computer
 * answered (otherwise the row is the index's copy).
 */
export type AgentDetailResponse = {
  agent: RuntimeAgentRow;
  runtime: { ok: boolean; asleep: boolean; error: string | null };
};

export type RuntimeAgentsResponse = {
  agents: RuntimeAgentRow[];
  runtime: {
    ok: boolean;
    error: string | null;
    // Runtime is scaled to zero (passive read returned the asleep 503). Not a
    // sync problem — the Supabase mirror is authoritative; suppress warnings.
    asleep: boolean;
    // Slugs that are "published" in the Mastra editor's view. May
    // briefly drift from `mountedSlugs` if the Supabase mirror lags.
    // Every slug the runtime has loaded right now — the "is it live" truth.
    slugs: string[];
    // Slugs the Copilot runtime can actually mount right now (i.e.
    // present in the Supabase `agents` table, which is what
    // `/api/copilotkit/info` reads from). Use this for guards that
    // need to avoid CopilotKit `useAgent` crashes.
    mountedSlugs: string[];
    mismatches: { onlyInSupabase: string[]; onlyInRuntime: string[] };
    // Client-side only, stamped by `carryLiveSlugs`: when the agent computer
    // last answered, and whether `slugs` is that answer carried over a read
    // that failed while it was awake.
    liveAt?: number;
    slugsCarried?: boolean;
  };
  capabilities?: unknown;
};

export type RuntimeChatSessionRow = {
  id: string;
  title: string | null;
  last_message_at: string | null;
  /**
   * `chat_sessions.last_reply_at` — when an agent run for this thread last
   * reached a terminal status. Paired with `has_unread` so the client can
   * tell a stale poll from a genuinely newer reply (`resolveSidebarUnread`).
   */
  last_reply_at?: string | null;
  /**
   * A run finished after the caller last viewed this thread, and nothing is
   * running now — the sidebar's unread dot. Server-computed from
   * `last_reply_at` vs the caller's `chat_session_read_state` row; never true
   * for channel-mirror threads. See `src/lib/chat/unread.ts`.
   */
  has_unread?: boolean;
  pinned_at: string | null;
  created_at: string;
  agent_id: string;
  /**
   * `chat_sessions.user_id` — the original creator of the thread. The
   * server always addresses Mastra memory under this id, regardless of
   * which workspace member is currently viewing/sending into it.
   */
  owner_user_id?: string | null;
  /**
   * Email of the thread owner (`chat_sessions.user_id`), resolved
   * server-side. This is the identity the runtime keys the per-thread
   * workspace folder off of (`users/<sanitized-owner-email>/workspace/...`)
   * for both the owner and any viewer — so the client needs it to build
   * the correct workspace path when previewing a shared thread's files.
   * For owner rows it equals the caller's own email.
   */
  owner_email?: string | null;
  /**
   * `true` when the calling user is the session owner. `false` for
   * shared-with-me threads. Drives the sidebar grouping (Pinned vs
   * Shared vs Recents) and the per-row capability set (only owners see
   * Pin / Rename / Delete / Share).
   */
  is_owner?: boolean;
  /**
   * Set for owner rows that have at least one entry in
   * `chat_session_shares`. The sidebar uses it to render a "shared
   * out" pill on the owner's view so they can tell which of their
   * threads other members can see.
   */
  is_shared?: boolean;
  /**
   * For `is_owner === false` rows, metadata from the caller's
   * `chat_session_shares` grant. Used to show who shared the thread.
   */
  shared_by_user_id?: string | null;
  shared_by_email?: string | null;
  shared_by_name?: string | null;
  shared_at?: string | null;
  /**
   * `chat_sessions.channel_platform` — set on channel-mirror threads (a
   * conversation happening on Lark etc., mirrored into the sidebar).
   * These rows are workspace-visible, have no owner, and are read-only
   * from the web UI.
   */
  channel_platform?: string | null;
  // Mirrors `chat_sessions.delegation` (jsonb). Set on workflow-delegation
  // threads created from `/chat/train-agent`; null on regular DMs. The
  // shape is validated server-side before the column is written, so the
  // client can treat presence of `mode === "workflow_delegation"` as the
  // canonical "this is a training thread" signal.
  delegation: {
    mode?: string;
    target_agent_slugs?: string[];
  } | null;
  agents:
    | {
        id: string;
        slug: string;
        name: string;
        model: string | null;
      }
    | {
        id: string;
        slug: string;
        name: string;
        model: string | null;
      }[]
    | null;
  /**
   * Most-active `background_agent_runs.status` for this session, projected
   * by the GET /api/chat/sessions handler. `null` means the thread has no
   * in-flight run on the control plane right now — anything else is one of
   * the active statuses (`running`, `queued`, `waiting_approval`).
   *
   * This is the cross-tab / cross-device source of truth for the sidebar
   * streaming dot; the in-browser `streamingConversationIds` registry only
   * sees streams initiated from the current tab.
   */
  active_run_status?: ChatSessionActiveRunStatus | null;
};

export type ChatSessionActiveRunStatus =
  | "running"
  | "queued"
  | "waiting_approval";

export type RuntimeChatSessionsResponse = {
  waitingSessions?: Record<string, string> | null;
  activeSessions?: Record<string, string>;
  sessions: RuntimeChatSessionRow[];
  /**
   * True when the server's page was full — i.e. there are more rows
   * to fetch via cursor pagination (`?before=<last_message_at>`).
   * Optional for backwards compatibility with cached responses; treat
   * undefined as `false`.
   */
  hasMore?: boolean;
};

export type PendingApprovalItem = {
  id: string;
  agentId: string | null;
  agentSlug: string | null;
  agentName: string;
  sessionId: string | null;
  runId: string | null;
  toolCallId: string | null;
  kind: string;
  status: string;
  risk: string | null;
  toolName: string;
  args: unknown;
  requester: string | null;
  requestedAt: string;
  decidedAt: string | null;
  expiresAt: string | null;
};

export type PendingApprovalsResponse = {
  approvals: PendingApprovalItem[];
  status?: ApprovalInboxTab;
  page?: number;
  perPage?: number;
  total?: number;
  hasMore?: boolean;
  counts?: Record<ApprovalInboxTab, number>;
};

export type PendingWorkspaceInvitation = {
  id: string;
  tenantId: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  href: string | null;
  tenant: {
    id: string;
    slug: string;
    name: string | null;
  } | null;
};

export type PendingWorkspaceInvitationsResponse = {
  invitations: PendingWorkspaceInvitation[];
};

export type DriveObjectCreatedPayload = {
  driveObjectId: string;
  parentId: string | null;
  filename: string;
  mimeType: string | null;
  agentId: string | null;
  agentSlug: string | null;
  agentName: string | null;
};

export type ChatSessionSharedPayload = {
  sessionId: string;
  title: string | null;
  agentId: string | null;
  agentSlug: string;
  agentName: string | null;
  ownerUserId: string | null;
  sharedBy: string | null;
  sharedByEmail?: string | null;
  sharedByName?: string | null;
};

export type DriveFolderSharedPayload = {
  objectId: string;
  folderName: string;
  ownerUserId: string | null;
  sharedBy: string | null;
  sharedByEmail?: string | null;
  sharedByName?: string | null;
};

export type TaskMentionPayload = {
  ticketId: string;
  ticketTitle: string;
  projectId: string | null;
  mentionedBy: string | null;
  mentionedByEmail?: string | null;
  mentionedByName?: string | null;
};

/** `task_completed`: the person a task was given to marked it done. */
export type TaskCompletedPayload = {
  ticketId: string;
  ticketTitle: string;
  projectId: string | null;
  completedBy: string | null;
  completedByEmail?: string | null;
  completedByName?: string | null;
};

/**
 * The message a discussion notification answers — the request an agent's reply
 * answers, or the first message of the thread a reply lands in — as the inbox
 * row quotes it.
 */
export type InboxReplyContext = {
  authorName: string | null;
  /** The recipient wrote it. */
  isYou: boolean;
  preview: string;
};

export type TaskCommentCreatedPayload = {
  ticketId: string;
  ticketTitle: string;
  projectId: string | null;
  commentId: string | null;
  /** null on top-level messages; the parent comment id on thread replies. */
  parentId?: string | null;
  /** True when this recipient was `@`-mentioned rather than merely subscribed. */
  mentioned?: boolean;
  preview: string | null;
  authorUserId: string | null;
  authorUserEmail?: string | null;
  authorUserName?: string | null;
  agentId: string | null;
  agentSlug?: string | null;
  agentName?: string | null;
  /** True when the message is an agent's reply to this recipient's own request. */
  answered?: boolean;
  /**
   * Set when the message is the line a finished run left on the task, not
   * something anyone typed (`reconcileTaskTicketRun`).
   */
  runStatus?: "succeeded" | "failed" | "cancelled" | null;
  /**
   * That run's chat thread. The Inbox API sends it only to the person the
   * thread belongs to, and only while the thread exists: with it the
   * notification opens the thread, without it the task.
   */
  runSessionId?: string | null;
  replyTo?: InboxReplyContext | null;
};

export type ProjectCommentCreatedPayload = {
  projectId: string;
  projectName: string;
  /**
   * The project channel's anchor row (the default topic) for a message that
   * isn't on an artifact; null on pre-topics rows. Storage only — the inbox
   * names the project and deep-links to the Overview's dock.
   */
  topicId?: string | null;
  /** Artifact-channel anchor (table/table_row/page/app); null on topics. */
  anchorKind?: string | null;
  /** Which artifact: with `anchorKind`, what the Inbox opens the discussion by. */
  anchorRef?: string | null;
  anchorName?: string | null;
  /** True when this recipient was `@`-mentioned rather than merely subscribed. */
  mentioned?: boolean;
  commentId: string | null;
  /** null on top-level comments; the parent comment id on replies. */
  parentId: string | null;
  preview: string | null;
  authorUserId: string | null;
  authorUserEmail?: string | null;
  authorUserName?: string | null;
  agentId: string | null;
  agentSlug?: string | null;
  agentName?: string | null;
  /** True when the message is an agent's reply to this recipient's own request. */
  answered?: boolean;
  replyTo?: InboxReplyContext | null;
};

export type FeedMessageCreatedPayload = {
  channelId: string;
  channelSlug?: string | null;
  channelName: string;
  /** True when this recipient was `@`-mentioned (or `@everyone`-broadcast). */
  mentioned?: boolean;
  messageId: string | null;
  /** null on top-level messages; the parent message id on replies. */
  parentId: string | null;
  preview: string | null;
  authorUserId: string | null;
  authorUserEmail?: string | null;
  authorUserName?: string | null;
  agentId: string | null;
  agentSlug?: string | null;
  agentName?: string | null;
  /** True when the message is an agent's reply to this recipient's own request. */
  answered?: boolean;
  replyTo?: InboxReplyContext | null;
};

/** Shared by the four agent-sharing kinds; `actor` = sharer or cloner. */
export type AgentShareNotificationPayload = {
  agentId: string;
  agentSlug: string;
  agentName: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorName: string | null;
  /** agent_config_edited only: what the edit changed, when it is known. */
  changes?: AgentEditChange[];
};

export type AgentShareNotificationKind =
  | "agent_shared_workspace"
  | "agent_introduced"
  | "agent_member_granted"
  | "agent_cloned"
  // Not sharing — someone else acting on an agent you own. Same payload and
  // card shape, so they ride the same branch.
  | "agent_config_edited"
  | "agent_owner_changed"
  | "agent_deleted";

/** An ask_user question from an agent; status/answer re-hydrate live. */
export type AgentQuestionNotificationPayload = {
  questionId: string;
  sessionId: string;
  agentSlug: string;
  agentName: string;
  preview: string;
  status: string;
  answerSummary: string | null;
};

/** Auto-update receipt: a specialist instance moved to a new template version. */
export type SpecialistUpdatedPayload = {
  agentSlug: string;
  agentName: string;
  templateId: string;
  fromVersion: string | null;
  toVersion: string;
  summary: string | null;
};

/**
 * A `codex/*` agent's call failed over to the workspace's usage-limit fallback
 * model — the ChatGPT subscription is out of quota and calls have moved onto
 * the workspace's own API key.
 */
export type ModelFallbackEngagedPayload = {
  agentSlug: string;
  agentName: string;
  /** The `codex/*` model the agent is configured with; null on older rows. */
  primaryModel: string | null;
  fallbackModel: string;
};

/**
 * An agent's LINE Official Account is at 80% of its monthly message allowance
 * (`low`) or used all of it (`out`), after which pushes fail and people who
 * write in hear nothing back.
 */
export type LineQuotaAlertNotificationPayload = {
  agentSlug: string;
  agentName: string;
  level: "low" | "out";
  limit: number | null;
  used: number | null;
};

/**
 * A person's own Lark sign-in on an agent ended without anyone choosing it:
 * Lark ended it after 7 days without use (`expired`), or lark-cli removed it
 * when Lark refused to renew it (`removed`). The agent's commands as that
 * person fail until they sign it in again.
 */
export type LarkSignInEndedNotificationPayload = {
  agentSlug: string;
  agentName: string;
  /** The person who was signed in; empty when Lark gave no name. */
  userName: string;
  reason: "expired" | "removed";
};

/**
 * A run that died with the agent computer rather than with an error the agent
 * could report. The server process restarted mid-run (an OOM kill is the usual
 * cause) and boot crash-recovery orphaned it, so the turn produced no reply and
 * was never written to the thread — this notification is the only trace.
 */
export type AgentRunInterruptedPayload = {
  runId: string;
  /** Null for runs with no chat thread (agent-to-agent delegation). */
  sessionId: string | null;
  agentId: string | null;
  /** Null when the agent was deleted between the crash and the read. */
  agentName: string | null;
  agentSlug: string | null;
  threadTitle: string | null;
};

export type InboxNotification = {
  id: string;
  kind:
    | "drive_object_created"
    | "drive_folder_shared"
    | "chat_session_shared"
    | "task_mentioned"
    | "task_completed"
    | "task_comment_created"
    | "project_comment_created"
    | "feed_message_created"
    | "specialist_updated"
    | "agent_question"
    | "model_fallback_engaged"
    | "agent_run_interrupted"
    | "line_quota_alert"
    | "lark_signin_ended"
    | AgentShareNotificationKind;
  createdAt: string;
  readAt: string | null;
  href: string;
} & (
  | {
      kind: "drive_object_created";
      payload: DriveObjectCreatedPayload;
    }
  | {
      kind: "drive_folder_shared";
      payload: DriveFolderSharedPayload;
    }
  | {
      kind: "chat_session_shared";
      payload: ChatSessionSharedPayload;
    }
  | {
      kind: "task_mentioned";
      payload: TaskMentionPayload;
    }
  | {
      kind: "task_comment_created";
      /**
       * The message this notification announced has since been deleted. The
       * row is kept — its email was already delivered — but it carries no
       * preview and links to the container, not to the message.
       */
      subjectDeleted: boolean;
      payload: TaskCommentCreatedPayload;
    }
  | {
      kind: "project_comment_created";
      /**
       * The message this notification announced has since been deleted. The
       * row is kept — its email was already delivered — but it carries no
       * preview and links to the container, not to the message.
       */
      subjectDeleted: boolean;
      payload: ProjectCommentCreatedPayload;
    }
  | {
      kind: "feed_message_created";
      /**
       * The message this notification announced has since been deleted. The
       * row is kept — its email was already delivered — but it carries no
       * preview and links to the container, not to the message.
       */
      subjectDeleted: boolean;
      payload: FeedMessageCreatedPayload;
    }
  | {
      kind: AgentShareNotificationKind;
      payload: AgentShareNotificationPayload;
    }
  | {
      kind: "specialist_updated";
      payload: SpecialistUpdatedPayload;
    }
  | {
      kind: "agent_question";
      payload: AgentQuestionNotificationPayload;
    }
  | {
      kind: "model_fallback_engaged";
      payload: ModelFallbackEngagedPayload;
    }
  | {
      kind: "agent_run_interrupted";
      payload: AgentRunInterruptedPayload;
    }
  | {
      kind: "line_quota_alert";
      payload: LineQuotaAlertNotificationPayload;
    }
  | {
      kind: "lark_signin_ended";
      payload: LarkSignInEndedNotificationPayload;
    }
  | {
      kind: "task_completed";
      payload: TaskCompletedPayload;
    }
);

export type InboxNotificationsResponse = {
  notifications: InboxNotification[];
  /** More pages exist past this one. */
  has_more?: boolean;
  /** Cursor for the next page (`<created_at>|<id>`). */
  next_before?: string | null;
  /**
   * Exact unread total for this workspace — NOT "unread in this page". Only
   * the shell's sidebar badge reads it, and a badge that counts the loaded rows
   * lies the moment someone falls behind. Null on pages past the first: a
   * "load more" doesn't change it.
   */
  unread_count?: number | null;
  /** The server's clock when it answered (ISO), which `createdAt` is read by. */
  server_time?: string;
};

export type ApprovalInboxTab = "pending" | "approved" | "denied" | "all";
export type InboxMetricsRange = "1h" | "24h" | "7d" | "30d";

export type InboxMetricSummary = {
  value: number;
  previousValue: number | null;
  changePercent: number | null;
};

export type InboxTraceGroup = {
  slug: string | null;
  name: string;
  completed: number;
  errors: number;
  running: number;
  total: number;
};

export type InboxTokenUsageAgent = {
  slug: string | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number | null;
  costUnit: string | null;
};

export type InboxObservabilityResponse = {
  range: InboxMetricsRange;
  rangeLabel: string;
  start: string;
  end: string;
  // Set (alone) when the runtime is scaled to zero: the passive observability
  // read returned the asleep 503, so the metric fields below are absent and the
  // panel renders a calm hint instead of reading them.
  asleep?: boolean;
  summary: {
    totalAgentRuns: InboxMetricSummary;
    totalTokens: InboxMetricSummary;
    runtimeRuns: number;
  };
  traceVolume: {
    byAgentAvailable: boolean;
    totalRuns: number;
    agents: InboxTraceGroup[];
    tools: InboxTraceGroup[];
  };
  tokenUsage: {
    totalTokens: number;
    estimatedCost: number | null;
    costUnit: string | null;
    agents: InboxTokenUsageAgent[];
  };
  // Control-plane truth (background_agent_runs), present even when the runtime
  // is asleep — covers failures the trace lane can't see (abnormal deaths
  // leave the root span "running" or produce no trace at all).
  // `failed` counts failed background runs (the agent's Run history lists
  // them); `failedChats` counts failed chat turns, which only their chat shows.
  backgroundRuns: {
    total: number;
    failed: number;
    failedChats: number;
    agents: {
      name: string;
      slug: string | null;
      total: number;
      failed: number;
      failedChats: number;
      /** The newest failed chat turn's chat, only when it is the viewer's own. */
      failedChatSessionId: string | null;
    }[];
  };
  updatedAt: string;
};

export type WorkspaceUsageAgent = {
  name: string;
  /** Stable runtime agent ID; null only for unattributed historical usage. */
  slug: string | null;
  ownerUserId: string | null;
  /** False when the directory no longer contains this agent. */
  ownerResolved: boolean;
  /** The agent's model as configured now, not the model(s) the range's tokens
   *  were spent on. Null for unattributed or deleted agents. */
  model: string | null;
  isCodex: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number | null;
  costUnit: string | null;
};

export type WorkspaceUsageResponse = {
  range: InboxMetricsRange;
  rangeLabel: string;
  grandTotalTokens: number;
  codexTotalTokens: number;
  // `asleep` set means the runtime is scaled to zero: the passive metrics read
  // declined to wake it, so the totals are zeros — not real data. A failed
  // (non-asleep) runtime read is an HTTP error instead, so it can be retried.
  runtime: {
    asleep: boolean;
    totalTokens: number;
    estimatedCost: number | null;
    costUnit: string | null;
  };
  agents: WorkspaceUsageAgent[];
  updatedAt: string;
};

export type AuditTraceRow = {
  id: string;
  traceId: string;
  spanId: string;
  date: string;
  time: string;
  input: string;
  name: string;
  spanType: string | null;
  entity: string;
  status: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  userId: string | null;
  userEmail: string | null;
  userLabel: string;
  sessionId: string | null;
  /** Someone else's conversation: listed without its content. */
  private?: boolean;
};

export type AuditTraceDetailSpan = {
  id: string;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  spanType: string | null;
  isEvent: boolean;
  entity: string;
  status: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  input: string;
  output: string;
  error: string;
  attributes: string;
  metadata: string;
  userId: string | null;
  userEmail: string | null;
  userLabel: string;
  sessionId: string | null;
  private?: boolean;
};

export type AuditTraceDetailResponse = {
  traceId: string;
  spans: AuditTraceDetailSpan[];
};

/** Trace status the Traces page can filter to; "all" = no filter. */
export type AuditTraceStatusFilter = "all" | "success" | "error" | "running";

export type AuditTracesResponse = {
  range: InboxMetricsRange;
  rangeLabel: string;
  status: AuditTraceStatusFilter;
  page: number;
  perPage: number | false;
  total: number;
  hasMore: boolean;
  /** Number of pages, for the numbered pager. */
  pageCount?: number;
  traces: AuditTraceRow[];
};

/** Bounds of the span archive (Parquet partitions on R2); null = nothing archived yet. */
export type AuditArchiveRangeResponse = {
  minDay: string | null;
  maxDay: string | null;
  partitionDays: number;
  /** The workspace's hot-store window, in days. */
  retentionDays: number;
  /** Oldest day trace history exists for, across both stores. */
  earliestDay: string;
};

/** Date-lane traces — same rows as live, over archived and hot days. */
export type AuditArchiveTracesResponse = {
  start: string;
  end: string;
  status: AuditTraceStatusFilter;
  page: number;
  perPage: number;
  total: number;
  hasMore: boolean;
  /** Number of pages (the stitched hot + archive pager can end a hot page short). */
  pageCount?: number;
  traces: AuditTraceRow[];
};

export type RuntimeAgentsState = {
  loading: boolean;
  error: string | null;
  agents: RuntimeAgentRow[];
  runtimeOk: boolean;
  runtimeError: string | null;
  /** Runtime scaled to zero — read returned the asleep 503, not a sync error. */
  runtimeAsleep: boolean;
  runtimeSlugs: string[];
  mountedSlugs: string[];
  mismatches: { onlyInSupabase: string[]; onlyInRuntime: string[] };
  capabilities: unknown;
};

export type AgentOsApprovalEvent = {
  approvalId: string;
  runId: string;
  toolCallId: string;
  toolName: string;
  kind: "tool-call-approval" | "tool-call-suspended";
  args: unknown;
  /** Present when the approval already carries a stored decision. */
  decision?: "approve" | "reject";
};

export type MastraToolEvent =
  | {
      kind: "start";
      toolCallId: string;
      name: string;
      input?: unknown;
      inputDelta?: string;
    }
  | {
      kind: "args";
      toolCallId: string;
      input?: unknown;
      inputDelta?: string;
    }
  | {
      kind: "result";
      toolCallId: string;
      output?: unknown;
      error?: string;
    }
  | {
      kind: "end";
      toolCallId: string;
    }
  | {
      /**
       * A live update from inside a still-running tool — today only
       * `agent_run`, reporting the teammate it dispatched and the step that
       * teammate just started. Emitted by the runtime through Mastra's tool
       * `writer`, which stamps the chunk with the PARENT's `toolCallId`, so
       * it lands on the card that is already on screen.
       *
       * Explicitly NOT a `result`: the tool is still running, and treating it
       * as one would settle the card on a progress note.
       */
      kind: "progress";
      progress?: DispatchProgress;
      toolCallId: string;
      dispatchId: string;
      agent: string | null;
      /** Raw tool id the teammate just called; null on the opening update. */
      step: string | null;
      stepIndex: number;
      /**
       * Chip-worthy subset of the step's args (path, query, slug, …) — the
       * runtime allowlists and truncates before emitting, never the full arg
       * blob. Null on the opening update and from older runtimes.
       */
      stepArgs: Record<string, unknown> | null;
      /**
       * "queued" while the teammate waits for a slot in the runtime's
       * dispatch pool, "running" once admitted; null from runtimes older
       * than 0.127.0.
       */
      phase: "queued" | "running" | null;
      /** 1-based place in the pool's line on a queued update; null otherwise. */
      queuePosition: number | null;
    };

/**
 * Parsed `reasoning-*` stream frame. `delta` carries text only when the
 * provider streams a reasoning/summary body (Anthropic extended thinking,
 * verified-OpenAI summaries); `start`/`end` bracket the silent thinking
 * window even when no text is sent.
 */
export type MastraReasoningEvent =
  | { kind: "start" }
  | { kind: "delta"; text: string }
  | { kind: "end" };


export type AgentStatus = "running" | "suspended" | "starting";
/** `published` = live; `archived` = unloaded. There is no draft state. */
export type AgentPublishStatus = "published" | "archived";

export type Agent = {
  id: string;
  name: string;
  handle: string;
  status: AgentStatus;
  description?: string | null;
  /** Specialist provenance — wins over slug inference for template lookups
   * (an agent converted to another template keeps its slug). */
  templateId?: string | null;
  /** Admin-agent-generated HTML presentation (sandboxed-iframe only; see
   * docs/plans/agent-profile-html.md). */
  profileHtml?: string | null;
  instructions?: string | null;
  communicationRules?: string | null;
  systemPrompt?: string | null;
  runtimeLive?: boolean;
  publishStatus?: AgentPublishStatus;
  activeVersionId?: string | null;
  publishedVersionId?: string | null;
  activeVersionNumber?: number | null;
  publishedVersionNumber?: number | null;
  activeVersionCreatedAt?: string | null;
  publishedVersionCreatedAt?: string | null;
  toolNames?: string[];
  mcpClientIds?: string[];
  skillNames?: string[];
  subagentSlugs?: string[];
  skillsFormat?: "xml" | "json" | "markdown";
  /** Execution lane: 'serverless' agents run on the External (off-runtime) lane. */
  kind?: "standard" | "serverless";
  /** Run access: who in the workspace may chat with this agent. */
  runVisibility?: "public" | "private";
  /** Whether the current caller may run (chat with) this agent. */
  canRun?: boolean;
  /** Whether the current caller owns this agent. */
  isOwner?: boolean;
  /**
   * Whether the current caller may edit this agent's config. Server-computed
   * (owner/collaborators; workspace admins only for workspace-shared agents) —
   * the detail page renders read-only when false.
   */
  canEdit?: boolean;
  /**
   * Whether the current caller may change just this agent's model —
   * `canEdit`, or any agent computer owner/admin (the LLM tab stays editable
   * for them on an otherwise read-only agent).
   */
  canChangeModel?: boolean;
  /** Whether the current caller may delete this agent (owner or workspace admin). */
  canDelete?: boolean;
  /**
   * The human (auth user id) this agent belongs to, or `null` if not yet
   * backfilled. Used by the org chart to group agents under their member.
   */
  ownerUserId?: string | null;
  /** Source agent id when this agent was cloned from another (provenance). */
  clonedFromAgentId?: string | null;
  /** Blueprint sharing: members may clone this agent while it stays private. */
  cloneable?: boolean;
  /**
   * "Share chat history": since when this agent's owner can read the chats
   * other people start with it; null = off (src/lib/chat/history-sharing.ts).
   */
  chatHistorySharedAt?: string | null;
  /**
   * The Supabase `agents.id` uuid. `id` above is the slug (the runtime
   * identity); this is the DB row id that `clonedFromAgentId` points at, so
   * clients can resolve clone lineage between fleet agents.
   */
  dbId?: string | null;
  resumeLatencyMs: number;
  storageUsedGb: number;
  storageCapGb: number;
  burnPerHour: number;
  costPerRun: number;
  llmProvider: string;
  channels: string[];
  skills: number;
};

export type ChatOrigin = "native" | "Slack" | "Email" | "Teams";
export type InboxPriority = "normal" | "high" | "urgent";
export type ChatPriority = InboxPriority;

export type InboxMessage = {
  id: string;
  author: string;
  role: "human" | "agent" | "system";
  time: string;
  body: string;
};

// `status` tracks the lifecycle for streaming agent bubbles produced
// by the runtime chat path. Pre-seeded mock messages
// leave it `undefined` and render as plain text.
//
// `runId` correlates a streaming bubble with the `agent` events the
// gateway pushes back. `toolCall` and `approval` discriminate the
// inline blocks rendered alongside text bubbles (see ChatToolCallBlock
// / ChatApprovalBlock below).
export type ChatMessage = InboxMessage & {
  /** ISO timestamp from hydration; used to sort the transcript chronologically. */
  createdAt?: string;
  status?: "streaming" | "complete" | "error" | "cancelled";
  runId?: string;
  senderUserId?: string | null;
  senderLabel?: string | null;
  senderAvatarUrl?: string | null;
  senderIsOwner?: boolean | null;
  /**
   * On a user message: how long the run answering it took, from the send to
   * the end of the answer. Hydration reads it off the run row; a send in this
   * tab stamps it when its stream ends. Shown on the turn's folded activity.
   */
  runDurationMs?: number | null;
  /**
   * On a user message that joined a reply already running (a steer) instead
   * of starting a turn of its own: the id the message is stored under on the
   * agent computer. Set by the run fold on the row it draws when the agent
   * reads the message, and by hydration on the stored copy, so the two can
   * be told to be the same message. Such a row sits INSIDE a turn; it never
   * starts one.
   */
  steerId?: string;
  toolCall?: ChatToolCall;
  approval?: ChatApproval;
  /**
   * Model "thinking" for this turn, derived from the provider's
   * `reasoning-start`/`reasoning-delta`/`reasoning-end` stream frames.
   * `active` is true while the model is mid-reasoning (between start and
   * end) — the UI shows a "Thinking…" indicator. `text` holds the
   * reasoning/summary text when the provider streams it (Anthropic
   * extended thinking; verified-OpenAI reasoning summaries). OpenAI orgs
   * that aren't ID-verified emit start/end markers with no text, so the
   * indicator shows without an expandable body.
   */
  reasoning?: ChatReasoning;
  /**
   * Files the user attached when sending this message — already uploaded
   * to Drive at <user email>/Chat uploads/. Rendered as inline chips
   * inside the user bubble (see toCopilotMessages). The signed
   * `downloadUrl` returned at upload time is short-lived; on the wire
   * we forward the `driveObjectId` and the server re-mints a fresh URL
   * each turn.
   */
  attachments?: ChatMessageAttachment[];
};

export type ChatMessageAttachment = {
  /** Client-only identity retained when editing a queued composer message. */
  composerId?: string;
  driveObjectId: string;
  filename: string;
  mimeType: string;
  sizeBytes?: number | null;
  /**
   * Most recent signed download URL. Set immediately after upload so the
   * message bubble can render a working preview/link. Treat as
   * presentation-only — the server re-validates by id on every send.
   */
  downloadUrl?: string;
  /**
   * Set on a picture the person drew on in chat: where its clean original
   * and its marks-only overlay are. Client-only; the composer turns it into
   * the message's hidden `<image-markup>` block (`@/lib/chat/image-markup`).
   */
  markup?: ImageMarkupRef;
};

export type ChatToolCall = {
  toolCallId: string;
  name: string;
  status: "running" | "ok" | "err";
  input?: unknown;
  output?: unknown;
  error?: string;
  /** Live state of an `agent_run` dispatch while it is still running. */
  dispatch?: ChatToolDispatch;
};

/**
 * What a running `agent_run` is doing right now, folded from the progress
 * chunks its runtime tool streams (see the `progress` variant of
 * `MastraToolEvent`).
 *
 * `id` is the cancel handle: the runtime holds the dispatch's AbortController
 * under it, so stopping this one teammate never touches the turn that asked
 * for the work.
 */
export type ChatToolDispatch = {
  /** Persistable activity snapshot (agent computers 0.190.0+). */
  progress?: DispatchProgress;
  id: string;
  agent: string | null;
  /** Raw tool id the teammate just started; null before its first step. */
  step: string | null;
  stepIndex: number;
  /** Allowlisted subset of the step's args, for the progress chip's detail. */
  stepArgs: Record<string, unknown> | null;
  /**
   * "queued" while the teammate waits for a slot in the runtime's dispatch
   * pool, "running" once it has one; null from runtimes older than 0.127.0,
   * which the card reads as running.
   */
  phase?: "queued" | "running" | null;
  /** 1-based place in the pool's line while queued; null otherwise. */
  queuePosition?: number | null;
};

export type ChatReasoning = {
  /** Accumulated reasoning/summary text (empty when the provider only emits markers). */
  text: string;
  /** True between `reasoning-start` and `reasoning-end` — drives the live "Thinking…" pill. */
  active: boolean;
  /** Wall-clock start of the open thinking window (live-stream only). */
  startedAt?: number;
  /** Total thinking time across the turn's windows — shown as "Thought for Ns". */
  durationMs?: number;
};

export type ChatApproval = {
  /**
   * Supabase `pending_approvals.id` — used as the URL path for the
   * resolve endpoint (`/api/approvals/:approvalId/resolve`) so the row
   * can be flipped to approved/denied for audit + idempotency.
   * Captured from the synthetic `funfo-approval` SSE event emitted by
   * `/api/chat` when the runtime suspends the run for human review.
   */
  approvalId?: string;
  /**
   * Mastra runtime run id. Sent in the resolve POST body so the
   * BFF can call Mastra's `/resume` without re-reading the approval row.
   */
  runId?: string;
  toolCallId: string;
  name: string;
  input?: unknown;
  // undefined → still pending an operator decision.
  decision?: "approve" | "reject";
};

export type ChatConversation = {
  id: string;
  kind: "dm" | "group";
  origin: ChatOrigin;
  title: string;
  preview: string;
  participants: string[];
  agents: string[];
  /**
   * Slug of the live Mastra runtime agent this conversation routes to.
   * Set when the conversation is bound to a real agent in the tenant's
   * agent computer (one per Supabase `public.agents` row). Used to populate
   * `agentId` on `/api/chat` requests and to gate runtime behaviour.
   */
  runtimeAgentSlug?: string;
  /** Supabase public.agents id for assignment and scheduling. */
  runtimeAgentId?: string;
  /** Optional model string for display in the chat header. */
  runtimeAgentModel?: string;
  runtimeAgentToolNames?: string[];
  runtimeAgentMcpClientIds?: string[];
  runtimeAgentSkillNames?: string[];
  /**
   * Agent run-access fields carried from the agent's `/api/agents` row onto
   * the synthetic `cv_agent_<slug>` placeholder. The sidebar uses these to
   * scope the "Agent Members" list to the current user's own agents plus
   * shared ones — see `isVisibleTeamAgent` in `lib/agents/display-order`.
   * Distinct from `isOwner`/`ownerUserId` below, which describe the chat
   * thread's owner, not the agent's.
   */
  agentIsOwner?: boolean;
  agentOwnerUserId?: string | null;
  agentRunVisibility?: "public" | "private" | "admins" | null;
  agentCanRun?: boolean;
  /**
   * `true` once a `chat_sessions` row backed by this conversation's
   * `id` exists on the server (and by extension a Mastra memory thread
   * keyed by the same UUID). The id IS the session id — there is no
   * separate `runtimeSessionId` anymore; the client mints a UUIDv4 up
   * front via `newThreadId()` and the server probes for that id on
   * every send.
   *
   * Local-only threads ("Start chat" was clicked but no message has
   * been sent yet) carry `persisted: false`, which gates message
   * hydration and the DELETE call in the delete-thread handler — there
   * is no server row to hit.
   */
  persisted?: boolean;
  /**
   * `true` on a row the client materialized purely off a `?thread=<id>` URL
   * it had no session for — a pasted/shared link, a bookmark, or a
   * back-nav into a dropped local thread. Indistinguishable from a
   * brand-new local thread by shape alone (both are `persisted: false`
   * with an id the sidebar index doesn't list), which is why the flag
   * exists: only these rows get probed against the server, so a shared
   * link the caller can't open resolves to `accessDenied` instead of
   * masquerading as a writable draft.
   */
  fromDeepLink?: boolean;
  /**
   * `true` when the server answered 403 for this thread: it exists in the
   * workspace but was never shared with the caller. The detail panel
   * renders a "not shared with you" notice and swaps the composer out for
   * one, rather than letting a send fail against the API.
   */
  accessDenied?: boolean;
  /** Local grouping key so multiple threads can belong to the same agent. */
  threadAgentSlug?: string;
  updatedAt: string;
  /**
   * Raw `chat_sessions.last_message_at` (falling back to `created_at`) as a
   * sortable ISO string. `updatedAt` above is a human-facing relative label
   * ("2h", "now") that can't be ordered; this is the unformatted value used
   * to rank agents by recency in the sidebar. Undefined on synthetic
   * `cv_agent_<slug>` placeholders that have no backing session yet.
   */
  lastMessageAt?: string | null;
  /**
   * `chat_sessions.created_at`: when the chat started. Undefined until a
   * session row exists. Decides whether the agent's "Share chat history"
   * switch covers this chat (src/lib/chat/history-sharing.ts) — only chats
   * that start after it went on are covered.
   */
  createdAt?: string | null;
  /**
   * The sidebar's unread dot: a run finished after this user last viewed the
   * thread. Projected from `RuntimeChatSessionRow.has_unread` by the sessions
   * poll and cleared by `useThreadReadMarker` when the thread is on screen.
   */
  unread: boolean;
  /**
   * `last_read_at` the most recent mark-read call returned for this thread
   * (server clock). Lets the sessions merge ignore a poll response that was
   * already in flight when the thread was marked read, instead of flashing
   * the dot back on for a cycle — see `resolveSidebarUnread`.
   */
  locallyReadAt?: string | null;
  mention: boolean;
  needsApproval: boolean;
  saved: boolean;
  priority: ChatPriority;
  approvalId?: string;
  /**
   * Server-side run lifecycle from `background_agent_runs` for this
   * session, projected by GET /api/chat/sessions. Combined with the
   * in-browser `streamingConversationIds` registry to drive the sidebar
   * dot — server status catches streams started in other tabs/devices,
   * the registry catches local cancel-target.
   */
  serverRunStatus?: ChatSessionActiveRunStatus | null;
  /**
   * Mirrors `RuntimeChatSessionRow.is_owner`. `true` when the calling
   * user is the session creator (`chat_sessions.user_id`); `false` for
   * threads that another workspace member has shared with the caller.
   * Defaults to `true` for locally-minted (not-yet-persisted) threads
   * since the creator is always the local user.
   */
  isOwner?: boolean;
  /**
   * Mirrors `RuntimeChatSessionRow.is_shared`. Only meaningful when
   * `isOwner === true` — indicates the owner has shared this thread
   * with at least one other workspace member. Drives the "shared out"
   * pill in the sidebar.
   */
  isShared?: boolean;
  /**
   * Another person's chat with an agent the caller owns, readable because
   * the agent's "Share chat history" switch covers it
   * (src/lib/chat/history-sharing.ts). Listed in the chat page's Recents
   * beside the caller's own threads. Read-only: the transcript loads with
   * `history=1`, the composer is replaced by a notice, and nothing that
   * sends, attaches to a live run or marks it read runs for it. Never a
   * "shared with me" thread — nobody shared it, the switch covers it.
   */
  historyReader?: boolean;
  /** Who started a `historyReader` chat: a name without an address. */
  historyStartedByName?: string | null;
  /** Display metadata for shared-with-me threads. */
  sharedByUserId?: string | null;
  sharedByEmail?: string | null;
  sharedByName?: string | null;
  sharedAt?: string | null;
  /**
   * Original session creator (`chat_sessions.user_id`). Used by the
   * share dialog to display "shared by X" and by the runtime gateway
   * for resource binding (server-side only — included here as a
   * convenience for the UI).
   */
  ownerUserId?: string | null;
  /**
   * Email of the thread owner (`RuntimeChatSessionRow.owner_email`). The
   * runtime keys a thread's workspace folder off the owner's email
   * (`users/<sanitized-owner-email>/workspace/<threadId>/...`) even for a
   * viewer, so the workspace file-preview resolver uses this — not the
   * caller's own email — to build the path for a shared thread. Equals the
   * caller's own email for owned threads; undefined on not-yet-persisted
   * local threads (which are always owned by the caller).
   */
  ownerEmail?: string | null;
  /**
   * Mirrors `RuntimeChatSessionRow.channel_platform`. Set when this
   * conversation actually happens on a messaging channel (e.g. "lark")
   * and is only mirrored into the web UI: the sidebar renders a platform
   * badge and the composer is disabled (replies belong on the platform).
   */
  channelPlatform?: string | null;
  /**
   * Mirrors `chat_sessions.delegation`. Set on threads started from the
   * workflow-delegation page (`/chat/train-agent`); thread-sticky for
   * the life of the session, so the UI can mark these threads as
   * "training" without needing to re-derive from the URL. Undefined on
   * legacy/regular DMs.
   */
  delegation?: {
    mode: "workflow_delegation";
    target_agent_slugs: string[];
  };
  /**
   * Ephemeral client-only attachments handed off from a start page to the
   * first auto-send of a newly created local thread.
   */
  pendingAttachments?: ChatMessageAttachment[];
  messages: ChatMessage[];
};

export type ChatSubview = "project-chats" | "new-chat" | "tasks" | "dm" | "group" | "feed";

export type InboxSubview = "overview" | "notifications" | "waiting" | "mentions" | "shared" | "unread";


export type TaskStatus = "backlog" | "in_progress" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type TaskAssigneeType = "user" | "agent";
export type TaskRunStatus = "pending" | "running" | "succeeded" | "failed" | "skipped";

export type TaskTriggerKind = "schedule" | "drive_watch";

export type TaskTicket = {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_type: TaskAssigneeType;
  assignee_user_id: string | null;
  assignee_agent_id: string | null;
  assignee_agent: { id: string; slug: string; name: string; model: string | null } | null;
  assignees: TaskAssignee[];
  /** A leftover: tasks belonged to a Project until 2026-12. Nothing reads it. */
  project_id: string | null;
  created_by: string | null;
  start_at: string | null;
  cron: string | null;
  trigger_kind: TaskTriggerKind;
  watch_folder_id: string | null;
  watch_last_seen_at: string | null;
  run_status: TaskRunStatus | null;
  last_run_at: string | null;
  last_run_error: string | null;
  linked_session_id: string | null;
  comment_count: number;
  created_at: string;
  updated_at: string;
};

export type TaskProject = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  ticket_count: number;
};

export type TaskFolderNode = {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
};

export type TaskAssigneeMember = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: "owner" | "admin" | "member";
};

export type TaskAgentOption = {
  id: string;
  label: string;
  slug?: string | null;
  model?: string | null;
};

export type TaskAssignee = {
  assignee_type: TaskAssigneeType;
  user_id: string | null;
  agent_id: string | null;
  agent: { id: string; slug: string; name: string; model: string | null } | null;
};

export type TaskAssigneeSelection = {
  type: TaskAssigneeType;
  id: string;
};

export type TaskOptions = {
  members: TaskAssigneeMember[];
  callerUserId: string | null;
};

/** A message in a ticket's discussion channel (`/api/tasks/[id]/comments`). */
export type TaskComment = {
  id: string;
  tenant_id: string;
  ticket_id: string;
  /** null on top-level messages; the parent's id on a thread reply. */
  parent_id: string | null;
  author_id: string | null;
  agent_id: string | null;
  agent?: { id: string; slug: string; name: string } | null;
  body: string;
  /** `{emoji: [userId, …]}` — toggled via the lane's comments reaction route. */
  reactions?: Record<string, string[]> | null;
  created_at: string;
  updated_at: string;
  /**
   * What the signed-in user may do to this message, decided server-side
   * (`src/lib/discussion/comment-access.ts`): your own messages, plus those an
   * agent you control posted.
   */
  can_edit?: boolean;
  can_delete?: boolean;
  /** Turn-engine conversations: `streaming` while an agent's live card is being written. */
  status?: "streaming" | "complete" | "failed";
  /** The live card on an agent reply (src/lib/feed/turns/card.ts). */
  card?: unknown;
  turn_id?: string | null;
  /** The conversation stream's sequence number of this row's latest change. */
  seq?: number | null;
};

/**
 * A project's default topic row: the storage anchor of its project channel.
 * The topics view is gone, so nothing displays its name or slug.
 */
export type ProjectTopic = {
  id: string;
  tenant_id: string;
  project_id: string;
  slug: string;
  name: string;
  purpose: string | null;
  is_default: boolean;
  last_message_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Who can be `@`-mentioned on a discussion surface — a project topic
 * (`/api/projects/[id]/mentionables`) or a ticket's channel
 * (`/api/tasks/[ticketId]/mentionables`). One shape so the composer, the
 * mention chips and the author resolver work on both.
 */
export type MentionDirectory = {
  people: {
    userId: string;
    name: string | null;
    email: string | null;
    avatarUrl: string | null;
    role: string;
  }[];
  agents: {
    agentId: string;
    slug: string;
    name: string;
    description: string | null;
    role: string;
  }[];
  /** The signed-in user, so mentions of them can be highlighted. */
  callerUserId?: string | null;
  /**
   * Whether the composer should offer `@everyone`. Only the feed sets this
   * (workspace owners/admins); the token is inert for anyone else, so it is
   * never suggested where it wouldn't fan out.
   */
  canBroadcast?: boolean;
  /**
   * Caller-runnable agents available to the group picker. The server checks
   * run access for the resulting audience. Only the channel-less call sets this; the
   * group settings' agent picker reads it.
   */
  groupAgents?: (MentionDirectory["agents"][number] & {
    runVisibility?: "public" | "private" | "admins";
    ownerUserId?: string | null;
    runUserIds?: string[];
  })[];
};

export type ProjectMentionables = MentionDirectory;

/**
 * An agent run a channel is waiting on — rendered as a "working…" row — or,
 * with status `waiting`, an agent queued behind another one the same message
 * mentioned (`src/lib/discussion/mention-queue.ts`).
 */
export type PendingAgentReply = {
  progress?: string | null;
  runId: string;
  agentId: string | null;
  status: string;
  threadRootId: string | null;
};

/** A project discussion comment (`/api/projects/[id]/comments`). */
export type ProjectComment = {
  id: string;
  tenant_id: string;
  project_id: string;
  anchor_kind: string;
  anchor_ref: string;
  parent_id: string | null;
  author_id: string | null;
  agent_id: string | null;
  agent?: { id: string; slug: string; name: string } | null;
  body: string;
  /** `{emoji: [userId, …]}` — toggled via the lane's comments reaction route. */
  reactions?: Record<string, string[]> | null;
  created_at: string;
  updated_at: string;
  /**
   * What the signed-in user may do to this message, decided server-side
   * (`src/lib/discussion/comment-access.ts`): your own messages, plus those an
   * agent you control posted.
   */
  can_edit?: boolean;
  can_delete?: boolean;
  /** Turn-engine conversations: `streaming` while an agent's live card is being written. */
  status?: "streaming" | "complete" | "failed";
  /** The live card on an agent reply (src/lib/feed/turns/card.ts). */
  card?: unknown;
  turn_id?: string | null;
  /** The conversation stream's sequence number of this row's latest change. */
  seq?: number | null;
};

/** A feed channel — a workspace lane in HQ (`/api/feed/channels`). */
export type FeedChannel = {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  purpose: string | null;
  is_default: boolean;
  /** Personal onboarding groups keep their member and two managers. */
  onboarding_owner_user_id?: string | null;
  /**
   * `public` (whole workspace, as always) or `members` (an explicit member
   * set; non-members never see the channel).
   */
  visibility: "public" | "members";
  last_message_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  last_read_at?: string | null;
  notification_mode?: "all" | "mentions" | "mute";
  /** Activity landed after the caller last viewed the channel. */
  has_unread: boolean;
  /** The caller's role on a members channel; null on public ones. */
  member_role: "manager" | "member" | null;
  /** Whether the caller may rename/purpose/archive it and manage its members. */
  can_manage: boolean;
  /** Whether the caller may delete it outright — its creator or a workspace admin. */
  can_delete: boolean;
  /**
   * Which engine answers `@`-mentions here. `turns` groups get agent replies
   * as live cards over the group's realtime topic (docs/plans/robust-group-chat.md).
   */
  agent_engine?: "legacy" | "turns";
};

/** One row of a members channel's roster (`/api/feed/channels/[id]/members`). */
export type FeedChannelMember = {
  kind: "user" | "agent";
  user_id: string | null;
  agent_slug: string | null;
  name: string | null;
  role: "manager" | "member";
  created_at: string;
};

/** A feed message (`/api/feed/channels/[id]/messages`). */
export type FeedMessage = {
  id: string;
  tenant_id: string;
  channel_id: string;
  parent_id: string | null;
  author_id: string | null;
  agent_id: string | null;
  agent?: { id: string; slug: string; name: string } | null;
  body: string;
  reactions?: Record<string, string[]> | null;
  created_at: string;
  updated_at: string;
  can_edit?: boolean;
  can_delete?: boolean;
  /** Turns groups: `streaming` while an agent's live card is being written. */
  status?: "streaming" | "complete" | "failed";
  /** The live card on an agent reply (src/lib/feed/turns/card.ts). */
  card?: unknown;
  turn_id?: string | null;
  /** The group event sequence number of this message's latest change. */
  seq?: number | null;
};

export type FeedMentionables = MentionDirectory;

export type TaskCreatePayload = {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignees: TaskAssigneeSelection[];
  startAt: string | null;
  cron: string | null;
  triggerKind: TaskTriggerKind;
  watchFolderId: string | null;
};


export type WorkspaceEntry = {
  name: string;
  displayName?: string;
  path: string;
  displayPath?: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string | null;
  /** Set on a `projects/<id>` mount: the Project it points at, so the tree can
   * link to it. Absent everywhere else. */
  projectId?: string;
  children?: WorkspaceEntry[];
};

export type WorkspaceFileSelection = {
  name: string;
  path: string;
  displayPath: string;
};

export type WorkspaceListResponse = {
  root?: string;
  path?: string;
  entries?: WorkspaceEntry[];
  error?: string;
  // Runtime scaled to zero: the listing read came back without waking it.
  // Rendered as a calm "asleep" hint, not a failure or an endless spinner.
  asleep?: boolean;
};

export type WorkspaceFileResponse = {
  path?: string;
  size?: number;
  modifiedAt?: string;
  truncated?: boolean;
  binary?: boolean;
  content?: string | null;
  /**
   * MIME type derived from the file extension by GET /api/workspace/file.
   * Preferred over a client-side extension guess by the viewer dispatcher
   * because the server controls the canonical mapping (kept in sync with
   * the inline/download Content-Type), so a future MIME change there
   * automatically flows through to which renderer fires.
   */
  contentType?: string;
  /**
   * Present when the metadata call was asked to relay the bytes (`?relay=1`,
   * which the viewer does for files it renders from bytes): a presigned R2
   * URL src-loading renderers can use directly (valid about an hour), and the
   * relay key the byte modes accept as `relayKey` to serve that same object
   * without another exec round trip. `kind` says whether the object is the
   * file itself or its PDF render (convertible office formats).
   */
  relay?: {
    kind: "file" | "rendered-pdf";
    key: string;
    url: string;
    contentType: string;
  };
  error?: string;
};


/** Agent working folders and the Drive upload store have separate browsers. */
export type DriveSubview = "agent-files" | "files" | "shared" | "trash" | "storage";
