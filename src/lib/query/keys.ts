// Cache-key factories. Workspace-scoped surfaces MUST encode the workspace
// slug so switching workspaces doesn't serve the previous tenant's data from
// the singleton browser QueryClient (see `integrationsKeys` below for the
// reference pattern). Pass the real slug from `useWorkspaceSlug()` at the call
// site; the `"current"` default is only a fallback for contexts that don't
// resolve a slug. Keys identified solely by a globally-unique id (ticket id,
// session id, object id) don't need the slug — the id can't collide across
// workspaces.

export const tasksKeys = {
  all: ["tasks"] as const,
  list: (workspaceSlug = "current") => [...tasksKeys.all, "list", workspaceSlug] as const,
  detail: (ticketId: string) => [...tasksKeys.all, "detail", ticketId] as const,
  comments: (ticketId: string) => [...tasksKeys.all, "comments", ticketId] as const,
  // The ticket channel's `@`-mention directory (people who can open the ticket
  // + agents the caller may run).
  mentionables: (ticketId: string) => [...tasksKeys.all, "mentionables", ticketId] as const,
  options: (workspaceSlug = "current") => [...tasksKeys.all, "options", workspaceSlug] as const,
  folderTree: (workspaceSlug = "current") =>
    [...tasksKeys.all, "folder-tree", workspaceSlug] as const,
  projects: (workspaceSlug = "current") => [...tasksKeys.all, "projects", workspaceSlug] as const,
};

export const feedKeys = {
  all: ["feed"] as const,
  channels: (workspaceSlug = "current") =>
    [...feedKeys.all, "channels", workspaceSlug] as const,
  // Channel ids are uuids, so messages can't collide across workspaces — the
  // id-only exception documented above.
  channelMessages: (channelId: string) => [...feedKeys.all, "messages", channelId] as const,
  // channelId scopes the directory to one members channel's audience; null is
  // the workspace-wide directory every public channel shares.
  mentionables: (workspaceSlug = "current", channelId: string | null = null) =>
    [...feedKeys.all, "mentionables", workspaceSlug, channelId ?? "workspace"] as const,
  channelMembers: (channelId: string) => [...feedKeys.all, "members", channelId] as const,
};

export const projectsKeys = {
  all: ["projects"] as const,
  list: (workspaceSlug = "current") => [...projectsKeys.all, "list", workspaceSlug] as const,
  detail: (projectId: string) => [...projectsKeys.all, "detail", projectId] as const,
  tree: (projectId: string) => [...projectsKeys.all, "tree", projectId] as const,
  page: (projectId: string, path: string) =>
    [...projectsKeys.all, "page", projectId, path] as const,
  // Page version history (docs/project-page-history.md). Every save adds to
  // it, so saves invalidate the whole project's `historyAll` prefix.
  historyAll: (projectId: string) => [...projectsKeys.all, "history", projectId] as const,
  history: (projectId: string, path: string) =>
    [...projectsKeys.historyAll(projectId), "versions", path] as const,
  historyVersion: (projectId: string, path: string, rev: string) =>
    [...projectsKeys.historyAll(projectId), "version", path, rev] as const,
  historyBlame: (projectId: string, path: string) =>
    [...projectsKeys.historyAll(projectId), "blame", path] as const,
  // Bundle assets (§4.3) — the Assets tab's listing.
  assets: (projectId: string) => [...projectsKeys.all, "assets", projectId] as const,
  // SQLite-backed database Tables (structured data).
  dbTables: (projectId: string) => [...projectsKeys.all, "db-tables", projectId] as const,
  dbTable: (projectId: string, tableId: string) =>
    [...projectsKeys.all, "db-table", projectId, tableId] as const,
  // Rows are cached per offset page (500-row runtime cap). Mutations patch
  // every cached page via the `dbRowsAll` prefix.
  dbRowsAll: (projectId: string, tableId: string) =>
    [...projectsKeys.all, "db-rows", projectId, tableId] as const,
  dbRows: (projectId: string, tableId: string, page = 0) =>
    [...projectsKeys.dbRowsAll(projectId, tableId), page] as const,
  // Graph payloads cache per rows-toggle and searches per query — a reindex
  // invalidates whole surfaces via these prefixes (same pattern as dbRowsAll).
  graphAll: (projectId: string) => [...projectsKeys.all, "graph", projectId] as const,
  graph: (projectId: string, rows: boolean) => [...projectsKeys.graphAll(projectId), rows] as const,
  searchAll: (projectId: string) => [...projectsKeys.all, "search", projectId] as const,
  search: (projectId: string, q: string, mode = "auto") =>
    [...projectsKeys.searchAll(projectId), q, mode] as const,
  members: (projectId: string) => [...projectsKeys.all, "members", projectId] as const,
  comments: (projectId: string) => [...projectsKeys.all, "comments", projectId] as const,
  // Discussion: the topic list — one row, the default topic that anchors the
  // project channel — and the `@`-mention directory.
  topics: (projectId: string) => [...projectsKeys.all, "topics", projectId] as const,
  // One artifact channel's message stream (table / table_row / page / app —
  // and the Overview's project channel, which is the default topic).
  anchorMessages: (projectId: string, anchorKind: string, anchorRef: string) =>
    [...projectsKeys.all, "anchor-messages", projectId, anchorKind, anchorRef] as const,
  mentionables: (projectId: string) => [...projectsKeys.all, "mentionables", projectId] as const,
  // Public-page publish state (Supabase-backed — docs/public-pages.md).
  publications: (projectId: string) => [...projectsKeys.all, "publications", projectId] as const,
  // Workspace-scoped (not per-project): the tenant-member list feeding the
  // "add person" picker on the Members tab.
  peopleCandidates: (workspaceSlug = "current") =>
    [...projectsKeys.all, "people-candidates", workspaceSlug] as const,
};

