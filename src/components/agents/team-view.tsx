"use client";

import {
  ChevronDown,
  Loader2,
  MessageSquare,
  Plus,
  Settings2,
  Users,
} from "lucide-react";
import * as React from "react";

import { displayAgentHandle } from "@/lib/agents/handle-display";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { findOwnAgentManager } from "@/components/agents/agent-manager";
import { laneAgentsForMember, type LaneAgent } from "@/components/agents/canvas/lane-agents";
import { useAgentGrants } from "@/components/agents/canvas/use-agent-grants";
import { useAgentRecentUsers } from "@/components/agents/canvas/use-agent-recent-users";
import {
  useWorkspaceMembers,
  type WorkspaceMember,
} from "@/components/agents/canvas/use-workspace-members";
import { useAgentActiveRuns, type AgentActivityState } from "@/components/agents/canvas/use-agent-active-runs";
import { useOrganizationActivity } from "@/components/agents/use-organization-activity";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { organizationAgentStatus, type OrganizationAgentStatus } from "@/lib/agents/organization-activity";
import { SharedAgentIndicator } from "@/components/agents/shared-agent-indicator";
import { formatAgentVersionRelative } from "@/components/agents/utils";
import { CapabilitySearchBox } from "@/components/audit/audit-inbox-pages";
import { SpecialistsIcon } from "@/components/icons/emblems";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type { Agent, RuntimeAgentsState } from "@/components/shell/types";
import { SkillsLibraryPage } from "@/components/skills/skills-library-page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FilterChip } from "@/components/ui/filter-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";
import { AgentModelPicker } from "@/components/agents/agent-model-picker";
import { cn } from "@/lib/utils";

/**
 * HQ — the workspace org, listed.
 *
 * This is the same structure the org chart draws (管理者 → each member → the
 * agents in their lane), rendered as rows instead of a canvas. The graph is
 * the better view for grasping shape at a glance; a list is the better one for
 * doing things — scanning who owns what, spotting a draft, opening a
 * configuration. Both views share the same member lanes; this list adds the
 * model picker, live status, and the last recorded activity.
 *
 * It keeps the sidebar's roster meaningful rather than duplicating it: there,
 * clicking a name starts a conversation; here, a row opens the agent. Two
 * shapes, two intents.
 */

export type TeamFilter = "all" | "mine";
export type TeamTab = "members" | "skills";

const FILTERS: { id: TeamFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "mine", label: "My agents" },
];

// The title has its own row. Tabs and controls share a second row when the
// content area is wide enough; on narrow panes the controls get a full row.
const HEADER_CONTROLS = "flex min-w-0 items-center gap-2 @2xl/organization:ml-auto";
const HEADER_SEARCH = "min-w-0 flex-1 @2xl/organization:w-56 @2xl/organization:flex-none";

// Header and row cells share widths and responsive visibility.
const MODEL_COLUMN = "hidden w-40 shrink-0 xl:flex xl:items-center";
const STATUS_COLUMN = "hidden w-36 shrink-0 md:block";
const ACTIVITY_COLUMN = "hidden w-28 shrink-0 lg:block";

/** One lane of the org list: a human (or the workspace lane) and their agents. */
type Lane = {
  key: string;
  userId: string | null;
  name: string;
  avatarUrl: string | null;
  isYou: boolean;
  agents: LaneAgent[];
};

function memberLabel(member: WorkspaceMember): string {
  return member.name || member.email || member.userId.slice(0, 8);
}

