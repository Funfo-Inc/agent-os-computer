"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { FeedSearchButton } from "@/components/feed/feed-search";
import { FeedLiveUpdates } from "@/components/feed/feed-live";
import { Search } from "lucide-react";
import * as React from "react";

import { chatKeys } from "@/lib/query/keys";

import { AccountProfileSettings } from "@/components/settings/account-profile";
import { DataRetentionSettings } from "@/components/settings/data-retention";
import { MastraRuntimeSettings } from "@/components/settings/mastra-runtime";
import { RuntimeEgressSettings } from "@/components/settings/runtime-egress";
import { RuntimeToolsSettings } from "@/components/settings/runtime-tools";
import { WorkspaceEmbedSettings } from "@/components/settings/workspace-embed";
import { CloudProvidersSettings } from "@/components/settings/cloud-providers";
import { LocalProvidersSettings } from "@/components/settings/local-providers";
import { isLocalEdition } from "@/lib/local-edition";
import { InboxNotificationsPage } from "@/components/inbox/inbox-page";
import { InboxList } from "@/components/inbox/inbox-list";
import { useMacNotifications } from "@/components/inbox/use-mac-notifications";
import { WorkspaceKeychainSettings } from "@/components/settings/workspace-keychain";
import { WorkspaceMembersSettings } from "@/components/settings/workspace-members";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeUpdateAvailable } from "@/components/settings/use-runtime-update-available";
import { AgentDetail, AgentDetailSkeleton } from "@/components/agents/agent-pages";
import { TeamView, type TeamFilter, type TeamTab } from "@/components/agents/team-view";
import { useAgentAccessMembers } from "@/components/agents/use-agent-access-members";
import { AuditMcpPage, AuditOverviewPage, AuditToolsPage, AuditTracesPage, InboxPage } from "@/components/audit/audit-inbox-pages";
import { AuditWorkspacePage } from "@/components/audit/audit-workspace-page";
import { McpToolsPage } from "@/components/mcp/mcp-tools-page";
import { SkillsLibraryPage } from "@/components/skills/skills-library-page";
import { ChatPage } from "@/components/chat/chat-page";
import { RuntimeHeartbeat } from "@/components/chat/runtime-heartbeat";
import { RuntimeSleepGate } from "@/components/chat/runtime-sleep-gate";
import {
  RuntimeSleepProvider,
  useRuntimeSleeping,
} from "@/components/chat/runtime-sleep-context";
import { ChatConversationsContext, useChatStreamRegistry } from "@/components/chat/context";
import { useChatRuntimeAgents, useChatSessions, useInboxNotifications, useRuntimeAgents, useWorkspaceInvitations } from "@/components/chat/hooks";
import { DriveSearch } from "@/components/drive/drive-search";
import { DrivePage } from "@/components/drive/shell-pages";
import { useTaskDetail } from "@/components/tasks/use-task-detail";
import { useProjectBreadcrumbTrail } from "@/components/projects/project-breadcrumb";
import { useProject, useProjects } from "@/components/projects/project-hooks";
import { projectUrl } from "@/components/projects/project-paths";
import { ProjectSearch } from "@/components/projects/project-search";
import { projectSearchHitUrl } from "@/components/projects/project-shell";
import { ProjectsSidebarPanel } from "@/components/projects/project-sidebar-nav";
import { ProjectsModule } from "@/components/projects/projects-module";
import { IntegrationsPage } from "@/components/integrations/integrations-page";
import { updatableSpecialists } from "@/components/integrations/specialist-instances";
import { useSpecialistUpdateEntries } from "@/components/integrations/specialist-update-queue";
import { ModulePlaceholder } from "@/components/shell/page-layout";
import { AppSidebar, ModulePanel, ShellBreadcrumb } from "@/components/shell/shell-sidebar";
import { MacPageBand } from "@/components/shell/mac-window";
import { MAC_CHROME_PAGE, MAC_DRAG, SIDEBAR_DEFAULT_WIDTH } from "@/components/shell/shell-frame";
import { CostGuardBanner, MobileShellHeader, SecurityBanner, SidebarResizeHandle } from "@/components/shell/chrome";
import { CommandPalette } from "@/components/shell/command-palette";
import { buildPaletteItems, type PaletteItem } from "@/components/shell/palette-items";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { Agent, ChatConversation, ChatSubview, DriveSubview, InboxSubview } from "@/components/shell/types";
import { DEFAULT_MODULE_ID, TASKS_ITEM_KEY, buildAgentDetailUrl, buildAgentFilesUrl, buildModuleUrl, buildSpecialistCategoryUrl, canonicalizeShellPath, chatItemCanCarryThread, getActiveItemLabel, getDefaultItemKey, getPinnedChatConversation, getSyntheticAgentSlug, legacyDriveListingPath, legacyIntroduceUrl, navModules, parseShellPath, resolveChatSelection, updateShellUrl, urlWithParams, visibleNavModules, type ModuleId } from "@/components/shell/navigation";
import { getBrowserShellRoute, searchParamsFromString, type ShellRoute } from "@/components/shell/shell-route";
import { MacMeetingPrompts } from "@/components/chat/meeting-recorder/mac-meeting-prompts";
import { MeetingRecordingPill } from "@/components/chat/meeting-recorder/meeting-recorder-ui";

const agents: Agent[] = [
  {
    id: "ag_01",
    name: "Leader",
    handle: "@agent-leader",
    status: "running",
    resumeLatencyMs: 180,
    storageUsedGb: 12.4,
    storageCapGb: 40,
    burnPerHour: 0.08,
    costPerRun: 0.024,
    llmProvider: "Anthropic",
    channels: ["Slack", "Email", "Teams"],
    skills: 18,
  },
  {
    id: "ag_02",
    name: "Ops sentry",
    handle: "@ops-sentry",
    status: "running",
    resumeLatencyMs: 210,
    storageUsedGb: 3.8,
    storageCapGb: 40,
    burnPerHour: 0.02,
    costPerRun: 0.008,
    llmProvider: "OpenAI",
    channels: ["Slack", "Email"],
    skills: 7,
  },
  {
    id: "ag_03",
    name: "Concierge",
    handle: "@concierge",
    status: "suspended",
    resumeLatencyMs: 320,
    storageUsedGb: 0.9,
    storageCapGb: 40,
    burnPerHour: 0,
    costPerRun: 0.015,
    llmProvider: "Anthropic",
    channels: ["Teams"],
    skills: 12,
  },
  {
    id: "ag_04",
    name: "Research",
    handle: "@researcher",
    status: "starting",
    resumeLatencyMs: 480,
    storageUsedGb: 22.1,
    storageCapGb: 40,
    burnPerHour: 0.14,
    costPerRun: 0.047,
    llmProvider: "Gemini",
    channels: ["Email", "Teams"],
    skills: 24,
  },
];

const pendingApprovals = [
  {
    id: "ap1",
    tool: "stripe.transfer",
    detail: "$180 to acct_1Nv… • triggered by agent-leader",
    risk: "high" as const,
    elapsed: "14s",
  },
  {
    id: "ap2",
    tool: "gmail.send",
    detail: "Draft to 3 recipients • subject \"Re: Q2 roadmap\"",
    risk: "medium" as const,
    elapsed: "41s",
  },
  {
    id: "ap3",
    tool: "fs.write",
    detail: "Overwrite /home/mastra/.../notes.md (1.2 kB)",
    risk: "low" as const,
    elapsed: "2m",
  },
];