export const chatKeys = {
  all: ["chat"] as const,
  visual: (workspaceSlug: string, agent: string, path: string, sha256: string) =>
    [...chatKeys.all, "visual", workspaceSlug, agent, path, sha256] as const,
  agents: () => [...chatKeys.all, "agents"] as const,
  runtimeAgents: (workspaceSlug = "current") =>
    [...chatKeys.all, "runtime-agents", workspaceSlug] as const,
  agentSummaries: (workspaceSlug = "current") =>
    [...chatKeys.all, "agent-summaries", workspaceSlug] as const,
  sessions: (workspaceSlug = "current") => [...chatKeys.all, "sessions", workspaceSlug] as const,
  threadSummaries: (workspaceSlug: string, agentSlug: string, ids: string[]) =>
    [...chatKeys.all, "thread-summaries", workspaceSlug, agentSlug, ids] as const,
  /** Whether one agent has threads older than the sidebar's first page. */
  olderSessionsProbe: (workspaceSlug: string, agentSlug: string, cursor: string) =>
    [...chatKeys.all, "older-sessions-probe", workspaceSlug, agentSlug, cursor] as const,
  session:(sessionId: string) => [...chatKeys.all, "session", sessionId] as const,
  messages: (sessionId: string) => [...chatKeys.session(sessionId), "messages"] as const,
  runs: (sessionId: string) => [...chatKeys.session(sessionId), "runs"] as const,
  shares: (sessionId: string) => [...chatKeys.session(sessionId), "shares"] as const,
  /**
   * Other people's chats with one agent its owner reads under "Share chat
   * history". Keyed on when the switch went on, so turning it off and on
   * again never serves the earlier list.
   */
  sharedAgentChats: (workspaceSlug: string, agentSlug: string, sharedAt: string) =>
    [...chatKeys.all, "shared-agent-chats", workspaceSlug, agentSlug, sharedAt] as const,
  /** The caller's latest thread with an agent from one surface (`chat-surface.ts`). */
  latestSession: (workspaceSlug: string, agentSlug: string, surface: string) =>
    [...chatKeys.all, "latest-session", workspaceSlug, agentSlug, surface] as const,
};

export const driveKeys = {
  all: ["drive"] as const,
  listing: (mode: string, workspaceSlug = "current") =>
    [...driveKeys.all, "listing", workspaceSlug, mode] as const,
  storage: (workspaceSlug = "current") => [...driveKeys.all, "storage", workspaceSlug] as const,
  folders: () => [...driveKeys.all, "folders"] as const,
  object: (objectId: string) => [...driveKeys.all, "object", objectId] as const,
  preview: (objectId: string) => [...driveKeys.object(objectId), "preview"] as const,
};

