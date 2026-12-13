"use client";

import { displayAgentHandle } from "@/lib/agents/handle-display";
import { FeedNavigation } from "@/components/feed/feed-navigation";
import { ProjectChatNavigation } from "@/components/projects/project-chat-navigation";
import { TaskNavigation } from "@/components/tasks/task-navigation";
import { useFeedLocation } from "@/components/feed/feed-location";
import { Tabs } from "@base-ui/react/tabs";
import { motion } from "framer-motion";
import { ChevronRight, ListTree, Moon, Search, Settings2, X } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { ConceptMark } from "@/components/agent-art/agent-avatar";
import { conceptKeyForCategory } from "@/components/agent-art/blob";
import { AgentBusyDot } from "@/components/agents/agent-busy-dot";
import { SharedAgentIndicator } from "@/components/agents/shared-agent-indicator";
import { useChatConversations } from "@/components/chat/context";
import { groupAgentThreads } from "@/components/shell/agent-thread-counts";
import { AgentThreadIndicators } from "@/components/shell/agent-thread-indicators";
import { ChatRailFilter } from "@/components/chat/chat-rail-filter";
import { useAgentActiveRuns } from "@/components/agents/canvas/use-agent-active-runs";
import { useAgentUnread } from "@/components/shell/use-agent-unread";
import { AgentIcon, GroupChatIcon, PinIcon, ProjectsIcon, TasksIcon } from "@/components/icons/emblems";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { matchesHqSearch, matchesHqSearchOnlyByHandle } from "@/components/shell/hq-search";
import { isPinnedThread } from "@/components/shell/palette-items";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { useToggleThreadPin } from "@/components/chat/use-toggle-thread-pin";
import { NavUser } from "@/components/shell/chrome";
import { MacWindowBand } from "@/components/shell/mac-window";
import { LocalUpdateRailButton } from "@/components/local/local-update-rail-button";
import { MissingKeysRailButton } from "@/components/shell/missing-keys-rail-button";
import { TASKS_ITEM_KEY, buildAgentDetailUrl, buildAgentFilesUrl, buildSpecialistCategoryUrl, getItemKey, navModules, visibleNavModules, type ModuleId, type NavModule } from "@/components/shell/navigation";
import { useWorkspaceMembers } from "@/components/agents/canvas/use-workspace-members";
import { useFileRoster } from "@/components/files/use-file-roster";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import type { ChatConversation } from "@/components/shell/types";
import { isLeaderName, isVisibleTeamAgent } from "@/lib/agents/display-order";
import { OFFERED_SPECIALIST_TEMPLATES } from "@/lib/specialists/local-edition";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

// Preferred display order for the specialist categories; anything not listed
// (a category added to a template later) appends after, in template order.
const SPECIALIST_CATEGORY_ORDER = ["Productivity", "Communication", "Back office", "Operations"];

// Distinct specialist categories, in the preferred order above.
// Displayed verbatim (English) to match the specialist catalog cards.
const SPECIALIST_CATEGORIES: string[] = Array.from(
  new Set(OFFERED_SPECIALIST_TEMPLATES.map((tpl) => tpl.category)),
).sort((a, b) => {
  const ia = SPECIALIST_CATEGORY_ORDER.indexOf(a);
  const ib = SPECIALIST_CATEGORY_ORDER.indexOf(b);
  return (ia === -1 ? SPECIALIST_CATEGORY_ORDER.length : ia) -
    (ib === -1 ? SPECIALIST_CATEGORY_ORDER.length : ib);
});

// How many specialists each category holds, shown beside its row so you can
// see a category's size before opening it. The gallery lists every template,
// so these match the cards a click reveals.
const SPECIALIST_CATEGORY_COUNTS = OFFERED_SPECIALIST_TEMPLATES.reduce<Map<string, number>>(
  (counts, tpl) => counts.set(tpl.category, (counts.get(tpl.category) ?? 0) + 1),
  new Map(),
);