export function TeamView({
  agents,
  runtimeState,
  tab = "members",
  initialFilter = "all",
  onOpen,
  onChat,
  onBrowseSpecialists,
}: {
  agents: Agent[];
  runtimeState: RuntimeAgentsState & {
    fleetAgents: Agent[];
    refreshAgents: (signal?: AbortSignal) => Promise<void>;
  };
  tab?: TeamTab;
  /** Seeded from `?filter=` so the legacy `/agents/mine` link still lands right. */
  initialFilter?: TeamFilter;
  onOpen: (agentSlug: string) => void;
  onChat: (agentSlug: string) => void;
  onBrowseSpecialists: () => void;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const [filter, setFilter] = React.useState<TeamFilter>(initialFilter);
  const [query, setQuery] = React.useState("");

  React.useEffect(() => setFilter(initialFilter), [initialFilter]);

  // Both tabs are panes of this one view: the header stays put and a tab
  // click only swaps what is under it. The skill library loads the first time
  // its tab is opened and then stays mounted, so going back and forth keeps
  // its search, its category and what it loaded, and neither list scrolls
  // back to the top. Its search and buttons go into the header through
  // `skillsControlsSlot`, which exists only while its tab is in front.
  const [skillsOpened, setSkillsOpened] = React.useState(tab === "skills");
  if (tab === "skills" && !skillsOpened) setSkillsOpened(true);
  const [skillsControlsSlot, setSkillsControlsSlot] = React.useState<HTMLDivElement | null>(null);

  // The org graph's three inputs — the same hooks the canvas uses, so both
  // views group agents under exactly the same people.
  const { members, callerUserId } = useWorkspaceMembers();
  const { bySlug: recentUsersBySlug } = useAgentRecentUsers();
  const { bySlug: grantedUsersBySlug } = useAgentGrants();

  // Use only the caller's own seeded manager, including the legacy
  // assistant-<hash> slug. An admin may also see other members' managers.
  const manager = findOwnAgentManager(agents);
  const startWithManager = () => {
    if (!manager) return;
    const params = new URLSearchParams({
      agent: manager.id,
      q: t("Help me create a new agent. I'd like it to: "),
    });
    updateShellUrl(
      `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params}`,
    );
  };

  // 管理者 sits at the root of the chart, above the member lanes — it belongs
  // to the workspace, not to a person.
  const adminAgent = React.useMemo(
    () => agents.find((a) => isAdminAgentSlug(a.id)) ?? null,
    [agents],
  );

  const matchesQuery = React.useCallback(
    (agent: Agent) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        agent.name.toLowerCase().includes(q) ||
        agent.handle.toLowerCase().includes(q) ||
        (agent.description ?? "").toLowerCase().includes(q)
      );
    },
    [query],
  );

  const passesFilter = React.useCallback(
    (agent: Agent, borrowed: boolean) => {
      // A borrowed card is someone else's agent shown in this lane, so it can
      // never be "mine".
      if (filter === "mine" && (borrowed || !agent.isOwner)) return false;
      return matchesQuery(agent);
    },
    [filter, matchesQuery],
  );

  const lanes: Lane[] = React.useMemo(() => {
    const pool = adminAgent ? agents.filter((a) => a.id !== adminAgent.id) : agents;
    const knownOwners = new Set(members.map((m) => m.userId));
    const build = (userId: string | null, name: string, avatarUrl: string | null): Lane => ({
      key: userId ?? "__workspace__",
      userId,
      name,
      avatarUrl,
      isYou: userId !== null && userId === callerUserId,
      agents: laneAgentsForMember({
        memberUserId: userId,
        agents: pool,
        recentUsersBySlug,
        grantedUsersBySlug,
        knownOwners,
      }).filter((card) => passesFilter(card.agent, card.shared)),
    });

    const memberLanes = members
      .map((m) => build(m.userId, memberLabel(m), m.avatarUrl))
      // You first, then everyone else alphabetically — the same courtesy the
      // canvas extends by centering the caller's lane.
      .sort((a, b) => Number(b.isYou) - Number(a.isYou) || a.name.localeCompare(b.name));
    // Agents whose owner has no lane (unassigned or a departed member) would
    // otherwise vanish from the only page that can fix them.
    const workspaceLane = build(null, t("Agent computer"), null);
    return workspaceLane.agents.length > 0 ? [...memberLanes, workspaceLane] : memberLanes;
  }, [
    adminAgent,
    agents,
    callerUserId,
    grantedUsersBySlug,
    members,
    passesFilter,
    recentUsersBySlug,
    t,
  ]);

  const counts = React.useMemo(
    () => ({
      all: agents.length,
      mine: agents.filter((a) => a.isOwner).length,
    }),
    [agents],
  );

  const showAdmin =
    adminAgent !== null && filter === "all" && matchesQuery(adminAgent);
  const visibleCount =
    lanes.reduce((n, lane) => n + lane.agents.length, 0) + (showAdmin ? 1 : 0);
  const loading = runtimeState.loading && agents.length === 0;
  const membersHref = buildModuleUrl(workspaceSlug, "chat", "team");
  const skillsHref = buildModuleUrl(workspaceSlug, "chat", "skills");
  const onMembers = tab === "members";
  const activeRuns = useAgentActiveRuns({ enabled: onMembers });
  const activity = useOrganizationActivity(onMembers);
  const { sleeping, starting } = useRuntimeSleeping();
  const statusFor = (agent: Agent) => organizationAgentStatus({
    archived: agent.publishStatus === "archived",
    live: agent.runtimeLive === true && agent.status !== "suspended",
    active: activeRuns.bySlug[agent.id],
    activityState: activeRuns.state,
    summaryState: activity.state,
    connectionIssue: activity.bySlug[agent.id]?.connectionIssue ?? false,
    sleeping: sleeping || runtimeState.runtimeAsleep,
    starting,
    runtimeLoading: runtimeState.loading && !runtimeState.runtimeOk,
    runtimeOk: runtimeState.runtimeOk,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="@container/organization shrink-0 border-b px-6 pt-5 max-md:px-4">
        <h1 className="text-lg font-semibold tracking-tight">{t("Organization")}</h1>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {t("People, agents, and shared skills.")}
        </p>
        <div className="mt-3 flex flex-col gap-x-6 gap-y-2 pb-3 @2xl/organization:flex-row @2xl/organization:items-center @2xl/organization:pb-0">
          {/* The tabs are links, so each one has an address and opens in a new
              tab on a cmd / ctrl / middle click. A plain click is taken over:
              left to the browser it loads the whole page again. */}
          <div className="flex shrink-0 items-center gap-1 self-stretch">
            {(
              [
                { id: "members" as const, label: "Members", href: membersHref },
                { id: "skills" as const, label: "Skills", href: skillsHref },
              ]
            ).map((entry) => (
              <a
                key={entry.id}
                href={entry.href}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  updateShellUrl(entry.href);
                }}
                aria-current={tab === entry.id ? "page" : undefined}
                className={cn(
                  "flex items-center border-b-2 px-3 py-3 text-xs font-medium transition-colors",
                  tab === entry.id
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t(entry.label)}
              </a>
            ))}
          </div>
          {onMembers ? (
            <div key="members-controls" className={HEADER_CONTROLS}>
              <CapabilitySearchBox
                value={query}
                onChange={setQuery}
                placeholder="Search the team…"
                size="sm"
                className={HEADER_SEARCH}
              />
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button size="sm" className="h-8 shrink-0 gap-1.5">
                      <Plus className="size-3.5" />
                      {t("Add")}
                      <ChevronDown className="size-3" />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                  <DropdownMenuItem
                    onClick={startWithManager}
                    disabled={!manager}
                    className="items-start gap-3 px-3 py-2.5"
                  >
                    <MessageSquare className="mt-0.5 size-4" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span>{t("Create with Agent Manager")}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {manager
                          ? t("Describe the agent you need")
                          : runtimeState.loading
                            ? t("Loading…")
                            : t("Your Agent Manager isn't available yet.")}
                      </span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={onBrowseSpecialists}
                    className="items-start gap-3 px-3 py-2.5"
                  >
                    <SpecialistsIcon className="mt-0.5 size-4" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span>{t("Browse talent pool")}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {t("A prebuilt agent, ready to work")}
                      </span>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : (
            <div key="skills-controls" ref={setSkillsControlsSlot} className={HEADER_CONTROLS} />
          )}
        </div>
      </div>

      <div className={cn("flex min-h-0 flex-1 flex-col", !onMembers && "hidden")}>
        <div className="flex shrink-0 items-center gap-1.5 border-b px-6 py-2 max-md:px-4">
          {FILTERS.map((chip) => (
            <FilterChip
              key={chip.id}
              active={filter === chip.id}
              count={counts[chip.id]}
              icon={chip.id === "mine" ? <Users className="size-3" /> : null}
              onClick={() => setFilter(chip.id)}
            >
              {t(chip.label)}
            </FilterChip>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="space-y-2 p-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : visibleCount === 0 ? (
            <EmptyState
              query={query}
              onBrowseSpecialists={onBrowseSpecialists}
            />
          ) : (
            <div className="pb-8">
              <div className="sticky top-0 z-20 hidden h-9 items-center gap-3 border-b bg-background px-6 text-[11px] font-medium text-muted-foreground md:flex">
                <span className="min-w-0 flex-1">{t("Agent")}</span>
                <span className={MODEL_COLUMN}>{t("Model")}</span>
                <span className={STATUS_COLUMN}>{t("Status")}</span>
                <span className={ACTIVITY_COLUMN}>{t("Last active")}</span>
                <span className="w-16 shrink-0" aria-hidden="true" />
              </div>
              {showAdmin && adminAgent ? (
                <AgentRow
                  agent={adminAgent}
                  status={statusFor(adminAgent)}
                  lastActiveAt={activity.bySlug[adminAgent.id]?.lastActiveAt ?? null}
                  activityState={activity.state}
                  borrowed={false}
                  root
                  onOpen={onOpen}
                  onChat={onChat}
                />
              ) : null}
              {lanes.map((lane) =>
                lane.agents.length === 0 ? null : (
                  <section key={lane.key}>
                    <div className="sticky top-0 z-10 flex items-center gap-2 border-y bg-muted/40 px-6 py-1.5 backdrop-blur max-md:px-3 md:top-9">
                      {lane.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={lane.avatarUrl}
                          alt=""
                          className="size-5 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full border bg-background text-[9px] font-medium text-muted-foreground">
                          {lane.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="min-w-0 truncate text-xs font-medium">{lane.name}</span>
                      {lane.isYou ? (
                        <span className="shrink-0 rounded-[3px] border px-1 text-[9px] font-medium leading-normal text-muted-foreground">
                          {t("You")}
                        </span>
                      ) : null}
                      <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                        {t("{count} agents", { count: lane.agents.length })}
                      </span>
                    </div>
                    {lane.agents.map((card) => (
                      <AgentRow
                        key={`${lane.key}:${card.id}`}
                        agent={card.agent}
                        status={statusFor(card.agent)}
                        lastActiveAt={activity.bySlug[card.agent.id]?.lastActiveAt ?? null}
                        activityState={activity.state}
                        borrowed={card.shared}
                        onOpen={onOpen}
                        onChat={onChat}
                      />
                    ))}
                  </section>
                ),
              )}
            </div>
          )}
        </div>

        {runtimeState.loading && agents.length > 0 ? (
          <div className="shrink-0 border-t px-6 py-1.5 text-[11px] text-muted-foreground">
            <Loader2 className="mr-1.5 inline size-3 animate-spin" />
            {t("Refreshing…")}
          </div>
        ) : null}
      </div>
      {skillsOpened ? (
        <div className={cn("flex min-h-0 flex-1 flex-col", onMembers && "hidden")}>
          <SkillsLibraryPage agents={agents} controlsSlot={skillsControlsSlot} active={!onMembers} />
        </div>
      ) : null}
    </div>
  );
}

function EmptyState({
  query,
  onBrowseSpecialists,
}: {
  query: string;
  onBrowseSpecialists: () => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
      <p className="text-sm text-muted-foreground">
        {query
          ? t("Nothing matches your search.")
          : t("No agents yet. Create one with your Agent Manager, or browse the talent pool.")}
      </p>
      {!query ? (
        <Button size="sm" variant="outline" className="mt-1 gap-1.5" onClick={onBrowseSpecialists}>
          <SpecialistsIcon className="size-3.5" />
          {t("Browse talent pool")}
        </Button>
      ) : null}
    </div>
  );
}

function AgentRow({
  agent,
  status,
  lastActiveAt,
  activityState,
  borrowed,
  root = false,
  onOpen,
  onChat,
}: {
  agent: Agent;
  status: OrganizationAgentStatus;
  lastActiveAt: string | null;
  activityState: AgentActivityState;
  /** Someone else's agent, listed here because this member works with it. */
  borrowed: boolean;
  /** The 管理者 root row, which sits above the member lanes. */
  root?: boolean;
  onOpen: (agentSlug: string) => void;
  onChat: (agentSlug: string) => void;
}) {
  const t = useT();
  const lastActiveLabel = status.label === "Working" ? t("just now")
    : activityState === "loading" ? t("Checking…")
      : activityState === "unavailable" ? "—"
        : lastActiveAt ? formatAgentVersionRelative(lastActiveAt, t) : "—";
  const lastActiveDescription = status.label === "Working" ? t("This agent is working on a request.")
    : activityState === "loading" ? t("Checking agent activity.")
      : activityState === "unavailable" ? t("Activity could not be checked. It will refresh automatically.")
        : lastActiveAt ? new Date(lastActiveAt).toLocaleString()
          : t("No activity in the available history.");
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(agent.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(agent.id);
        }
      }}
      className={cn(
        "group flex cursor-pointer items-center gap-3 border-b px-6 py-2 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none max-md:px-3",
        root && "bg-muted/20",
      )}
    >
      <div className={cn("flex min-w-0 flex-1 items-center gap-2.5", !root && "pl-4 max-md:pl-2")}>
        <AgentAvatar
          slug={agent.id}
          name={agent.name}
          isLeader={root}
          px={28}
          className="size-7 shrink-0"
        />
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-medium">{agent.name}</span>
            {borrowed ? (
              <SharedAgentIndicator description={t("Shared with this member — owned elsewhere")} />
            ) : null}
          </span>
          <span className="mt-0.5 min-w-0 truncate text-[11px] text-muted-foreground" title={agent.description || displayAgentHandle(agent.handle)}>
            {agent.description || displayAgentHandle(agent.handle)}
          </span>
          <span className="mt-1 md:hidden"><OrganizationStatus status={status} /></span>
        </div>
      </div>

      {/* The model cell is the row's one editable field: changing it is a
          routine call ("move this one to a cheaper tier"), and making the
          whole roster editable from one list beats opening each agent. The
          picker stops the click from opening the row underneath it. */}
      <span
        className={cn(MODEL_COLUMN, "text-xs text-muted-foreground")}
        title={agent.llmProvider}
      >
        <AgentModelPicker
          agent={{
            slug: agent.id,
            model: agent.llmProvider,
            canChangeModel: agent.canEdit === true || agent.canChangeModel === true,
          }}
        />
      </span>
      <span className={STATUS_COLUMN}>
        <OrganizationStatus status={status} />
      </span>
      <span className={cn(ACTIVITY_COLUMN, "text-xs tabular-nums text-muted-foreground")} title={lastActiveDescription}>
        {lastActiveLabel}
      </span>
      {/* Hover-revealed on desktop; a phone has no hover, and the row itself opens
          the agent, so the column goes rather than sit invisible in the width. */}
      <span className="flex w-16 shrink-0 items-center justify-end gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:hidden">
        <Button
          size="sm"
          variant="ghost"
          className="size-7 p-0 text-muted-foreground"
          aria-label={t("Chat with {name}", { name: agent.name })}
          title={t("Chat")}
          onClick={(e) => {
            e.stopPropagation();
            onChat(agent.id);
          }}
        >
          <MessageSquare className="size-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="size-7 p-0 text-muted-foreground"
          aria-label={t("Open settings")}
          title={t("Open settings")}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(agent.id);
          }}
        >
          <Settings2 className="size-3.5" />
        </Button>
      </span>
    </div>
  );
}

function OrganizationStatus({ status }: { status: OrganizationAgentStatus }) {
  const t = useT();
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 text-[11px]", {
      "text-blue-600 dark:text-blue-400": status.tone === "working",
      "text-amber-700 dark:text-amber-400": status.tone === "attention",
      "text-muted-foreground": status.tone === "ready" || status.tone === "muted",
    })} title={t(status.description)}>
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", {
        "animate-pulse bg-blue-500": status.tone === "working",
        "bg-amber-500": status.tone === "attention",
        "bg-emerald-500": status.tone === "ready",
        "bg-muted-foreground/50": status.tone === "muted",
      })} />
      <span className="truncate">{t(status.label)}</span>
    </span>
  );
}