export const approvalsKeys = {
  all: ["approvals"] as const,
  inbox: () => [...approvalsKeys.all, "inbox"] as const,
  pending: (status = "all", page = 0, perPage = 50, workspaceSlug = "current") =>
    [...approvalsKeys.all, "pending", workspaceSlug, status, page, perPage] as const,
  byThread: (sessionId: string) => [...approvalsKeys.all, "thread", sessionId] as const,
  audit: (range: string, page?: number) =>
    [...approvalsKeys.all, "audit", range, page ?? 0] as const,
};

export const notificationsKeys = {
  all: ["notifications"] as const,
  list: (workspaceSlug = "current") => [...notificationsKeys.all, "list", workspaceSlug] as const,
};

export const invitationsKeys = {
  all: ["invitations"] as const,
  // Account-level: `/api/inbox/invitations` resolves the user by auth email and
  // returns invitations across every workspace, so this is NOT workspace-scoped.
  list: () => [...invitationsKeys.all, "list"] as const,
};

export const membersKeys = {
  all: ["workspace-members"] as const,
  // Tenant-id-scoped (not slug): the roster endpoint lives under
  // `/api/admin/tenants/[tenantId]/members`.
  roster: (tenantId: string | null) => [...membersKeys.all, tenantId] as const,
};

// Kept apart from the roster on purpose: presence changes every few seconds
// and the roster endpoint hydrates each auth user, so the two never share a
// cache entry or a refetch. Keyed by the whole scope — slug, tenant AND the
// signed-in user — so an account or agent computer switch can't read back the
// previous scope's dots.
export const memberPresenceKeys = {
  all: ["member-presence"] as const,
  snapshot: (workspaceSlug: string, tenantId: string, userId: string, authRevision: number) =>
    [...memberPresenceKeys.all, workspaceSlug, tenantId, userId, authRevision] as const,
};

export const agentsKeys = {
  all: ["agents"] as const,
  list: () => [...agentsKeys.all, "list"] as const,
  detail: (agentId: string) => [...agentsKeys.all, "detail", agentId] as const,
  versions: (agentId: string) => [...agentsKeys.detail(agentId), "versions"] as const,
  skills: (agentId: string) => [...agentsKeys.detail(agentId), "skills"] as const,
  tools: (agentId: string) => [...agentsKeys.detail(agentId), "tools"] as const,
  // The skill library's index (/api/workspace/skills): each skill's name and
  // description, read from the database. Keyed by workspace.
  workspaceSkills: (workspaceSlug = "current") =>
    [...agentsKeys.all, "workspace-skills", workspaceSlug] as const,
  // The same index after the server filled it from the agent computer
  // (`?reconcile=1`), read only when the plain one is missing a skill.
  workspaceSkillsReconciled: (workspaceSlug = "current") =>
    [...agentsKeys.workspaceSkills(workspaceSlug), "reconciled"] as const,
  workspaceSkillInstructions: (workspaceSlug: string, skillId: string) =>
    [...agentsKeys.workspaceSkills(workspaceSlug), "instructions", skillId] as const,
  // Claude Code's own commands for the `/` menu of an agent that drives the
  // `claude` CLI (/api/agents/<agent>/claude-code-commands), read from the
  // agent computer. Keyed by workspace and agent.
  claudeCodeCommands: (workspaceSlug: string, agentSlug: string) =>
    [...agentsKeys.all, "claude-code-commands", workspaceSlug, agentSlug] as const,
  // Workspace tool/MCP sources (/api/agents/tools) — cached so the Tools tab
  // renders attached-card statuses instantly on remount instead of re-probing.
  workspaceTools: (workspaceSlug = "current") =>
    [...agentsKeys.all, "workspace-tools", workspaceSlug] as const,
  // Workspace member roster behind `/api/agents/access/members` — the same
  // list the run-access picker uses. Keyed by workspace so the command palette
  // and the fleet page share one fetch.
  accessMembers: (workspaceSlug = "current") =>
    [...agentsKeys.all, "access-members", workspaceSlug] as const,
  // Runtime-lane MCP connections (/api/agents/mcp-connections), resolved
  // per-agent (per-agent auth: a clone's status is its own, never its
  // source's). Shared by the agent-detail Connections tab and the
  // unauthorized-count badge so both surfaces read (and refresh) the same
  // cache for a given agent.
  mcpConnections: (workspaceSlug = "current", agentSlug = "") =>
    [...agentsKeys.all, "mcp-connections", workspaceSlug, agentSlug] as const,
  // One agent's messaging channels (/api/agents/:id/channels) and its Slack
  // App-Config status. Shared by the Channels tab and the in-chat channel
  // card (`request_channel`), so a connect on either surface shows on both
  // and a transcript full of old cards reads the listing once.
  channels: (workspaceSlug = "current", agentId = "") =>
    [...agentsKeys.all, "channels", workspaceSlug, agentId] as const,
  channelSlackConfig: (workspaceSlug = "current", agentId = "") =>
    [...agentsKeys.all, "channels", workspaceSlug, agentId, "slack-config"] as const,
};