// A cmd/ctrl/shift/alt or middle click on a category row is left to the
// browser (new tab, new window) via the row's real `href`; only a plain click
// navigates in place.
function isPlainLeftClick(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * Drive's agent files as nav rows: "All agents", then each agent the person
 * can run (the same list the page offers). In the cloud, agents someone else
 * owns follow under "Shared agents" when the person also has their own; a
 * personal edition has one person, so it is one list.
 */
function DriveAgentNav({
  allActive,
  activeAgentSlug,
  onOpenAgent,
}: {
  allActive: boolean;
  activeAgentSlug: string | null;
  onOpenAgent?: (agentSlug: string | null) => void;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const roster = useFileRoster();
  const { callerUserId } = useWorkspaceMembers();
  const agents = (roster.data ?? []).filter((agent) => agent.canRun);
  const owned = agents.filter((agent) => agent.ownerUserId === callerUserId);
  const shared = agents.filter((agent) => agent.ownerUserId !== callerUserId);
  const groups =
    isLocalEdition() || !owned.length || !shared.length
      ? [{ name: null, items: agents }]
      : [
          { name: "My agents", items: owned },
          { name: "Shared agents", items: shared },
        ];
  const row = (agentSlug: string | null, isActive: boolean, title: string, children: React.ReactNode) => (
    <SidebarMenuItem
      key={agentSlug ?? ""}
      className="min-w-0 text-muted-foreground hover:text-foreground"
    >
      <SidebarMenuButton
        render={
          <a
            href={buildAgentFilesUrl(workspaceSlug || null, agentSlug)}
            title={title}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              onOpenAgent?.(agentSlug);
            }}
          />
        }
        isActive={isActive}
        className="min-w-0 px-2"
      >
        {children}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
  // A sublabel sits between lists, never inside one: a <ul> holds only rows.
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <SidebarMenu>
        {row(
          null,
          allActive,
          t("All agents"),
          <>
            <span className="flex size-[22px] shrink-0 items-center justify-center">
              <AgentIcon />
            </span>
            <span className="min-w-0 truncate">{t("All agents")}</span>
          </>,
        )}
      </SidebarMenu>
      {roster.isPending ? (
        <SidebarMenu>
          {[0, 1, 2].map((i) => (
            <SidebarMenuItem key={`loading-${i}`} className="px-2 py-1.5">
              <Skeleton className="h-5 w-full" />
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      ) : (
        groups.map((group) => (
          <React.Fragment key={group.name ?? "agents"}>
            {group.name && (
              <SidebarGroupLabel className="mt-2 min-w-0 truncate text-[11px] font-medium text-muted-foreground">
                {t(group.name)}
              </SidebarGroupLabel>
            )}
            <SidebarMenu>
              {group.items.map((agent) =>
                row(
                  agent.slug,
                  activeAgentSlug === agent.slug,
                  agent.name,
                  <>
                    <span className="size-6 shrink-0 md:size-[22px]">
                      <AgentAvatar slug={agent.slug} name={agent.name} px={24} className="size-full!" />
                    </span>
                    <span className="min-w-0 truncate">{agent.name}</span>
                  </>,
                ),
              )}
            </SidebarMenu>
          </React.Fragment>
        ))
      )}
    </div>
  );
}

/**
 * The rendered size of a category mark, in CSS pixels.
 *
 * Above the 16 px rail floor because two of these emblems — the mortarboard and
 * the awning — go muddy there, and because a colour mark is doing identity work
 * rather than wayfinding: it should read as an object, not a bullet.
 */
const SPECIALIST_MARK_PX = 22;

type AgentFilter = "all" | "personal" | "shared";
type DirectoryTab = "groups" | "agents" | "projects" | "tasks";
const AGENT_FILTERS = [
  { value: "all", label: "All" },
  { value: "personal", label: "Personal" },
  { value: "shared", label: "Shared" },
] as const;

// Use the same distinction for the filter and the row's sharing marker:
// agents shared with me (including legacy unowned agents), or mine made public.
function isSharedAgent(conversation: ChatConversation): boolean {
  return !conversation.agentIsOwner || conversation.agentRunVisibility === "public";
}

/** A crumb rendered after the item/detail crumbs. Labels are shown verbatim —
 * the caller translates static labels; leaf titles are user content. */
export type ShellBreadcrumbTrailCrumb = {
  label: string;
  onClick?: () => void;
};

export interface ShellBreadcrumbProps {
  className?: string;
  moduleLabel: string;
  itemLabel: string;
  detailLabel?: string | null;
  itemLoading?: boolean;
  /** Where the module crumb navigates (its default item, e.g. /agents/workspace). */
  moduleHref?: string;
  onModuleClick?: () => void;
  /** Makes the item crumb clickable (used when `detailLabel` or `trail` carries
   * deeper crumbs, e.g. プロジェクト > <project> > ページ — the project crumb
   * goes back to its landing surface). */
  onItemClick?: () => void;
  /** Crumbs after the item/detail (e.g. a project's open tab, then its open
   * page/table). The last one renders as the current page; earlier ones are
   * links when they carry `onClick`. */
  trail?: ShellBreadcrumbTrailCrumb[];
}

export function ShellBreadcrumb({
  className,
  moduleLabel,
  itemLabel,
  detailLabel,
  itemLoading = false,
  moduleHref = "#",
  onModuleClick,
  onItemClick,
  trail = [],
}: ShellBreadcrumbProps) {
  const t = useT();
  // On the chat module's landing page the module label and the item label
  // are both "Agent Headquarters" — drop the module crumb rather than show
  // "HQ > HQ" (the item crumb stays; it's the only one visible on mobile).
  const moduleCrumbDuplicate = !itemLoading && itemLabel === moduleLabel;
  return (
    <Breadcrumb className={cn("min-w-0", className)}>
      {/* One line always: a crumb that does not fit is cut short, not dropped to a second row of the header. */}
      <BreadcrumbList className="flex-nowrap whitespace-nowrap">
        {!moduleCrumbDuplicate && (
          <>
            <BreadcrumbItem className="hidden md:block">
              <BreadcrumbLink
                href={moduleHref}
                onClick={
                  onModuleClick
                    ? (e) => {
                        e.preventDefault();
                        onModuleClick();
                      }
                    : undefined
                }
              >
                {t(moduleLabel)}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="hidden md:block" />
          </>
        )}
        <BreadcrumbItem className="min-w-0 [&>*]:block [&>*]:truncate">
          {onItemClick && (detailLabel || trail.length > 0) ? (
            <BreadcrumbLink
              href="#"
              onClick={(e) => {
                e.preventDefault();
                onItemClick();
              }}
            >
              {itemLoading ? <Skeleton className="h-4 w-36 rounded" /> : t(itemLabel)}
            </BreadcrumbLink>
          ) : (
            <BreadcrumbPage>
              {itemLoading ? (
                <Skeleton className="h-4 w-36 rounded" />
              ) : (
                t(itemLabel)
              )}
            </BreadcrumbPage>
          )}
        </BreadcrumbItem>
        {detailLabel ? (
          <>
            <BreadcrumbSeparator className="hidden md:block" />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="flex min-w-0 items-center gap-2">
                <span className="max-w-[36vw] truncate font-medium text-foreground">
                  {t(detailLabel)}
                </span>
              </BreadcrumbPage>
            </BreadcrumbItem>
          </>
        ) : null}
        {trail.map((crumb, index) => {
          const isLeaf = index === trail.length - 1;
          return (
            // Like the module crumb, only the leaf survives on mobile — the
            // intermediate crumbs are wayfinding, not the current location.
            <React.Fragment key={`${index}:${crumb.label}`}>
              <BreadcrumbSeparator className="hidden md:block" />
              <BreadcrumbItem className={cn("min-w-0", !isLeaf && "hidden md:block")}>
                {!isLeaf && crumb.onClick ? (
                  <BreadcrumbLink
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      crumb.onClick?.();
                    }}
                  >
                    {crumb.label}
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage className="flex min-w-0 items-center gap-2">
                    <span className="max-w-[36vw] truncate font-medium text-foreground">
                      {crumb.label}
                    </span>
                  </BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </React.Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export interface ModulePanelProps {
  className?: string;
  /** In the desktop sidebar, not the phone's drawer. */
  desktopSidebar?: boolean;
  module: NavModule;
  activeItemKey: string;
  onSelectItem: (key: string) => void;
  conversations?: ChatConversation[];
  selectedConversationId?: string | null;
  selectedAgentSlug?: string | null;
  onOpenConversation?: (conversationId: string, agentSlug?: string) => void;
  onPrefetchItem?: (key: string) => void;
  onPrefetchConversation?: (conversationId: string) => void;
  /** Hover action on a roster row — opens that agent's page (HQ → Team → agent). */
  onOpenAgentSettings?: (agentSlug: string) => void;
  runtimeAgentsLoading?: boolean;
  /** Open the specialist catalog filtered to a category (null = all). */
  onOpenSpecialistCategory?: (category: string | null) => void;
  /** The category the specialist catalog is currently filtered to, for highlight. */
  activeSpecialistCategory?: string | null;
  /** Open Drive's files for one agent (null = every agent's). */
  onOpenFileAgent?: (agentSlug: string | null) => void;
  /** The agent whose files Drive shows, for highlight. */
  activeFileAgent?: string | null;
  onFeedNavigate?: () => void;
}

export function ModulePanel({
  className,
  desktopSidebar = false,
  module,
  activeItemKey,
  onSelectItem,
  conversations = [],
  selectedConversationId = null,
  selectedAgentSlug = null,
  onOpenConversation,
  onPrefetchItem,
  onPrefetchConversation,
  runtimeAgentsLoading = false,
  onOpenSpecialistCategory,
  activeSpecialistCategory = null,
  onOpenFileAgent,
  activeFileAgent = null,
  onOpenAgentSettings,
  onFeedNavigate,
}: ModulePanelProps) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { waitingSessions, activeSessions, streamingConversationIds } = useChatConversations();
  const organizationOpen = activeItemKey === "chat:team";
  const organizationTarget = organizationOpen ? "chat:start-chat" : "chat:team";
  const organizationActionLabel = t(organizationOpen ? "Back to chats" : "View agent organization");
  // When the runtime is scaled to zero, mark the agent list asleep — the agents
  // can't run until it wakes. All agents share one runtime, so this is a single
  // indicator on the section header rather than a per-row badge.
  const { sleeping } = useRuntimeSleeping();
  // Who's working right now, for the live dot on each Agent Members row — the
  // same signal, from the same poll, as the org chart's card dot. Only the HQ
  // module lists agents, so only it pays for the poll.
  const { bySlug: activeRunsBySlug } = useAgentActiveRuns({
    enabled: module.id === "chat",
  });
  // Replies nobody has read yet, per agent — the thread rows' unread dot,
  // rolled up onto the agent so a reply from an agent whose panel isn't open
  // is still visible from here.
  const { bySlug: unreadBySlug, threads: unreadThreads } = useAgentUnread({ enabled: module.id === "chat" });
  const threadActivity = React.useMemo(
    () => module.id === "chat"
      ? groupAgentThreads(waitingSessions, activeSessions, conversations, streamingConversationIds, unreadThreads)
      : undefined,
    [module.id, waitingSessions, activeSessions, conversations, streamingConversationIds, unreadThreads],
  );
  // The tab follows the open page: a group selects Groups, an agent's chat
  // selects Agents, so the highlighted row is in view. A tab click sticks
  // until the page changes; pages that are neither keep the current tab, and
  // each agent computer starts on Agents. A group's id lives in the path.
  const { pathname: locationPath, params: locationParams } = useFeedLocation();
  const routeTab: DirectoryTab | null =
    activeItemKey === "chat:project-chats" ? "projects"
    : activeItemKey === "chat:feed" ? "groups"
    : activeItemKey === TASKS_ITEM_KEY ? "tasks"
    : selectedAgentSlug ? "agents" : null;
  const routePage =
    routeTab === "projects" ? `${locationPath}?${locationParams}`
    : routeTab === "groups" || routeTab === "tasks" ? locationPath
    : routeTab === "agents" ? selectedAgentSlug : null;
  const [directoryTabState, setDirectoryTabState] = React.useState<{
    workspaceSlug: string;
    routePage: string | null;
    value: DirectoryTab;
  }>({ workspaceSlug, routePage, value: routeTab ?? "agents" });
  let directoryTab = directoryTabState.value;
  if (
    directoryTabState.workspaceSlug !== workspaceSlug ||
    directoryTabState.routePage !== routePage
  ) {
    directoryTab =
      routeTab ?? (directoryTabState.workspaceSlug === workspaceSlug ? directoryTabState.value : "agents");
    setDirectoryTabState({ workspaceSlug, routePage, value: directoryTab });
  }
  const [groupsUnread, setGroupsUnread] = React.useState(false);
  const [agentFilterState, setAgentFilterState] = React.useState<{
    workspaceSlug: string | null;
    value: AgentFilter;
  }>({ workspaceSlug, value: "all" });
  const agentFilter = agentFilterState.workspaceSlug === workspaceSlug ? agentFilterState.value : "all";
  const setAgentFilter = (value: AgentFilter) => setAgentFilterState({ workspaceSlug, value });
  const [directorySearch, setDirectorySearch] = React.useState({ workspaceSlug, query: "" });
  const searchQuery = directorySearch.workspaceSlug === workspaceSlug ? directorySearch.query : "";
  const searching = module.id === "chat" && searchQuery.trim().length > 0;
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const setSearchQuery = (query: string) => setDirectorySearch({ workspaceSlug, query });
  const clearSearch = () => {
    setSearchQuery("");
    searchInputRef.current?.focus();
  };
  const [pinnedOpen, setPinnedOpen] = React.useState(true);
  // Clicking a pinned row's pin asks before unpinning it.
  const [threadToUnpin, setThreadToUnpin] = React.useState<ChatConversation | null>(null);
  const toggleThreadPin = useToggleThreadPin();
  // Open/closed state for generic `collapsible` sections (e.g. Shared items),
  // keyed by section title. Absent = open (sections default to expanded).
  const [collapsedSections, setCollapsedSections] = React.useState<
    Record<string, boolean>
  >({});
  // Newest backing-session activity per agent slug, keyed off the raw
  // `lastMessageAt` carried on real session conversations. ISO strings sort
  // lexicographically in chronological order, so a string max is a time max.
  const lastActivityBySlug = React.useMemo(() => {
    const map = new Map<string, string>();
    if (module.id !== "chat") return map;
    for (const conversation of conversations) {
      const slug = conversation.runtimeAgentSlug;
      const at = conversation.lastMessageAt;
      // Skip the synthetic `cv_agent_<slug>` placeholders — they have no real
      // last-message time; only persisted threads contribute to the ranking.
      if (!slug || !at) continue;
      const current = map.get(slug);
      if (!current || at > current) map.set(slug, at);
    }
    return map;
  }, [conversations, module.id]);
  // The synthetic per-agent rows (one `cv_agent_<slug>` placeholder each).
  // The Leader (管理者) is deliberately absent from the sidebar — the org
  // chart is its home, and every workspace pins it there.
  const agentConversations =
    module.id === "chat"
      ? conversations.filter(
          (conversation) =>
            conversation.runtimeAgentSlug &&
            conversation.id === `cv_agent_${conversation.runtimeAgentSlug}`,
        )
      : [];
  // The team, scoped to the current user's view ("my agents" plus
  // unowned/legacy and public/granted agents owned by others), ranked by
  // most-recent message. Agents with no backing thread yet fall to the bottom,
  // tie-broken by stable slug.
  const teamConversations = agentConversations
    .filter((conversation) => !isLeaderName(conversation.title))
    .filter((conversation) =>
      isVisibleTeamAgent({
        isOwner: conversation.agentIsOwner,
        ownerUserId: conversation.agentOwnerUserId,
        runVisibility: conversation.agentRunVisibility,
        canRun: conversation.agentCanRun,
      }),
    )
    .sort((a, b) => {
      const aAt = lastActivityBySlug.get(a.runtimeAgentSlug ?? "");
      const bAt = lastActivityBySlug.get(b.runtimeAgentSlug ?? "");
      if (aAt && bAt && aAt !== bAt) return aAt > bAt ? -1 : 1;
      if (aAt && !bAt) return -1;
      if (!aAt && bAt) return 1;
      return (a.runtimeAgentSlug ?? "").localeCompare(
        b.runtimeAgentSlug ?? "",
        undefined,
        { numeric: true, sensitivity: "base" },
      );
    });
  const matchingTeamConversations = teamConversations.filter((conversation) =>
    matchesHqSearch(searchQuery, conversation.title, conversation.runtimeAgentSlug),
  );
  const sharedAgentCount = matchingTeamConversations.filter(isSharedAgent).length;
  const agentFilterCounts = {
    all: matchingTeamConversations.length,
    personal: matchingTeamConversations.length - sharedAgentCount,
    shared: sharedAgentCount,
  };
  const filteredTeamConversations = matchingTeamConversations.filter((conversation) =>
    agentFilter === "all" || isSharedAgent(conversation) === (agentFilter === "shared"),
  );
  const chatPinnedConversations =
    module.id === "chat" ? conversations.filter(isPinnedThread) : [];
  const pinnedSection =
    module.id === "chat" && chatPinnedConversations.length > 0 ? (
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setPinnedOpen((open) => !open)}
          className="flex h-8 w-full shrink-0 items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium tracking-wide text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
          aria-expanded={pinnedOpen}
        >
          <ChevronRight
            className={cn(
              "size-3.5 transition-transform",
              pinnedOpen && "rotate-90",
            )}
          />
          <span className="min-w-0 truncate">{t("Pinned")}</span>
          <span className="ml-auto text-[10px] text-muted-foreground/70 tabular-nums">
            {chatPinnedConversations.length}
          </span>
        </button>
        {pinnedOpen && (
          <SidebarMenu>
            {chatPinnedConversations.map((conversation) => {
              // Prefer the current roster name, which also reflects renames;
              // persisted threads keep their agent name as a loading fallback.
              const agentName = agentConversations.find(
                (agent) => agent.runtimeAgentSlug === conversation.runtimeAgentSlug,
              )?.title || conversation.agents[0] || conversation.runtimeAgentSlug!;
              return (
                <SidebarMenuItem
                  key={conversation.id}
                  className="min-w-0 text-muted-foreground hover:text-foreground"
                >
                  <SidebarMenuButton
                    render={
                      <a
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenConversation?.(conversation.id);
                        }}
                        onFocus={() => onPrefetchConversation?.(conversation.id)}
                        onMouseEnter={() =>
                          onPrefetchConversation?.(conversation.id)
                        }
                      />
                    }
                    isActive={selectedConversationId === conversation.id}
                    title={`${conversation.title} — ${agentName}`}
                    // The unpin button sits over the row, so keep the row lit
                    // while the pointer is on it rather than on the link.
                    className="h-auto min-w-0 items-start gap-2 px-2 py-2 group-hover/menu-item:bg-sidebar-accent"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      {/* The title makes room for the unpin button only while
                          it shows: always on phones, else on hover or focus. */}
                      <span className="truncate pr-6 text-[13px] leading-5 text-sidebar-foreground md:pr-0 md:group-focus-within/menu-item:pr-6 md:group-hover/menu-item:pr-6">
                        {conversation.title}
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4 font-normal text-muted-foreground">
                        <AgentAvatar
                          slug={conversation.runtimeAgentSlug}
                          name={agentName}
                          px={16}
                          className="size-4! shrink-0"
                        />
                        <span className="truncate">{agentName}</span>
                      </span>
                    </span>
                  </SidebarMenuButton>
                  {/* A sibling of the row's link, not a child: a button nested
                      inside an <a> is invalid and the link would take the click.
                      Like the agent rows' settings action, it shows only on
                      hover or focus (phones have no hover, so it stays there),
                      and the row gives it no space of its own. */}
                  <button
                    type="button"
                    title={t("Unpin")}
                    aria-label={t("Unpin")}
                    onClick={() => setThreadToUnpin(conversation)}
                    className="absolute top-1.5 right-1 inline-flex size-6 items-center justify-center rounded-md text-sidebar-foreground hover:bg-zinc-300/70 focus-visible:outline-2 focus-visible:outline-ring md:opacity-0 md:group-focus-within/menu-item:opacity-100 md:group-hover/menu-item:opacity-100 dark:hover:bg-zinc-600/70"
                  >
                    <PinIcon className="size-4" />
                  </button>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        )}
      </div>
    ) : null;
  // Owned and shared agents use one recency-ranked list. A row marker preserves
  // sharing context without dividing conversations into separate sections.
  const renderAgentRow = (conversation: ChatConversation) => {
    // Replies from this agent the person hasn't read, across their threads.
    const slug = conversation.runtimeAgentSlug ?? "";
    const groups = threadActivity?.get(slug);
    const unreadCount = groups?.unread.size ?? 0;
    // A selected row with status counts is one card: the item paints the
    // background and the active button stays clear. Both painting it stacks
    // the translucent dark tint, so the top half reads lighter than the counts.
    const selectedWithCounts = Boolean(groups) && selectedAgentSlug === slug;
    // No sharing marker in a local edition: there is nobody to share with,
    // and an agent put in a public group is marked shared only to satisfy
    // the group rule (`shareAgentsInALocalEdition`).
    const sharingLabel = !isLocalEdition() && isSharedAgent(conversation)
      ? conversation.agentIsOwner
        ? t("Shared with everyone in the agent computer")
        : t("Agents shared with me")
      : null;
    return (
      <SidebarMenuItem
        key={conversation.id}
        className={cn("hq-agent-row rounded-md text-muted-foreground hover:text-foreground",
          selectedWithCounts && "bg-zinc-200 dark:bg-zinc-700/60")}
      >
        <SidebarMenuButton
          render={
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                onOpenConversation?.(conversation.id);
              }}
              onFocus={() => onPrefetchConversation?.(conversation.id)}
              onMouseEnter={() => onPrefetchConversation?.(conversation.id)}
            />
          }
          isActive={selectedAgentSlug === conversation.runtimeAgentSlug}
          // Leave space for the settings action. The desktop sidebar reclaims
          // it while the action is hidden (globals.css, .hq-agent-row).
          title={`${conversation.title}${conversation.runtimeAgentSlug ? ` (@${conversation.runtimeAgentSlug})` : ""}`}
          className={cn("h-auto min-w-0 py-1.5 pl-2 pr-7",
            selectedWithCounts && "data-active:bg-transparent dark:data-active:bg-transparent")}
        >
          {/* `relative` wrapper so the busy dot pins to the emblem's corner
              rather than the row's — the dot is a property of the agent. */}
          <span className="relative size-6 shrink-0 md:size-[22px]">
            <AgentAvatar
              slug={conversation.runtimeAgentSlug}
              name={conversation.title}
              px={24}
              className="size-full!"
            />
            <AgentBusyDot
              status={
                conversation.runtimeAgentSlug
                  ? activeRunsBySlug[conversation.runtimeAgentSlug]
                  : undefined
              }
              size="sm"
              ringClassName="ring-sidebar"
            />
          </span>
          <div className="flex min-w-0 flex-col leading-tight">
            {/* Bold with unread, like a thread row — the count is the detail,
                the weight is what the eye catches while scanning the list. */}
            <span className={cn("min-w-0 truncate", unreadCount > 0 && "font-semibold")}>
              {conversation.title}
            </span>
            {/* The handle stays hidden unless it is why a search kept this row. */}
            {matchesHqSearchOnlyByHandle(searchQuery, conversation.title, conversation.runtimeAgentSlug) ? (
              <span className="min-w-0 truncate text-[11px] font-normal text-muted-foreground">
                @{displayAgentHandle(conversation.runtimeAgentSlug ?? "")}
              </span>
            ) : null}
          </div>
          {sharingLabel && (
            <span className="ml-auto shrink-0">
              <SharedAgentIndicator description={sharingLabel} />
            </span>
          )}
        </SidebarMenuButton>
        {groups && onOpenConversation && (
          <AgentThreadIndicators groups={groups} agentSlug={slug}
            desktop={desktopSidebar} onSelect={onOpenConversation} />
        )}
        {/* The low-frequency gesture. Clicking the row means "talk to them" —
            that never changes — so configuration hides behind a hover action
            instead of costing the sidebar another row. `SidebarMenuAction`
            renders as a SIBLING of the row's anchor, not a descendant: a
            button nested inside an <a> is invalid and swallows the click. */}
        {conversation.runtimeAgentSlug ? (
          <SidebarMenuAction
            showOnHover
            title={t("Open settings")}
            aria-label={t("Open settings")}
            render={
              <a
                href={buildAgentDetailUrl(
                  workspaceSlug || "",
                  conversation.runtimeAgentSlug,
                )}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenAgentSettings?.(conversation.runtimeAgentSlug!);
                }}
              />
            }
          >
            <Settings2 />
          </SidebarMenuAction>
        ) : null}
      </SidebarMenuItem>
    );
  };
  const sections = module.sections.map((section, index) => {
        // Chat's agent list sits inside the Agents tab. During a directory
        // search both lists render together with their own headings.
        const isAgentMembersSection =
          module.id === "chat" && section.title === "Agent Members";
        // Generic collapsible sections (flagged in the nav config, e.g.
        // Shared items). Default to open; the chat agent list is always open.
        const sectionTitle = section.title ?? "";
        const isCollapsibleSection =
          Boolean(section.collapsible) && !isAgentMembersSection;
        const sectionOpen = !collapsedSections[sectionTitle];
        // The Specialists section lists specialist *categories* (from the
        // catalog), not its own static nav item — clicking one opens the
        // catalog filtered to that category.
        const isSpecialistSection = Boolean(section.specialistList);
        // Drive's agents, in place of the section's static "Agent files" item.
        const isAgentFilesSection = Boolean(section.agentFilesList);
        const visibleItems = section.items.filter((item) => !item.hidden);
        // A plain section whose items are all `hidden` renders nothing.
        const sectionEmpty =
          !isAgentMembersSection &&
          !isSpecialistSection &&
          !isAgentFilesSection &&
          visibleItems.length === 0;
        return (
            <React.Fragment key={section.title ?? index}>
        {!sectionEmpty && (
        <div className="space-y-2">
          {section.title && !isAgentMembersSection && !isCollapsibleSection && (
            <SidebarGroupLabel className="mb-1 min-w-0 truncate text-xs font-medium tracking-wide text-muted-foreground">
              {t(section.title)}
            </SidebarGroupLabel>
          )}
          {isCollapsibleSection && (
            <button
              type="button"
              onClick={() =>
                setCollapsedSections((prev) => ({
                  ...prev,
                  [sectionTitle]: !prev[sectionTitle],
                }))
              }
              className="flex h-8 w-full shrink-0 items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium tracking-wide text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              aria-expanded={sectionOpen}
            >
              <ChevronRight
                className={cn(
                  "size-3.5 transition-transform",
                  sectionOpen && "rotate-90",
                )}
              />
              <span className="min-w-0 truncate">{t(sectionTitle)}</span>
            </button>
          )}
          {/* Left out when it would be empty (a local edition, awake, not
              searching), so the list starts right under the tabs. */}
          {isAgentMembersSection && (searching || !isLocalEdition() || sleeping) && (
            <div>
              {searching && (
                <SidebarGroupLabel className="text-xs font-medium text-muted-foreground">
                  {t("Agents")}
                </SidebarGroupLabel>
              )}
              {/* All / Personal / Shared sorts agents by who they are shared
                  with. A local edition has one person, so every agent is
                  theirs and the filter is left out, and the row is drawn only
                  for the asleep mark. The organization chart's button sits
                  at the end of the search box, so the row holds nothing
                  else. */}
              {!isLocalEdition() || sleeping ? (
                <div className="flex min-h-8 min-w-0 items-center gap-1">
                  {isLocalEdition() ? null : (
                    <ChatRailFilter<AgentFilter>
                      label={t("Filter agents")}
                      value={agentFilter}
                      options={AGENT_FILTERS.map(({ value, label }) => ({
                        value,
                        label: t(label),
                        count: runtimeAgentsLoading ? undefined : agentFilterCounts[value],
                      }))}
                      onValueChange={setAgentFilter}
                    />
                  )}
                  {sleeping && (
                    <span
                      className="ml-auto inline-flex shrink-0 items-center px-1.5 text-muted-foreground/70"
                      title={t("Agent computer asleep — wake it to use your agents.")}
                      aria-label={t("Agent computer asleep — wake it to use your agents.")}
                    >
                      <Moon className="size-3.5" />
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          )}
          {/* Specialist categories — rendered instead of the section's static
              item; clicking opens the catalog filtered to that category.
              Always shown: the section has no collapse toggle. */}
          {isSpecialistSection && (
            <SidebarMenu>
              <SidebarMenuItem className="min-w-0 text-muted-foreground hover:text-foreground">
                <SidebarMenuButton
                  render={
                    <a
                      href={buildSpecialistCategoryUrl(workspaceSlug, null)}
                      onClick={(e) => {
                        if (!isPlainLeftClick(e)) return;
                        e.preventDefault();
                        onOpenSpecialistCategory?.(null);
                      }}
                    />
                  }
                  isActive={
                    activeItemKey === "agents:specialists" &&
                    activeSpecialistCategory == null
                  }
                  className="min-w-0 px-2"
                >
                  {/* The `!` is load-bearing: SidebarMenuButton carries
                      `[&_svg]:size-4`, and a descendant utility outranks the
                      element's own class — the same trap the Agent Members
                      avatars hit. Without it every mark is clamped to 16 px. */}
                  <ConceptMark
                    concept="specialists"
                    px={SPECIALIST_MARK_PX}
                    className="size-[22px]! shrink-0"
                  />
                  {/* Plain "All": the section label above already says Talent
                      pool, and "All specialists" truncated in ja. */}
                  <span className="min-w-0 truncate">{t("All")}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                    {OFFERED_SPECIALIST_TEMPLATES.length}
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {SPECIALIST_CATEGORIES.map((category) => (
                <SidebarMenuItem
                  key={category}
                  className="min-w-0 text-muted-foreground hover:text-foreground"
                >
                  <SidebarMenuButton
                    render={
                      <a
                        href={buildSpecialistCategoryUrl(workspaceSlug, category)}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          onOpenSpecialistCategory?.(category);
                        }}
                      />
                    }
                    isActive={activeSpecialistCategory === category}
                    className="min-w-0 px-2"
                  >
                    {/* Renders nothing for a category nobody has drawn yet —
                        `blob.test.ts` sweeps the shipped ones, so a hole here
                        can only ever be a brand-new category. */}
                    <ConceptMark
                      concept={conceptKeyForCategory(category)}
                      px={SPECIALIST_MARK_PX}
                      className="size-[22px]! shrink-0"
                    />
                    <span className="min-w-0 truncate">{t(category)}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                      {SPECIALIST_CATEGORY_COUNTS.get(category)}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          )}
          {isAgentFilesSection && (
            <DriveAgentNav
              allActive={activeItemKey === getItemKey(module.id, section.items[0]!) && !activeFileAgent}
              activeAgentSlug={activeItemKey === getItemKey(module.id, section.items[0]!) ? activeFileAgent : null}
              onOpenAgent={onOpenFileAgent}
            />
          )}
          <SidebarMenu>
            {!isSpecialistSection &&
              !isAgentFilesSection &&
              (!isCollapsibleSection || sectionOpen) &&
              visibleItems.map((item) => {
              const Icon = item.icon;
              const itemKey = getItemKey(module.id, item);
              const isDisabled = item.disabled === true;
              return (
                <SidebarMenuItem
                  key={item.label}
                  className={cn(
                    "min-w-0 text-muted-foreground hover:text-foreground",
                    isDisabled && "opacity-60",
                  )}
                >
                  <SidebarMenuButton
                    render={
                      <a
                        href={item.href}
                        aria-disabled={isDisabled || undefined}
                        title={isDisabled ? t("Coming soon") : undefined}
                        // Disabled items still render as <a> so the
                        // sidebar's keyboard-nav semantics survive, but
                        // we prevent both the default navigation and our
                        // own selection callback so they're a visual
                        // affordance only.
                        onClick={(e) => {
                          e.preventDefault();
                          if (isDisabled) return;
                          onSelectItem(itemKey);
                        }}
                        onFocus={() => {
                          if (!isDisabled) onPrefetchItem?.(itemKey);
                        }}
                        onMouseEnter={() => {
                          if (!isDisabled) onPrefetchItem?.(itemKey);
                        }}
                      />
                    }
                    isActive={!isDisabled && itemKey === activeItemKey}
                    className={cn(
                      "min-w-0 px-2",
                      isDisabled &&
                        "cursor-not-allowed hover:bg-transparent hover:text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                    {item.badge && (
                      <SidebarMenuBadge>{item.badge}</SidebarMenuBadge>
                    )}
                    <span className="min-w-0 truncate">{t(item.label)}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
            {isAgentMembersSection && runtimeAgentsLoading &&
              [0, 1, 2, 3, 4, 5].map((idx) => (
                <SidebarMenuItem key={idx} className="px-2 py-1.5">
                  <div className="flex items-center gap-2 pl-2">
                    <Skeleton className="size-4 rounded" />
                    <Skeleton className="h-4 w-24" />
                  </div>
                </SidebarMenuItem>
              ))}
            {isAgentMembersSection &&
              !runtimeAgentsLoading &&
              filteredTeamConversations.map((conversation) => renderAgentRow(conversation))}
          </SidebarMenu>
          {isAgentMembersSection && !runtimeAgentsLoading && filteredTeamConversations.length === 0 && (searching || agentFilter !== "all") && (
            <div className="space-y-1 px-2 py-2 text-xs text-muted-foreground">
              <p role="status">
                {t(searching ? "No matching agents" : agentFilter === "personal" ? "No personal agents" : "No shared agents")}
              </p>
              {agentFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setAgentFilter("all")}
                  className="rounded-sm text-sidebar-foreground underline underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {t("Show all agents")}
                </button>
              )}
            </div>
          )}
        </div>
        )}
        </React.Fragment>
        );
      });

  return (
    <div className={cn("min-w-0 space-y-4 px-3 py-3 text-sm", className)}>
      {module.id === "chat" && (
        <div className="flex min-w-0 items-center gap-1">
          <div role="search" aria-label={t("Search agents, groups, project chats and tasks")} className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing && searchQuery) {
                  event.preventDefault();
                  event.stopPropagation();
                  clearSearch();
                }
              }}
              aria-label={t("Search agents, groups, project chats and tasks")}
              placeholder={t("Search")}
              autoComplete="off"
              spellCheck={false}
              className="h-8 bg-background/60 pl-8 pr-8 text-xs md:text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={t("Clear search")}
                title={t("Clear search")}
                onClick={clearSearch}
                className="absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            )}
          </div>
          {/* The organization chart, at the end of the search box: the
              chart is where HQ starts, whichever tab is open below. */}
          <Tooltip>
            <TooltipTrigger render={
              <button
                type="button"
                aria-label={organizationActionLabel}
                aria-pressed={organizationOpen}
                onClick={() => onSelectItem(organizationTarget)}
                onFocus={() => onPrefetchItem?.(organizationTarget)}
                onMouseEnter={() => onPrefetchItem?.(organizationTarget)}
                className={cn(
                  "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                  organizationOpen && "bg-sidebar-accent text-foreground",
                )}
              >
                <ListTree aria-hidden="true" className="size-4" />
              </button>
            } />
            <TooltipContent side="top">{organizationActionLabel}</TooltipContent>
          </Tooltip>
        </div>
      )}
      {pinnedSection}
      {/* Outside `pinnedSection`, which unmounts when its last thread is
          unpinned — the dialog has to outlive it to close cleanly. */}
      <Dialog
        open={threadToUnpin !== null}
        onOpenChange={(open) => {
          if (!open) setThreadToUnpin(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {t('Unpin "{name}"?', { name: threadToUnpin?.title ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t(
                "It leaves the Pinned list; the thread itself stays. You can pin it again from the thread's three-dot menu.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setThreadToUnpin(null)}>
              {t("Cancel")}
            </Button>
            <Button
              onClick={() => {
                if (threadToUnpin) void toggleThreadPin(threadToUnpin);
                setThreadToUnpin(null);
              }}
            >
              {t("Unpin")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {module.id !== "chat" ? sections : searching ? (
        <div className="space-y-4">
          <FeedNavigation onNavigate={onFeedNavigate} searchQuery={searchQuery} />
          {sections}
          <section className="space-y-1" aria-label={t("Project chats")}>
            <h2 className="px-2 text-xs font-medium text-muted-foreground">{t("Project chats")}</h2>
            <ProjectChatNavigation searchQuery={searchQuery} onNavigate={onFeedNavigate} />
          </section>
          <section className="space-y-1" aria-label={t("Tasks")}>
            <h2 className="px-2 text-xs font-medium text-muted-foreground">{t("Tasks")}</h2>
            <TaskNavigation searchQuery={searchQuery} onNavigate={onFeedNavigate} />
          </section>
        </div>
      ) : (
        <Tabs.Root
          value={directoryTab}
          onValueChange={(value) => {
            if (value === "groups" || value === "agents" || value === "projects" || value === "tasks") {
              setDirectoryTabState({ workspaceSlug, routePage, value });
            }
          }}
          className="min-w-0 space-y-2"
        >
          <TooltipProvider delay={desktopSidebar ? 600 : 0} timeout={desktopSidebar ? 0 : undefined}>
            <Tabs.List
              aria-label={t("Agent Headquarters")}
              activateOnFocus
              className="hq-directory-tabs grid h-9 w-full grid-cols-4 gap-0.5 rounded-lg bg-sidebar-accent/70 p-0.5"
            >
              {([
                { value: "agents", label: "Agents", icon: AgentIcon, unread: teamConversations.some((agent) => (unreadBySlug[agent.runtimeAgentSlug ?? ""] ?? 0) > 0) },
                { value: "groups", label: "Groups", icon: GroupChatIcon, unread: groupsUnread },
                { value: "projects", label: "Project chats", icon: ProjectsIcon, unread: false },
                { value: "tasks", label: "Tasks", icon: TasksIcon, unread: false },
              ] as const).map(({ value, label, icon: Icon, unread }) => (
                <Tooltip key={value}>
                  <TooltipTrigger
                    render={
                      <Tabs.Tab
                        value={value}
                        aria-label={unread ? `${t(label)} · ${t("Unread messages")}` : t(label)}
                        className="relative flex h-full min-w-0 items-center justify-center rounded-md px-2 text-muted-foreground outline-none transition-colors hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-active:bg-background data-active:text-sidebar-foreground data-active:shadow-sm md:data-active:shadow-none"
                      />
                    }
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    {directoryTab === value && (
                      <span aria-hidden="true" className="hidden truncate text-xs font-medium md:block">
                        {t(value === "projects" ? "Projects" : label)}
                      </span>
                    )}
                    {unread && (
                      <span aria-hidden="true" data-unread="" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-unread" />
                    )}
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{t(label)}</TooltipContent>
                </Tooltip>
              ))}
            </Tabs.List>
          </TooltipProvider>
          <Tabs.Panel value="agents" keepMounted className="min-w-0 space-y-4 outline-none">
            {sections}
          </Tabs.Panel>
          <Tabs.Panel value="projects" keepMounted className="min-w-0 outline-none">
            <ProjectChatNavigation enabled={directoryTab === "projects"} showBrowseProjects={desktopSidebar} onNavigate={onFeedNavigate} />
          </Tabs.Panel>
          <Tabs.Panel value="tasks" keepMounted className="min-w-0 outline-none">
            <TaskNavigation enabled={directoryTab === "tasks"} onNavigate={onFeedNavigate} />
          </Tabs.Panel>
          <Tabs.Panel value="groups" keepMounted className="min-w-0 outline-none">
            <FeedNavigation
              variant="tab"
              showFirstGroupAction={desktopSidebar}
              onNavigate={onFeedNavigate}
              onUnreadChange={setGroupsUnread}
            />
          </Tabs.Panel>
        </Tabs.Root>
      )}
    </div>
  );
}

export interface AppSidebarProps extends Omit<
  React.ComponentProps<typeof Sidebar>,
  "className"
> {
  className?: string;
  activeKey: ModuleId;
  activeItemKey: string;
  onNavChange: (key: ModuleId) => void;
  onItemChange: (key: string) => void;
  conversations: ChatConversation[];
  selectedConversationId: string | null;
  selectedAgentSlug: string | null;
  onOpenConversation: (conversationId: string, agentSlug?: string) => void;
  onPrefetchNav: (key: ModuleId) => void;
  onPrefetchItem: (key: string) => void;
  onPrefetchConversation: (conversationId: string) => void;
  /** Hover action on a roster row — opens that agent's page (HQ → Team → agent). */
  onOpenAgentSettings?: (agentSlug: string) => void;
  runtimeAgentsLoading: boolean;
  unreadNotificationCount: number;
  /**
   * A hint dot per rail module, with what it is for (its tooltip line and
   * label) — an update waiting on Settings or Talent.
   */
  moduleHints?: Partial<Record<ModuleId, string>>;
  /** Caller's active-workspace role; gates the chat "Leader" group. */
  workspaceRole?: "owner" | "admin" | "member" | null;
  /** Open the specialist catalog filtered to a category (null = all). */
  onOpenSpecialistCategory?: (category: string | null) => void;
  /** Category the specialist catalog is currently filtered to, for highlight. */
  activeSpecialistCategory?: string | null;
  /** Open Drive's files for one agent (null = every agent's). */
  onOpenFileAgent?: (agentSlug: string | null) => void;
  /** The agent whose files Drive shows, for highlight. */
  activeFileAgent?: string | null;
  /** Rendered in place of the module panel — e.g. the project nav while a
   * project is open (the Projects module's static panel is just "All
   * projects", so the space hosts the open project's navigation instead). */
  panelOverride?: React.ReactNode;
}

export function AppSidebar({
  className,
  activeKey,
  activeItemKey,
  onNavChange,
  onItemChange,
  conversations,
  selectedConversationId,
  selectedAgentSlug,
  onOpenConversation,
  onPrefetchNav,
  onPrefetchItem,
  onPrefetchConversation,
  onOpenAgentSettings,
  runtimeAgentsLoading,
  unreadNotificationCount,
  moduleHints = {},
  workspaceRole = null,
  onOpenSpecialistCategory,
  activeSpecialistCategory = null,
  onOpenFileAgent,
  activeFileAgent = null,
  panelOverride = null,
  ...props
}: AppSidebarProps) {
  const t = useT();
  const { state, setOpen, isMobile } = useSidebar();
  const isCollapsed = state === "collapsed";
  // Runtime boot indicator for the rail's settings gear (see the module map).
  const { starting: runtimeStarting } = useRuntimeSleeping();

  const activeModule =
    navModules.find((module) => module.id === activeKey) ?? navModules[0];

  return (
    <Sidebar
      collapsible="icon"
      className={cn(
        // No line at its edge: the sidebar's tint marks it.
        "overflow-hidden group-data-[side=left]:border-r-0",
        // In the Mac app a closed sidebar starts under the strip the page
        // draws for the window buttons (MacPageBand): three buttons do not
        // fit over a rail this narrow.
        "mac-app:group-data-[collapsible=icon]:top-(--mac-bar-height) mac-app:group-data-[collapsible=icon]:h-[calc(100svh-var(--mac-bar-height))]",
        className,
      )}
      {...props}
    >
      {/* The Mac app's window buttons sit here, over the open sidebar. */}
      <MacWindowBand className="hidden mac-app:block mac-app:group-data-[collapsible=icon]:hidden" />
      <div className="flex shrink-0">
        {/* The agent computer, with the brand mark: as tall as the page's
            header, so the name and the page's title share a line. In the Mac
            app it sits under the window buttons, and is lower. */}
        <SidebarHeader className="hidden h-14 min-w-0 flex-1 flex-row items-center px-1.5 py-1 md:flex mac-app:h-11">
          <SidebarMenu className="min-w-0 flex-1 overflow-hidden">
            <SidebarMenuItem className="min-w-0 overflow-hidden">
              <WorkspaceSwitcher isCollapsed={isCollapsed} />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
      </div>
      <div className="shell-sidebar-body flex min-h-0 flex-1 flex-row">
        <Sidebar
          collapsible="none"
          className="w-[calc(var(--sidebar-width-icon)+1px)]! border-r md:contents"
        >
          <SidebarContent className="[grid-area:rail]">
            <SidebarGroup>
              <SidebarGroupContent className="px-1.5 md:px-0">
                <SidebarMenu>
                  {" "}
                  <SidebarMenuItem>
                    <motion.div
                      key={isCollapsed ? "h-collapsed" : "h-expanded"}
                      className={cn(
                        isCollapsed
                          ? "hidden items-center justify-center sm:flex"
                          : "hidden",
                      )}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.8 }}
                    >
                      <SidebarTrigger />
                    </motion.div>
                  </SidebarMenuItem>
                  {visibleNavModules(workspaceRole).map((module) => {
                    const Icon = module.icon;
                    const unreadCount =
                      module.id === "inbox" ? unreadNotificationCount : 0;
                    // The runtime lives under Settings — while it's booting
                    // (wake or update rollout), its icon pulses amber so the
                    // state is visible from anywhere in the app.
                    const showStarting = module.id === "settings" && runtimeStarting;
                    // The booting pulse outranks an update waiting to install.
                    const hint = showStarting ? undefined : moduleHints[module.id];
                    return (
                      <SidebarMenuItem key={module.id}>
                        <SidebarMenuButton
                          tooltip={{
                            children: showStarting ? (
                              t("Agent computer starting…")
                            ) : hint ? (
                              <span className="flex flex-col items-start gap-0.5">
                                <span>{t(module.label)}</span>
                                <span className="opacity-75">{hint}</span>
                              </span>
                            ) : (
                              t(module.label)
                            ),
                            hidden: isMobile,
                          }}
                          onClick={() => {
                            onNavChange(module.id);
                            setOpen(true);
                          }}
                          onFocus={() => onPrefetchNav(module.id)}
                          onMouseEnter={() => onPrefetchNav(module.id)}
                          isActive={activeKey === module.id}
                          aria-label={t(module.label)}
                          className="relative px-2.5 md:px-2"
                        >
                          <Icon
                            className={cn(
                              "size-4",
                              showStarting && "animate-pulse text-amber-500",
                            )}
                          />
                          <span>{t(module.label)}</span>
                          {unreadCount > 0 ? (
                            <span
                              aria-label={`${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}`}
                              className="absolute right-1.5 top-1.5 flex size-2 rounded-full bg-sky-500 ring-2 ring-sidebar group-data-[collapsible=icon]:right-1 group-data-[collapsible=icon]:top-1"
                            />
                          ) : null}
                          {hint && unreadCount === 0 ? (
                            <span
                              aria-label={hint}
                              className="absolute right-1.5 top-1.5 flex size-2 rounded-full bg-sky-500 ring-2 ring-sidebar group-data-[collapsible=icon]:right-1 group-data-[collapsible=icon]:top-1"
                            />
                          ) : null}
                          {showStarting ? (
                            <span
                              aria-label={t("Agent computer starting…")}
                              className="absolute right-1.5 top-1.5 flex size-2 animate-pulse rounded-full bg-amber-500 ring-2 ring-sidebar group-data-[collapsible=icon]:right-1 group-data-[collapsible=icon]:top-1"
                            />
                          ) : null}
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          {/* The Mac app's update, at the foot of the rail. Draws nothing
              unless a new version is waiting, and nothing in the cloud. */}
          <LocalUpdateRailButton
            onOpenSettings={() => {
              onItemChange("settings:Runtime");
              setOpen(true);
            }}
          />
        </Sidebar>

        <Sidebar collapsible="none" className="hidden min-w-0 flex-1 md:contents">
          <SidebarContent className="min-w-0 [grid-area:list] group-data-[collapsible=icon]:hidden">
            <SidebarGroup className="px-0">
              <SidebarGroupContent>
                {panelOverride ?? (
                  <ModulePanel
                    module={activeModule}
                    desktopSidebar={!isMobile}
                    className={activeModule.id === "chat" ? "pt-0" : undefined}
                    activeItemKey={activeItemKey}
                    onSelectItem={onItemChange}
                    conversations={conversations}
                    selectedConversationId={selectedConversationId}
                    selectedAgentSlug={selectedAgentSlug}
                    onOpenConversation={onOpenConversation}
                    onPrefetchItem={onPrefetchItem}
                    onPrefetchConversation={onPrefetchConversation}
                    onOpenAgentSettings={onOpenAgentSettings}
                    runtimeAgentsLoading={activeModule.id === "chat" ? runtimeAgentsLoading : false}
                    onOpenSpecialistCategory={onOpenSpecialistCategory}
                    activeSpecialistCategory={activeSpecialistCategory}
                    onOpenFileAgent={onOpenFileAgent}
                    activeFileAgent={activeFileAgent}
                  />
                )}
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          {/* The account, at the foot of the icon rail. */}
          <SidebarFooter className="min-w-0 gap-1 px-1 pt-1 pb-2 [grid-area:account]">
            <MissingKeysRailButton
              onOpenSettings={(item) => {
                onItemChange(`settings:${item}`);
                setOpen(true);
              }}
            />
            <NavUser />
          </SidebarFooter>
        </Sidebar>
      </div>
    </Sidebar>
  );
}