// Conversations are populated at runtime from `/api/agents` (the tenant's
// agent computer's live agent list, cross-checked against `public.agents` in
// Supabase). The seed is empty; `useChatRuntimeAgents` materializes one
// conversation per real agent on mount.
const chatConversations: ChatConversation[] = [];

const data = {
  workspace: {
    name: "Agent OS",
    burnPerHour: 0.24,
    burnCapPerHour: 0.3,
    incident: null as null | { severity: "warn" | "critical"; message: string; action?: string },
  },
  agents,
  pendingApprovals,
  chatConversations,
};


interface ApplicationShell7Props {
  className?: string;
}

export function ApplicationShell7({ className }: ApplicationShell7Props) {
  const t = useT();
  const router = useRouter();
  const nextPathname = usePathname() ?? "/";
  const workspaceSlug = useWorkspaceSlug();
  // Gates the chat sidebar's "Leader" group to workspace owner/admin.
  const { activeRole: workspaceRole } = useActiveWorkspace();
  const nextSearchParams = useSearchParams();
  const nextSearch = nextSearchParams?.toString() ?? "";
  const [shellRoute, setShellRoute] = React.useState<ShellRoute>(() => ({
    pathname: nextPathname,
    search: nextSearch ? `?${nextSearch}` : "",
  }));
  const pathname = shellRoute.pathname;
  const searchParams = React.useMemo(() => searchParamsFromString(shellRoute.search), [shellRoute.search]);
  const threadParam = searchParams.get("thread") ?? null;
  const agentParam = searchParams.get("agent") ?? null;
  const legacyListing = legacyDriveListingPath(pathname, workspaceSlug, searchParams);
  const parsed = React.useMemo(
    () => parseShellPath(legacyListing ?? pathname, workspaceSlug),
    [legacyListing, pathname, workspaceSlug],
  );

  const activeKey = parsed.moduleId;
  const activeModule =
    navModules.find((module) => module.id === activeKey) ?? navModules[0];
  const activeItemKey = parsed.itemLabel
    ? `${parsed.moduleId}:${parsed.itemLabel}`
    : getDefaultItemKey(activeModule);
  const agentDetailOpen = parsed.agentDetailId !== null;

  // Sharing and storage usage are tabs inside the file store.
  const sidebarActiveItemKey = activeItemKey === "drive:Shared with me" || activeItemKey === "drive:Storage"
    ? "drive:files"
    : activeItemKey;
  const activeItemLabel = getActiveItemLabel(activeModule, sidebarActiveItemKey);

  // The open project rides the breadcrumb as the item crumb, followed by its
  // open tab and page/table/topic/ticket (プロジェクト > <project> > ページ >
  // <page>); the project crumb navigates back to its Overview, the module
  // crumb back to All projects.
  const openProjectId = activeKey === "projects" ? (parsed.projectId ?? null) : null;
  const { detail: openProjectDetail, denied: openProjectDenied } = useProject(openProjectId);
  const projectBreadcrumbTrail = useProjectBreadcrumbTrail({
    workspaceSlug: workspaceSlug || null,
    projectId: openProjectId,
    tab: openProjectId ? (parsed.projectTab ?? "overview") : null,
    path: openProjectId ? (parsed.projectPath ?? null) : null,
  });

  const taskDetail = useTaskDetail(activeKey === "chat" ? parsed.taskTicketId : null);
  const standaloneTaskOpen = Boolean(parsed.taskTicketId && activeKey === "chat");
  const taskBreadcrumbTrail = standaloneTaskOpen && taskDetail.ticket
    ? [
        ...(taskDetail.agent ? [{ label: t("Tasks"), onClick: taskDetail.agentTasksHref ? () => updateShellUrl(taskDetail.agentTasksHref!) : undefined }] : []),
        { label: taskDetail.ticket.title },
      ]
    : [];

  // The Projects module always overrides its static panel with the project
  // list; each project expands to its own navigation (the open one
  // auto-expands), and the shell renders no rail or tab strip of its own.
  const projectPanelOverride =
    activeKey === "projects" ? (
      <ProjectsSidebarPanel
        workspaceSlug={workspaceSlug || null}
        openProjectId={parsed.projectId ?? null}
        tab={parsed.projectTab ?? "overview"}
      />
    ) : null;

  const [isMobilePanelOpen, setIsMobilePanelOpen] = React.useState(false);
  // Keep the portaled trigger in ChatPage's Sheet context for focus and dismissal.
  const [mobileHeaderActions, setMobileHeaderActions] = React.useState<HTMLDivElement | null>(null);
  const [desktopHeaderActions, setDesktopHeaderActions] = React.useState<HTMLDivElement | null>(null);
  // Touch start Y of a swipe on the bottom tab bar; an upward pull past the
  // threshold opens the module panel (the drawer already closes on a pull down).
  const tabBarSwipeStartY = React.useRef<number | null>(null);
  const [sidebarWidth, setSidebarWidth] = React.useState(SIDEBAR_DEFAULT_WIDTH);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [selectedConversationId, setSelectedConversationId] = React.useState<
    string | null
  >(threadParam);
  const [selectedChatAgentSlug, setSelectedChatAgentSlug] = React.useState<string | null>(
    agentParam ?? getSyntheticAgentSlug(threadParam),
  );
  // What the chat surfaces render. The URL wins whenever it names an agent or a
  // thread; the state above is only the fallback for param-less routes. The
  // sync effect below still copies the URL into state, but nothing waits for
  // it any more — see `resolveChatSelection` for the click it used to swallow.
  const chatSelection = React.useMemo(
    () =>
      resolveChatSelection({
        activeKey,
        activeItemKey,
        agentParam,
        threadParam,
        selectedConversationId,
        selectedChatAgentSlug,
      }),
    [activeKey, activeItemKey, agentParam, threadParam, selectedConversationId, selectedChatAgentSlug],
  );

  const navigateShell = React.useCallback((href: string, mode: "push" | "replace" = "push") => {
    updateShellUrl(href, mode);
    // Read the address back instead of keeping `href`. `updateShellUrl`
    // announces the change before it returns, and a page may answer by taking
    // a one-time parameter out of the address (HQ's `?member=`, a chat's
    // `?q=`). Keeping `href` would put that parameter back into the shell's
    // route, out of step with the address bar.
    setShellRoute(getBrowserShellRoute());
  }, []);

  React.useEffect(() => {
    const nextRoute = {
      pathname: nextPathname,
      search: nextSearch ? `?${nextSearch}` : "",
    };
    setShellRoute((current) =>
      current.pathname === nextRoute.pathname && current.search === nextRoute.search
        ? current
        : nextRoute,
    );
  }, [nextPathname, nextSearch]);

  React.useEffect(() => {
    const onPopState = () => setShellRoute(getBrowserShellRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Back-compat: older links used ?thread=cv_agent_<slug> for agent selection.
  // Normalize those to ?agent=<slug> and reserve ?thread= for actual threads.
  React.useEffect(() => {
    if (activeKey !== "chat") return;
    const syntheticSlug = getSyntheticAgentSlug(threadParam);
    if (!syntheticSlug) return;
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("agent", syntheticSlug);
    params.delete("thread");
    const nextUrl = urlWithParams(pathname, params);
    const currentUrl = urlWithParams(pathname, new URLSearchParams(searchParams?.toString() ?? ""));
    if (nextUrl !== currentUrl) navigateShell(nextUrl, "replace");
  }, [activeKey, navigateShell, pathname, searchParams, threadParam]);

  // Keep selection in sync with URL params so chat links are shareable and
  // back/forward navigates between agents and threads.
  React.useEffect(() => {
    if (activeKey !== "chat") return;
    if (!chatItemCanCarryThread(activeItemKey)) {
      if (selectedConversationId !== null) setSelectedConversationId(null);
      if (selectedChatAgentSlug !== null) setSelectedChatAgentSlug(null);
      return;
    }
    const syntheticSlug = getSyntheticAgentSlug(threadParam);
    const nextThread = syntheticSlug ? null : threadParam;
    const nextAgent = agentParam ?? syntheticSlug;
    if (nextThread !== selectedConversationId) {
      setSelectedConversationId(nextThread);
    }
    if ((nextAgent ?? null) !== selectedChatAgentSlug) {
      setSelectedChatAgentSlug(nextAgent ?? null);
    }
  }, [
    agentParam,
    threadParam,
    activeKey,
    activeItemKey,
    selectedConversationId,
    selectedChatAgentSlug,
  ]);
  // Lifted from the top-level seed `chatConversations` so the composer can
  // append messages live. Initial value is a snapshot of the seed; the
  // context provider below makes it readable from descendants.
  const [conversations, setConversations] = React.useState<ChatConversation[]>(
    () => chatConversations,
  );
  const runtimeAgents = useRuntimeAgents();
  const fleetAgents = runtimeAgents.fleetAgents;
  const selectedAgentId = parsed.agentDetailId ?? fleetAgents[0]?.id ?? data.agents[0].id;
  const selectedAgent =
    fleetAgents.find((a) => a.id === selectedAgentId) ??
    data.agents.find((a) => a.id === selectedAgentId) ??
    fleetAgents[0] ??
    data.agents[0];
  const selectedRuntimeAgentLoaded = fleetAgents.some((a) => a.id === selectedAgentId);
  const showAgentDetailSkeleton =
    agentDetailOpen &&
    runtimeAgents.loading &&
    !selectedRuntimeAgentLoaded;
  const agentDetailLabel = agentDetailOpen ? selectedAgent.name : activeItemLabel;
  // Hydrate runtime-agent-bound conversations from the agent computer's runtime as
  // soon as the shell mounts. Errors and warnings (e.g. Supabase / runtime
  // mismatches) are exposed through the returned state for any future
  // banner UI; for now we just want the conversation list populated.
  const chatRuntimeAgents = useChatRuntimeAgents(setConversations);
  // The sidebar's agent rows need only the list, not the runtime's verdict, so
  // its skeletons stop as soon as the summary (or the full list) is in.
  const sidebarAgentsLoading = runtimeAgents.loading && !chatRuntimeAgents.listReady;
  const chatSessionsPagination = useChatSessions(setConversations);

  // Workspace switching is an SPA navigation, but the QueryClient is a browser
  // singleton and the workspace-data query keys (chat sessions, agents, drive…)
  // are NOT workspace-scoped — so without a reset the new workspace would serve
  // the previous one's cached threads, and the merge-based `conversations` state
  // would keep the old ones. On a slug change, drop the conversation list back
  // to the seed and clear the cache so every section refetches for the new
  // workspace.
  const queryClient = useQueryClient();
  const prevWorkspaceSlugRef = React.useRef(workspaceSlug);
  React.useEffect(() => {
    const prev = prevWorkspaceSlugRef.current;
    if (prev && prev !== workspaceSlug) {
      setConversations(chatConversations);
      queryClient.clear();
    }
    prevWorkspaceSlugRef.current = workspaceSlug;
  }, [workspaceSlug, queryClient]);

  // When an agent is hard-deleted, its synthetic `cv_agent_<slug>` placeholder
  // regenerates away on the agents refetch, but the real threads it owned are
  // carried over in conversation state (see `mergeRuntimeConversations`) until a
  // full reload. Prune them on the delete event so a deleted agent's threads
  // disappear immediately, and refetch sessions to confirm against the server.
  React.useEffect(() => {
    const onAgentDeleted = (event: Event) => {
      const slug = (event as CustomEvent<{ slug?: string }>).detail?.slug;
      if (!slug) return;
      const placeholderId = `cv_agent_${slug}`;
      setConversations((prev) =>
        prev.filter(
          (c) =>
            c.id !== placeholderId &&
            c.runtimeAgentSlug !== slug &&
            c.threadAgentSlug !== slug,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: chatKeys.sessions(workspaceSlug) });
    };
    window.addEventListener("agent-os:agent-deleted", onAgentDeleted);
    return () => window.removeEventListener("agent-os:agent-deleted", onAgentDeleted);
  }, [queryClient, workspaceSlug]);

  const workspaceInvitations = useWorkspaceInvitations();
  const inboxNotifications = useInboxNotifications();
  // In the Mac app: new notifications as macOS notifications, the count on the Dock.
  useMacNotifications();
  // The server's exact unread total, not "unread among the rows the inbox
  // happens to have paged in" — the badge is the one number that has to stay
  // true for someone who has fallen behind.
  const unreadNotificationCount =
    workspaceInvitations.invitations.filter(
      (invitation) => invitation.status === "pending",
    ).length + inboxNotifications.unreadCount;
  // Hint dots on the rail, keyed by module, each carrying what it is for: a
  // newer agent computer version on Settings (for the owners and admins who
  // can install it), and specialists of yours behind their template on Talent
  // (the same count as the Talent pool's "Update all" button).
  const runtimeUpdateAvailable = useRuntimeUpdateAvailable(
    workspaceRole === "owner" || workspaceRole === "admin",
  );
  // One that just finished updating is current before the agent list is read
  // again, as on the Talent pool's own cards.
  const specialistUpdateEntries = useSpecialistUpdateEntries();
  const specialistUpdateCount = React.useMemo(
    () =>
      updatableSpecialists(fleetAgents, runtimeAgents.agents).filter(
        (tpl) => specialistUpdateEntries[tpl.slug]?.state !== "done",
      ).length,
    [fleetAgents, runtimeAgents.agents, specialistUpdateEntries],
  );
  const moduleHints = React.useMemo<Partial<Record<ModuleId, string>>>(
    () => ({
      ...(runtimeUpdateAvailable ? { settings: t("Agent OS update available") } : {}),
      ...(specialistUpdateCount > 0
        ? {
            agents:
              specialistUpdateCount === 1
                ? t("1 specialist has an update")
                : t("{count} specialists have updates", { count: specialistUpdateCount }),
          }
        : {}),
    }),
    [runtimeUpdateAvailable, specialistUpdateCount, t],
  );

  React.useEffect(() => {
    if (workspaceSlug && pathname === `/${workspaceSlug}`) {
      // Land on HQ regardless of rail order (the rail lists Inbox first).
      navigateShell(buildModuleUrl(workspaceSlug, DEFAULT_MODULE_ID), "replace");
      return;
    }
    // An old `/agents?introduce=<slug>` link opens the chat with that agent,
    // where its clone card is, not the Talent pool `/agents` now reads as.
    const introduce = legacyIntroduceUrl(pathname, workspaceSlug, searchParams);
    if (introduce) {
      navigateShell(introduce, "replace");
      return;
    }
    // A legacy `/chat` serialization (old bookmark, or a URL the pre-fix
    // buildModuleUrl emitted) renders fine but should read `/hq` in the
    // address bar — rewrite it in place, keeping the query string.
    const canonical = legacyListing ?? canonicalizeShellPath(pathname, workspaceSlug);
    if (canonical) {
      navigateShell(
        urlWithParams(canonical, new URLSearchParams(searchParams?.toString() ?? "")),
        "replace",
      );
    }
  }, [legacyListing, navigateShell, pathname, searchParams, workspaceSlug]);

  const navigateToModule = React.useCallback(
    (id: ModuleId) => {
      navigateShell(buildModuleUrl(workspaceSlug, id));
    },
    [navigateShell, workspaceSlug],
  );
  const prefetchModule = React.useCallback(
    (id: ModuleId) => {
      if (!workspaceSlug) return;
      router.prefetch(buildModuleUrl(workspaceSlug, id));
    },
    [router, workspaceSlug],
  );
  const navigateToItem = React.useCallback(
    (itemKey: string) => {
      const [modId, ...labelParts] = itemKey.split(":");
      const label = labelParts.join(":");
      const mid = (navModules.find((m) => m.id === modId)?.id ?? DEFAULT_MODULE_ID) as ModuleId;
      navigateShell(buildModuleUrl(workspaceSlug, mid, label));
    },
    [navigateShell, workspaceSlug],
  );
  // The Inbox is two panes: its left column is the list of notifications
  // itself, and the wide area opens the picked one (`InboxNotificationsPage`).
  // Only the desktop column: a phone has none, so its page shows the list.
  const inboxPanelOverride =
    activeKey === "inbox" && activeItemKey === "inbox:Notifications" ? (
      <InboxList variant="rail" />
    ) : null;

  // The breadcrumb module crumb links to the module's default item
  // (e.g. agents → /agents/workspace).
  const breadcrumbModuleHref = React.useMemo(() => {
    if (!workspaceSlug) return "#";
    const label = getDefaultItemKey(activeModule).split(":").slice(1).join(":");
    return buildModuleUrl(workspaceSlug, activeModule.id, label);
  }, [workspaceSlug, activeModule]);
  const onBreadcrumbModuleClick = React.useCallback(() => {
    navigateToItem(getDefaultItemKey(activeModule));
  }, [navigateToItem, activeModule]);
  const prefetchItem = React.useCallback(
    (itemKey: string) => {
      if (!workspaceSlug) return;
      const [modId, ...labelParts] = itemKey.split(":");
      const label = labelParts.join(":");
      const mid = (navModules.find((m) => m.id === modId)?.id ?? DEFAULT_MODULE_ID) as ModuleId;
      router.prefetch(buildModuleUrl(workspaceSlug, mid, label));
    },
    [router, workspaceSlug],
  );
  const navigateToAgent = React.useCallback(
    (agentId: string) => {
      navigateShell(buildAgentDetailUrl(workspaceSlug, agentId));
    },
    [navigateShell, workspaceSlug],
  );
  const navigateBackToFleet = React.useCallback(() => {
    navigateShell(buildModuleUrl(workspaceSlug, "chat", "team"));
  }, [navigateShell, workspaceSlug]);
  // Open the specialist catalog, optionally filtered to a category (carried as
  // a `?category=` param the catalog reads).
  const navigateToSpecialistCategory = React.useCallback(
    (category: string | null) => {
      navigateShell(buildSpecialistCategoryUrl(workspaceSlug, category));
    },
    [navigateShell, workspaceSlug],
  );
  // Drive's agent files for one agent (`/drive/agent-files/<slug>`), or every
  // agent's. The nav's agent rows and the file browser both go through here.
  const navigateToFileAgent = React.useCallback(
    (agentSlug: string | null) => {
      navigateShell(buildAgentFilesUrl(workspaceSlug || null, agentSlug));
    },
    [navigateShell, workspaceSlug],
  );
  const navigateToChat = React.useCallback(
    (conversationId: string, knownAgentSlug?: string) => {
      const syntheticSlug = getSyntheticAgentSlug(conversationId);
      if (syntheticSlug) {
        setSelectedConversationId(null);
        setSelectedChatAgentSlug(syntheticSlug);
        navigateShell(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(syntheticSlug)}`);
        return;
      }
      const conversation = conversations.find(
        (c) => c.id === conversationId,
      );
      const label =
        conversation?.kind === "group" ? "Groups" : "Direct messages";
      setSelectedConversationId(conversationId);
      // An authorized quick-access row may precede the first history page.
      // The thread deep-link hydration path needs both its ID and its agent.
      const slug = conversation?.threadAgentSlug ?? conversation?.runtimeAgentSlug ?? knownAgentSlug;
      setSelectedChatAgentSlug(slug ?? null);
      const params = new URLSearchParams();
      if (slug) params.set("agent", slug);
      params.set("thread", conversationId);
      navigateShell(`${buildModuleUrl(workspaceSlug, "chat", label)}?${params.toString()}`);
    },
    [conversations, navigateShell, workspaceSlug],
  );
  const prefetchChat = React.useCallback(
    (conversationId: string) => {
      if (!workspaceSlug) return;
      const syntheticSlug = getSyntheticAgentSlug(conversationId);
      if (syntheticSlug) {
        router.prefetch(`${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(syntheticSlug)}`);
        return;
      }
      const conversation = conversations.find((c) => c.id === conversationId);
      const label =
        conversation?.kind === "group" ? "Groups" : "Direct messages";
      const params = new URLSearchParams();
      const slug =
        conversation?.threadAgentSlug ?? conversation?.runtimeAgentSlug;
      if (slug) params.set("agent", slug);
      params.set("thread", conversationId);
      router.prefetch(`${buildModuleUrl(workspaceSlug, "chat", label)}?${params.toString()}`);
    },
    [conversations, router, workspaceSlug],
  );

  // Selection from inside the chat module (rail clicks, programmatic selects).
  // Mirrors the active conversation into `?thread=<id>` so the URL is the
  // single source of truth for which thread is open.
  const selectChatConversation = React.useCallback(
    (conversationId: string | null) => {
      setSelectedConversationId(conversationId);
      if (activeKey !== "chat") return;
      if (!chatItemCanCarryThread(activeItemKey)) return;
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      const conversation = conversationId
        ? conversations.find((c) => c.id === conversationId) ?? null
        : null;
      const slug =
        conversation?.threadAgentSlug ?? conversation?.runtimeAgentSlug;
      if (slug) {
        params.set("agent", slug);
        setSelectedChatAgentSlug(slug);
      }
      if (conversationId) {
        params.set("thread", conversationId);
      } else {
        params.delete("thread");
      }
      navigateShell(urlWithParams(pathname, params), "replace");
    },
    [activeKey, activeItemKey, conversations, navigateShell, pathname, searchParams],
  );

  // The specialist catalog's active category filter (from `?category=`), used
  // both to filter the catalog and to highlight the matching nav item.
  const specialistCategory: string | null =
    activeKey === "agents" && activeItemKey === "agents:specialists"
      ? searchParams.get("category")
      : null;
  // A specialist to open on arrival (`?specialist=`) — the Talent pool card's
  // hand-off for specialists it can't add from the chat.
  const openSpecialist: string | null =
    activeKey === "agents" && activeItemKey === "agents:specialists"
      ? searchParams.get("specialist")
      : null;

  const inboxSubview: InboxSubview | null = React.useMemo(() => {
    if (activeKey !== "inbox") return null;
    if (activeItemKey === "inbox:Overview") return "overview";
    if (activeItemKey === "inbox:Notifications") return "notifications";
    if (activeItemKey === "inbox:Waiting on you") return "waiting";
    if (activeItemKey === "inbox:Mentions") return "mentions";
    // Hidden from the Inbox (2026-11-16); its old address still opens it.
    if (activeItemKey === "inbox:Shared with you") return "shared";
    // Unknown inbox keys land on the notifications, the module's focus.
    return "notifications";
  }, [activeKey, activeItemKey]);

  // HQ's management half (Team table / Skills tab) and the agent detail page
  // all live under the chat module now, so they must win before the chat
  // subview switch — which falls through to "dm" for anything it doesn't
  // recognise and would otherwise render an empty conversation pane.
  const hqManageSubview: TeamTab | null = React.useMemo(() => {
    if (activeKey !== "chat" || agentDetailOpen) return null;
    if (activeItemKey === "chat:team") return "members";
    if (activeItemKey === "chat:skills") return "skills";
    return null;
  }, [activeKey, activeItemKey, agentDetailOpen]);

  /** `?filter=mine` — how the legacy `/agents/mine` link keeps its meaning. */
  const teamFilter: TeamFilter = searchParams?.get("filter") === "mine" ? "mine" : "all";

  const chatSubview: ChatSubview | null = React.useMemo(() => {
    if (activeKey !== "chat") return null;
    if (agentDetailOpen || hqManageSubview) return null;
    if (activeItemKey === "chat:start-chat") return "new-chat";
    if (activeItemKey === TASKS_ITEM_KEY) return "tasks";
    if (activeItemKey === "chat:feed") return "feed";
    if (activeItemKey === "chat:project-chats") return "project-chats";
    const pinned = getPinnedChatConversation(conversations, activeItemLabel);
    if (pinned) return pinned.kind ?? "dm";
    return "dm";
  }, [activeKey, activeItemKey, activeItemLabel, agentDetailOpen, conversations, hqManageSubview]);

  React.useEffect(() => {
    if (activeKey !== "chat") return;
    if (chatSubview !== "new-chat" && chatSubview !== "tasks" && chatSubview !== "feed" && chatSubview !== "project-chats") {
      return;
    }
    if (!threadParam && !agentParam) return;
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.delete("thread");
    params.delete("agent");
    const nextUrl = urlWithParams(pathname, params);
    const currentUrl = urlWithParams(pathname, new URLSearchParams(searchParams?.toString() ?? ""));
    if (nextUrl !== currentUrl) {
      navigateShell(nextUrl, "replace");
    }
  }, [activeKey, agentParam, chatSubview, navigateShell, pathname, searchParams, threadParam]);

  const breadcrumbChatConversation = React.useMemo(() => {
    if (activeKey !== "chat" || !chatSubview) return null;
    if (chatSubview === "new-chat" || chatSubview === "tasks" || chatSubview === "feed" || chatSubview === "project-chats") {
      return null;
    }
    const activeList = conversations.filter((conversation) =>
      chatSubview === "group" ? conversation.kind === "group" : conversation.kind === "dm",
    );
    if (chatSelection.conversationId) {
      const matches = (conversation: ChatConversation) =>
        conversation.id === chatSelection.conversationId;
      return activeList.find(matches) ?? conversations.find(matches) ?? null;
    }
    if (chatSelection.agentSlug) {
      return (
        activeList.find(
          (conversation) =>
            conversation.runtimeAgentSlug === chatSelection.agentSlug &&
            conversation.id === `cv_agent_${chatSelection.agentSlug}`,
        ) ??
        activeList.find((conversation) => conversation.runtimeAgentSlug === chatSelection.agentSlug) ??
        null
      );
    }
    return activeList[0] ?? conversations[0] ?? null;
  }, [activeKey, chatSubview, conversations, chatSelection.agentSlug, chatSelection.conversationId]);

  // When a real thread is open (its title differs from the agent's name), the
  // middle crumb becomes the chat partner and the leaf the thread title:
  //   チャット > with {agent} > {thread title}
  // On the agent hub (title === agent name) the crumb stays the subview label.
  const breadcrumbChatAgent =
    breadcrumbChatConversation?.agents[0] &&
    breadcrumbChatConversation.title !== breadcrumbChatConversation.agents[0]
      ? breadcrumbChatConversation.agents[0]
      : null;

  const pinnedChatActive = React.useMemo(() => {
    if (activeKey !== "chat") return false;
    return getPinnedChatConversation(conversations, activeItemLabel) !== null;
  }, [activeKey, activeItemLabel, conversations]);

  React.useEffect(() => {
    if (activeKey !== "chat") return;
    if (chatSubview === "new-chat" || chatSubview === "tasks" || chatSubview === "feed" || chatSubview === "project-chats") return;
    // URL params are the source of truth — don't override an explicit selection.
    if (threadParam || agentParam) return;
    const pinned = getPinnedChatConversation(conversations, activeItemLabel);
    if (!pinned) return;
    setSelectedConversationId(pinned.id);
    setSelectedChatAgentSlug(pinned.threadAgentSlug ?? pinned.runtimeAgentSlug ?? null);
  }, [activeKey, activeItemLabel, agentParam, chatSubview, conversations, threadParam]);

  const driveSubview: DriveSubview | null = React.useMemo(() => {
    if (activeKey !== "drive") return null;
    if (activeItemKey === "drive:Agent files") return "agent-files";
    if (activeItemKey === "drive:files") return "files";
    if (activeItemKey === "drive:Shared with me") return "shared";
    if (activeItemKey === "drive:Trash") return "trash";
    if (activeItemKey === "drive:Storage") return "storage";
    return "agent-files";
  }, [activeKey, activeItemKey]);
  const fileAgent = driveSubview === "agent-files" ? (parsed.fileAgentSlug ?? null) : null;

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Owner names for the palette's agent rows, and its Members rows. Gated on
  // the palette being open — the roster costs one auth lookup per member
  // server-side, and the rows read fine (handle only) for the moment before it
  // lands.
  const { byId: paletteMembers, callerUserId: paletteCallerUserId } = useAgentAccessMembers(paletteOpen);
  // Projects for the palette's Projects rows — same gating: fetched once the
  // palette opens, and the rest of the palette renders fine before it lands.
  const { projects: paletteProjects } = useProjects(paletteOpen);

  const paletteItems: PaletteItem[] = React.useMemo(
    () =>
      buildPaletteItems(
        {
          workspaceSlug,
          // Role-gated module list (Audit is owner/admin-only) — keeps the
          // palette in step with the sidebar rail and mobile nav.
          modules: visibleNavModules(workspaceRole),
          agents: fleetAgents,
          conversations,
          members: paletteMembers,
          callerUserId: paletteCallerUserId,
          projects: paletteProjects,
          t,
        },
        {
          openModule: navigateToModule,
          openChat: navigateToChat,
          openAgent: navigateToAgent,
          openPage: (href) => {
            router.prefetch(href);
            navigateShell(href);
          },
          openHref: navigateShell,
        },
      ),
    [conversations, fleetAgents, navigateShell, navigateToAgent, navigateToChat, navigateToModule, paletteCallerUserId, paletteMembers, paletteProjects, router, t, workspaceRole, workspaceSlug],
  );

  const streamRegistry = useChatStreamRegistry();

  const chatConversationsCtx = React.useMemo(
    () => ({
      conversations,
      setConversations,
      runtimeAgents: chatRuntimeAgents.agents,
      runtimeAgentsLoading: chatRuntimeAgents.loading,
      // `mountedSlugs` is the Supabase-indexed set, which is the exact
      // list `/api/copilotkit/info` returns. Using it (instead of the
      // editor-published `runtimeSlugs`) keeps the chat-page guard in
      // lock-step with what CopilotKit will actually accept.
      runtimeReadySlugs: chatRuntimeAgents.mountedSlugs,
      streamingConversationIds: streamRegistry.streamingConversationIds,
      registerStream: streamRegistry.registerStream,
      unregisterStream: streamRegistry.unregisterStream,
      cancelStream: streamRegistry.cancelStream,
      waitingSessions: chatSessionsPagination.waitingSessions,
      activeSessions: chatSessionsPagination.activeSessions,
      sessionsOlderCursor: chatSessionsPagination.olderCursor,
      sessionsInitialLoading: chatSessionsPagination.initialLoading,
    }),
    [
      chatRuntimeAgents.agents,
      chatRuntimeAgents.loading,
      chatRuntimeAgents.mountedSlugs,
      chatSessionsPagination.initialLoading,
      chatSessionsPagination.olderCursor,
      chatSessionsPagination.waitingSessions,
      chatSessionsPagination.activeSessions,
      conversations,
      streamRegistry.streamingConversationIds,
      streamRegistry.registerStream,
      streamRegistry.unregisterStream,
      streamRegistry.cancelStream,
    ],
  );

  return (
    <ChatConversationsContext.Provider value={chatConversationsCtx}>
    {isLocalEdition() && <MacMeetingPrompts workspaceSlug={workspaceSlug} agents={chatRuntimeAgents.agents} mounted={chatRuntimeAgents.mountedSlugs} />}
    <RuntimeSleepProvider>
    <SidebarProvider
      style={
        {
          "--sidebar-width": `${sidebarWidth}px`,
        } as React.CSSProperties
      }
      className={cn("h-svh min-h-0 overflow-hidden", className)}
      {...MAC_CHROME_PAGE}
    >
      <div className="hidden md:block">
        <AppSidebar
          activeKey={activeKey}
          activeItemKey={sidebarActiveItemKey}
          onNavChange={navigateToModule}
          onItemChange={navigateToItem}
          conversations={conversations}
          selectedConversationId={chatSelection.conversationId}
          selectedAgentSlug={chatSelection.agentSlug}
          onOpenConversation={navigateToChat}
          onPrefetchNav={prefetchModule}
          onPrefetchItem={prefetchItem}
          onPrefetchConversation={prefetchChat}
          onOpenAgentSettings={navigateToAgent}
          runtimeAgentsLoading={sidebarAgentsLoading}
          unreadNotificationCount={unreadNotificationCount}
          moduleHints={moduleHints}
          workspaceRole={workspaceRole}
          onOpenSpecialistCategory={navigateToSpecialistCategory}
          activeSpecialistCategory={specialistCategory}
          onOpenFileAgent={navigateToFileAgent}
          activeFileAgent={fileAgent}
          panelOverride={projectPanelOverride ?? inboxPanelOverride}
        />
      </div>

      {activeKey === "chat" && <FeedLiveUpdates />}
      <SidebarResizeHandle onResize={setSidebarWidth} />

      {/* On mobile this reserves room for the fixed bottom nav below (its
          4.5rem — the 1rem grabber row plus the 3.5rem tab row — plus the
          iPhone home-indicator inset it pads itself by) so page content (e.g.
          the chat composer) isn't hidden behind it; desktop has no bottom bar. */}
      <SidebarInset className="min-h-0 min-w-0 overflow-hidden pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <MacPageBand />
        <MobileShellHeader actionsRef={setMobileHeaderActions} onSearch={() => setPaletteOpen(true)} />
        <SecurityBanner incident={data.workspace.incident} />
        <CostGuardBanner
          burn={data.workspace.burnPerHour}
          cap={data.workspace.burnCapPerHour}
        />
        <ShellHeaderRow
          phoneCollapsed={
            // On a phone the crumb row collapses to one label that most views
            // already print as their own heading (WorkspacePage, the team
            // table, settings, projects, an agent's page…), so it steps aside
            // there (the Drive browser too — its folder breadcrumb is the
            // title). It stays where it is the only title — an open
            // conversation (agent + thread title) and the audit pages — and
            // always while the agent computer sleeps, when it is the wake
            // surface (ShellHeaderRow handles that part).
            !(
              !agentDetailOpen &&
              !openProjectId &&
              !hqManageSubview &&
              ((activeKey === "chat" && Boolean(chatSelection.conversationId)) ||
                activeKey === "audit")
            )
          }
        >
          {/* min-w-0 is load-bearing: without it the sleep notice's long
              sentence can't shrink/truncate and shoves the Wake button off
              the right edge of the header. */}
          <div className="flex min-w-0 flex-1 items-center gap-2 pl-4 pr-3">
            {/* While the runtime sleeps the breadcrumb (and the search box
                below) step aside so the wake notice owns the whole row —
                navigation context is noise next to "wake it first". */}
            <HiddenWhileAsleep>
              <ShellBreadcrumb
                moduleLabel={activeModule.label}
                itemLabel={
                  openProjectId
                    ? // A project the caller can't read has no name to show —
                      // the crumb says "Project" rather than skeleton forever.
                      (openProjectDetail?.project.name ?? (openProjectDenied ? t("Project") : "…"))
                    : standaloneTaskOpen
                      ? taskDetail.agent?.name ?? t("Tasks")
                    : breadcrumbChatAgent
                      ? t("with {participants}", { participants: breadcrumbChatAgent })
                      : agentDetailLabel
                }
                itemLoading={
                  showAgentDetailSkeleton ||
                  Boolean(openProjectId && !openProjectDetail && !openProjectDenied)
                }
                detailLabel={breadcrumbChatConversation?.title ?? null}
                moduleHref={breadcrumbModuleHref}
                onModuleClick={onBreadcrumbModuleClick}
                onItemClick={
                  openProjectId
                    ? () =>
                        updateShellUrl(
                          projectUrl(workspaceSlug || null, openProjectId, "overview"),
                        )
                    : standaloneTaskOpen && taskDetail.agentChatHref
                      ? () => updateShellUrl(taskDetail.agentChatHref!)
                    : specialistCategory
                      ? () => navigateToSpecialistCategory(null)
                      : undefined
                }
                trail={
                  standaloneTaskOpen
                    ? taskBreadcrumbTrail
                    : specialistCategory
                      ? // 人材 > タレントプール > バックオフィス: the filter is the
                        // current location, so it rides as the leaf; the Talent
                        // pool crumb goes back to every specialist.
                        [{ label: t(specialistCategory) }]
                      : projectBreadcrumbTrail
                }
              />
            </HiddenWhileAsleep>
            {/* Workspace-wide wake notice: rides INSIDE the breadcrumb row
                instead of a dedicated banner bar — the sleep state is ambient
                workspace info, not worth a full row. No-op while the runtime
                is awake. */}
            <RuntimeSleepGate />
          </div>
          <div className="flex shrink-0 items-center gap-2 px-3">
            {/* A meeting recording running anywhere in this tab: leads back to its chat. */}
            <MeetingRecordingPill />
            <HiddenWhileAsleep allowWhileSleeping={activeKey === "chat" && (chatSubview === "feed" || chatSubview === "project-chats")}>
              {/* One contextual search: inside a project it searches that
                  project's pages and tables; on a drive listing it filters the
                  files in view (via the URL's `?q=`); elsewhere it opens the
                  global command palette (⌘K works everywhere). */}
              {activeKey === "chat" && chatSubview === "feed" ? <FeedSearchButton /> : openProjectId ? (
                <div className="hidden md:block">
                  <ProjectSearch
                    key={openProjectId}
                    projectId={openProjectId}
                    onSelect={(hitPath, query) => {
                      const href = projectSearchHitUrl(workspaceSlug || null, openProjectId, hitPath, query);
                      if (href === `${window.location.pathname}${window.location.search}`) {
                        window.dispatchEvent(new Event("agent-os:reveal-search"));
                      } else updateShellUrl(href);
                    }}
                  />
                </div>
              ) : activeKey === "drive" &&
                (driveSubview === "files" ||
                  // Under the sign-in notice there is nothing to search.
                  (driveSubview === "shared" && !isLocalEdition()) ||
                  driveSubview === "trash") ? (
                <div className="hidden md:block">
                  <DriveSearch key={`${driveSubview}:${searchParams.get("folder") ?? ""}`} searchParams={searchParams} />
                </div>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPaletteOpen(true)}
                  className="hidden h-8 gap-2 text-muted-foreground md:inline-flex"
                >
                  <Search className="size-3.5" />
                  <span>{t("Search")}</span>
                  <span className="ml-2 inline-flex items-center gap-0.5">
                    <kbd className="rounded border bg-muted px-1 py-0.5 text-[10px]">
                      ⌘
                    </kbd>
                    <kbd className="rounded border bg-muted px-1 py-0.5 text-[10px]">
                      K
                    </kbd>
                  </span>
                </Button>
              )}
            </HiddenWhileAsleep>
            <div ref={setDesktopHeaderActions} className="hidden shrink-0 items-center empty:hidden md:flex" />
          </div>
        </ShellHeaderRow>

        <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
          {/* Foreground keep-alive: while this tab is visible, refresh the
              runtime's idle clock so an actively-open session never gets swept
              mid-use. Self-disables when scale-to-zero is off. */}
          <RuntimeHeartbeat />
          {/* An agent's page is reachable from anywhere (HQ roster, Team
              table, palette, deep link) and always renders the same, so it is
              resolved before any module switch rather than inside one. */}
          {agentDetailOpen ? (
            showAgentDetailSkeleton ? (
              <AgentDetailSkeleton />
            ) : (
              <AgentDetail
                agent={selectedAgent}
                agents={fleetAgents}
                runtimeAgentsLoading={runtimeAgents.loading}
                onBack={navigateBackToFleet}
                onChat={(agentSlug) => navigateToChat(`cv_agent_${agentSlug}`)}
                onAgentSaved={() => runtimeAgents.refreshAgents().then(() => undefined)}
              />
            )
          ) : hqManageSubview ? (
            // Members and Skills are tabs of ONE view, so the skill library
            // renders inside HQ's shell (tab bar intact) rather than as a
            // page that replaces it.
            <TeamView
              tab={hqManageSubview}
              agents={fleetAgents}
              runtimeState={runtimeAgents}
              initialFilter={teamFilter}
              onOpen={navigateToAgent}
              onChat={(agentSlug) => navigateToChat(`cv_agent_${agentSlug}`)}
              onBrowseSpecialists={() => navigateToSpecialistCategory(null)}
            />
          ) : activeKey === "chat" && chatSubview ? (
            <ChatPage
              subview={chatSubview}
              selectedConversationId={chatSelection.conversationId}
              selectedAgentSlug={chatSelection.agentSlug}
              onSelectConversation={selectChatConversation}
              showConversationSwitcher={!pinnedChatActive}
              mobileHeaderActions={mobileHeaderActions}
              desktopHeaderActions={desktopHeaderActions}
              taskTicketId={parsed.taskTicketId}
              feedChannelId={parsed.feedChannelId ?? null}
              onSelectFeedChannel={(nextChannelId) =>
                navigateShell(
                  `${buildModuleUrl(workspaceSlug, "chat", "Groups")}/${encodeURIComponent(nextChannelId)}`,
                )
              }
            />
          ) : activeKey === "inbox" && inboxSubview ? (
            inboxSubview === "notifications" ? (
              // Two panes: the list is in the left column
              // (`inboxPanelOverride`), and this is the wide area, opening
              // what the picked notification is about.
              <InboxNotificationsPage onOpenConversation={navigateToChat} />
            ) : (
              <InboxPage
                subview={inboxSubview}
                onOpenConversation={navigateToChat}
              />
            )
          ) : activeKey === "agents" ? (
            // Talent is the hiring surface only — the fleet, its filters, the
            // skill library live in HQ (`/hq/team`, `/hq/skills`);
            // MCP tools moved to Settings.
            <IntegrationsPage category={specialistCategory} specialist={openSpecialist} />
          ) : activeKey === "drive" && driveSubview ? (
            <DrivePage
              subview={driveSubview}
              searchParams={searchParams}
              fileAgentSlug={fileAgent}
              onOpenFileAgent={navigateToFileAgent}
            />
          ) : activeKey === "audit" ? (
            // Audit is owner/admin-only (the nav hides it for members; this
            // covers deep links). While the role is still resolving (null)
            // render nothing so admins don't see the notice flash.
            workspaceRole === "owner" || workspaceRole === "admin" ? (
              activeItemKey === "audit:Overview" ? (
                <AuditOverviewPage />
              ) : activeItemKey === "audit:Skills" ? (
                // Legacy `/audit/skills` deep links (the library moved to
                // `/agents/skills` — see VIRTUAL_ITEM_LABELS in navigation.tsx).
                <SkillsLibraryPage agents={fleetAgents} />
              ) : activeItemKey === "audit:Workspace" ? (
                // The "Files" item — its slug pins the pre-rename key.
                <AuditWorkspacePage />
              ) : activeItemKey === "audit:Tools" ? (
                <AuditToolsPage />
              ) : activeItemKey === "audit:MCP connections" ? (
                <AuditMcpPage />
              ) : (
                <AuditTracesPage />
              )
            ) : workspaceRole === null ? null : (
              <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
                {t("Audit is available to agent computer owners and admins.")}
              </div>
            )
          ) : activeKey === "settings" && activeItemKey === "settings:mcp" ? (
            <McpToolsPage />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Runtime" ? (
            <MastraRuntimeSettings key={workspaceSlug} />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:CLI tools" ? (
            <RuntimeToolsSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Data retention" ? (
            <DataRetentionSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Providers" ? (
            // The plans and model keys. A local edition also shows Codex and
            // Claude Code as they are set up on the Mac.
            isLocalEdition() ? <LocalProvidersSettings /> : <CloudProvidersSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Keychain" ? (
            <WorkspaceKeychainSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Egress allowlist" ? (
            <RuntimeEgressSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Account" ? (
            <AccountProfileSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Members" ? (
            <WorkspaceMembersSettings />
          ) : activeKey === "settings" &&
            activeItemKey === "settings:Embed" ? (
            <WorkspaceEmbedSettings />
          ) : activeKey === "projects" ? (
            <ProjectsModule
              workspaceSlug={workspaceSlug || null}
              projectId={parsed.projectId ?? null}
              projectTab={parsed.projectTab ?? null}
              projectPath={parsed.projectPath ?? null}
            />
          ) : (
            <ModulePlaceholder module={activeModule} />
          )}
        </div>
      </SidebarInset>

      <Drawer
        open={isMobilePanelOpen}
        onOpenChange={setIsMobilePanelOpen}
        dismissible
      >
        <DrawerContent className="h-[85svh] overflow-hidden data-[vaul-drawer-direction=bottom]:max-h-[85svh] md:hidden">
          <DrawerHeader className="shrink-0">
            <DrawerTitle>{t(activeModule.label)}</DrawerTitle>
          </DrawerHeader>
          {/* This is the drawer's scroll owner. A bounded, shrinkable body is
              required: max-height on the sheet alone just clips a long roster.
              Keep list swipes native; the header still drags to dismiss. */}
          <div data-vaul-no-drag className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))]">
            {projectPanelOverride ?? (
            <ModulePanel
              onFeedNavigate={() => setIsMobilePanelOpen(false)}
              module={activeModule}
              activeItemKey={sidebarActiveItemKey}
              onSelectItem={(key) => {
                navigateToItem(key);
                setIsMobilePanelOpen(false);
              }}
              conversations={conversations}
              selectedConversationId={chatSelection.conversationId}
              selectedAgentSlug={chatSelection.agentSlug}
              onOpenConversation={(conversationId, slug) => {
                navigateToChat(conversationId, slug);
                setIsMobilePanelOpen(false);
              }}
              onPrefetchItem={prefetchItem}
              onPrefetchConversation={prefetchChat}
              onOpenAgentSettings={(agentSlug) => {
                navigateToAgent(agentSlug);
                setIsMobilePanelOpen(false);
              }}
              runtimeAgentsLoading={
                activeModule.id === "chat" ? sidebarAgentsLoading : false
              }
              onOpenSpecialistCategory={(category) => {
                navigateToSpecialistCategory(category);
                setIsMobilePanelOpen(false);
              }}
              activeSpecialistCategory={specialistCategory}
              onOpenFileAgent={(agentSlug) => {
                navigateToFileAgent(agentSlug);
                setIsMobilePanelOpen(false);
              }}
              activeFileAgent={fileAgent}
            />
            )}
          </div>
        </DrawerContent>
      </Drawer>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        // A swipe UP anywhere on the bar opens the module panel — the same
        // gesture, reversed, that closes the drawer. Touch only: the bar is
        // hidden on pointer devices anyway, and a mouse drag would be noise.
        onPointerDown={(e) => {
          if (e.pointerType === "touch") tabBarSwipeStartY.current = e.clientY;
        }}
        onPointerMove={(e) => {
          const startY = tabBarSwipeStartY.current;
          if (startY === null) return;
          if (startY - e.clientY > 24) {
            tabBarSwipeStartY.current = null;
            setIsMobilePanelOpen(true);
          }
        }}
        onPointerUp={() => {
          tabBarSwipeStartY.current = null;
        }}
        onPointerCancel={() => {
          tabBarSwipeStartY.current = null;
        }}
      >
        {/* The grabber: the sheet-handle pill people already know from bottom
            sheets, tappable as a whole row. It says "there is more up here" —
            the tabs themselves only navigate, and tapping the active tab (the
            other way in) is not something anyone discovers on their own. */}
        <button
          type="button"
          onClick={() => setIsMobilePanelOpen(true)}
          aria-label={t("Open the {module} menu", { module: t(activeModule.label) })}
          className="flex h-4 w-full touch-none items-center justify-center"
        >
          <span aria-hidden className="h-1 w-9 rounded-full bg-muted-foreground/35" />
        </button>
        {/* `touch-pan-x`: the row scrolls sideways itself, and a vertical pull
            must reach the nav's pointer handlers instead of being eaten as a
            scroll attempt. */}
        <div className="flex touch-pan-x overflow-x-auto">
          {visibleNavModules(workspaceRole).map((module) => {
            const Icon = module.icon;
            const isActive = module.id === activeKey;
            const unreadCount =
              module.id === "inbox" ? unreadNotificationCount : 0;
            const hint = moduleHints[module.id];
            return (
              <button
                key={module.id}
                type="button"
                onClick={() => {
                  // A tap lands on the module; tapping the ACTIVE tab again opens
                  // its panel (sub-pages, the conversation list). Opening the
                  // drawer on every tap covered the page just navigated to.
                  if (isActive) {
                    setIsMobilePanelOpen(true);
                  } else {
                    navigateToModule(module.id);
                  }
                }}
                onFocus={() => prefetchModule(module.id)}
                onMouseEnter={() => prefetchModule(module.id)}
                className={cn(
                  "relative flex min-w-[72px] flex-1 shrink-0 flex-col items-center gap-1 py-2 text-[11px]",
                  isActive
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
                aria-label={t(module.label)}
              >
                <span className="relative">
                  <Icon className="h-5 w-5" />
                  {unreadCount > 0 ? (
                    <span
                      aria-label={`${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}`}
                      className="absolute -right-1 -top-1 size-2 rounded-full bg-sky-500 ring-2 ring-background"
                    />
                  ) : hint ? (
                    <span
                      aria-label={hint}
                      className="absolute -right-1 -top-1 size-2 rounded-full bg-sky-500 ring-2 ring-background"
                    />
                  ) : null}
                </span>
                {/* The short tab label where there is one; `truncate` so a
                    long translation clips inside its own tab instead of
                    running into the next one. */}
                <span className="max-w-full truncate">
                  {t(module.tabLabel ?? module.label)}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        items={paletteItems}
      />
    </SidebarProvider>
    </RuntimeSleepProvider>
    </ChatConversationsContext.Provider>
  );
}


/**
 * The breadcrumb header row. While the workspace runtime sleeps it takes an
 * amber warning tint, so the whole row reads as the sleep surface that hosts
 * the inline wake notice — sleep blocks the agents, so it wants the warning
 * tone rather than a calm one. Split out because the sleep state lives in
 * RuntimeSleepProvider, which mounts inside the shell component's own return.
 */
function ShellHeaderRow({
  phoneCollapsed = false,
  children,
}: {
  /**
   * Hide the row below the `md` breakpoint. Ignored while the runtime sleeps
   * or boots: the row is then the wake surface, and a phone needs it most.
   */
  phoneCollapsed?: boolean;
  children: React.ReactNode;
}) {
  const { sleeping, starting } = useRuntimeSleeping();
  // Held through the boot window too, so the row returns to normal exactly
  // when the runtime is actually serving again.
  const wakeSurface = sleeping || starting;
  // Header search results must clear page/app controls (z-20/z-30), while
  // portaled menus and dialogs (z-50) still sit above the shell.
  return (
    <header
      {...MAC_DRAG}
      className={cn(
        "sticky top-0 z-40 flex h-14 shrink-0 items-center gap-2 bg-background transition-colors",
        wakeSurface && "border-b border-amber-500/30 bg-amber-500/10 dark:bg-amber-500/15",
        phoneCollapsed && !wakeSurface && "max-md:hidden",
      )}
    >
      {children}
    </header>
  );
}

/**
 * Hides its children while the runtime sleeps, so the header row's breadcrumb
 * and search box yield the space to the inline wake notice. They return as
 * soon as a wake starts (the boot window keeps the row's tint, not the gap).
 * Split out for the same reason as ShellHeaderRow: the sleep state lives in
 * RuntimeSleepProvider, which mounts inside the shell component's own return.
 */
function HiddenWhileAsleep({ children, allowWhileSleeping = false }: { children: React.ReactNode; allowWhileSleeping?: boolean }) {
  const { sleeping } = useRuntimeSleeping();
  if (sleeping && !allowWhileSleeping) return null;
  return <>{children}</>;
}