export const settingsKeys = {
  all: ["settings"] as const,
  workspace: (workspaceSlug = "current") =>
    [...settingsKeys.all, "workspace", workspaceSlug] as const,
  // `useActiveWorkspace`: the caller's memberships + which one is active.
  // Keyed by the URL's workspace, which decides the active one.
  activeWorkspace: (workspaceSlug = "current") =>
    [...settingsKeys.all, "active-workspace", workspaceSlug] as const,
  members: () => [...settingsKeys.all, "members"] as const,
  accountProfile: () => [...settingsKeys.all, "account-profile"] as const,
  runtime: (resource: string) => [...settingsKeys.all, "runtime", resource] as const,
  // The Settings rail dot: is a newer agent computer version out?
  runtimeUpdate: (workspaceSlug = "current") =>
    [...settingsKeys.all, "runtime-update", workspaceSlug] as const,
};

export const workspacePreviewKeys = {
  all: ["workspace-preview"] as const,
  file: (pathOrObjectId: string, workspaceSlug = "current") =>
    [...workspacePreviewKeys.all, "file", workspaceSlug, pathOrObjectId] as const,
};

export const auditKeys = {
  all: ["audit"] as const,
  observability: (range: string, workspaceSlug = "current") =>
    [...auditKeys.all, "observability", workspaceSlug, range] as const,
  usage: (range: string, workspaceSlug = "current") =>
    [...auditKeys.all, "usage", workspaceSlug, range] as const,
  traces: (range: string, page: number, status = "all", workspaceSlug = "current") =>
    [...auditKeys.all, "traces", workspaceSlug, range, page, status] as const,
  trace: (traceId: string) => [...auditKeys.all, "trace", traceId] as const,
  archiveRange: (workspaceSlug = "current") =>
    [...auditKeys.all, "archive-range", workspaceSlug] as const,
  archiveTraces: (
    start: string,
    end: string,
    page: number,
    status = "all",
    workspaceSlug = "current",
  ) => [...auditKeys.all, "archive-traces", workspaceSlug, start, end, page, status] as const,
  archiveTrace: (traceId: string, start: string, end: string) =>
    [...auditKeys.all, "archive-trace", traceId, start, end] as const,
};

export const integrationsKeys = {
  all: ["integrations"] as const,
  catalog: () => [...integrationsKeys.all, "catalog"] as const,
  runtimeTools: (workspaceSlug = "current") =>
    [...integrationsKeys.all, "runtime-tools", workspaceSlug] as const,
  status: (toolKey: string, workspaceSlug = "current") =>
    [...integrationsKeys.runtimeTools(workspaceSlug), "status", toolKey] as const,
  // The Talent pool's update diffs. `pending` names the installs that trail
  // (slug@version), so the list is read again when that set changes.
  specialistUpdates: (workspaceSlug = "current", pending = "") =>
    [...integrationsKeys.all, "specialist-updates", workspaceSlug, pending] as const,
};
