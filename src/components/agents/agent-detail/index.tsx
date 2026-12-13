"use client";

import { AlertTriangle, ChevronDown, CopyPlus, GitBranch, Loader2, Lock, MessageSquare, Moon, MoreVertical, Trash2 } from "lucide-react";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import {
  AccountIcon,
  AgentIcon,
  AgentOverviewIcon,
  AuditIcon,
  ChannelsIcon,
  CloneIcon,
  KeychainIcon,
  McpIcon,
  MemoryIcon,
  ModelIcon,
  RemixIcon,
  SkillsIcon,
  SubagentsIcon,
  TasksIcon,
  TestsIcon,
  ToolsIcon,
  VersionsIcon,
} from "@/components/icons/emblems";
import {
  CapabilityChips,
  type CapabilityChipKind,
} from "@/components/agents/capability-chips";
import { formatCapabilityName } from "@/components/chat/chat-start-helpers";
import * as React from "react";
import toast from "react-hot-toast";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { findOwnAgentManager } from "@/components/agents/agent-manager";
import { buildAgentDetailUrl, buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type { Agent } from "@/components/shell/types";
import type { NavItem } from "@/components/shell/navigation";
import { DeleteAgentDialog } from "@/components/agents/delete-agent-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAgentDetail, withAgentDetail } from "@/components/agents/use-agent-detail";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useCloneToMyTeam } from "@/components/chat/use-clone-to-my-team";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { AgentModelPicker, ModelLabel } from "@/components/agents/agent-model-picker";
import { cn } from "@/lib/utils";
import { AgentPublishBadge, AgentStatusBadge } from "../status-badges";
import type { AgentEditorPatch } from "../types";
import { AgentChannels } from "./channels";
import { AgentCharacter } from "./character";
import { AgentLogs } from "./logs";
import { AgentLlm } from "./llm";
import { AgentMemory } from "./memory";
import { AgentAccess } from "./access";
import { AgentOverview } from "./overview";
import { AgentConnections, agentHasConnections, useUnauthorizedConnectionCount } from "./connections";
import { AgentSkills } from "./skills";
import { AgentSubagents } from "./subagents";
import { AgentToolsConnected } from "./tools";
import { AgentTasks } from "./tasks";
import { AgentVersions } from "./versions";
import { AgentTestsPanel } from "../evals/tests-panel";

type AgentDetailTabId =
  | "overview"
  | "character"
  | "skills"
  | "tools"
  | "connections"
  | "subagents"
  | "channels"
  | "tasks"
  | "logs"
  | "tests"
  | "access"
  | "memory"
  | "llm"
  | "versions";

type AgentDetailTab = { id: AgentDetailTabId; label: string; icon: NavItem["icon"] };

const agentDetailTabGroups: { id: string; label: string; tabs: AgentDetailTab[] }[] = [
  {
    id: "profile",
    label: "Profile",
    tabs: [
      { id: "overview", label: "Overview", icon: AgentOverviewIcon },
      { id: "character", label: "Character", icon: AccountIcon },
      { id: "access", label: "Access", icon: KeychainIcon },
    ],
  },
  {
    id: "capabilities",
    label: "Capabilities",
    tabs: [
      { id: "llm", label: "Model", icon: ModelIcon },
      { id: "tools", label: "Tools", icon: ToolsIcon },
      { id: "skills", label: "Skills", icon: SkillsIcon },
      { id: "subagents", label: "Subagents", icon: SubagentsIcon },
      { id: "connections", label: "Connections", icon: McpIcon },
      { id: "channels", label: "Channels", icon: ChannelsIcon },
    ],
  },
  {
    id: "runtime",
    // These tabs manage this agent's work, memory and versions. Agent computer
    // settings (size, power, restart) live in Settings.
    label: "Management",
    tabs: [
      { id: "tasks", label: "Scheduled tasks", icon: TasksIcon },
      // There is no "API" tab: the serverless lane (Enable API / synced
      // off-runtime copies) is gone — code removed in #194, tables dropped by
      // migration 20260714120000, zero rows left. Every agent here is
      // runtime-backed.
      // The tab id stays `logs`: it is the routing key in shell URLs pinned
      // before the rename, and deep links to it are already out there.
      { id: "logs", label: "Run history", icon: AuditIcon },
      { id: "tests", label: "Tests", icon: TestsIcon },
      { id: "memory", label: "Memory", icon: MemoryIcon },
      // No "Permissions" tab: it listed approval gates (delete, sensitive
      // commands, private files) and a shell network block that the agent
      // computer no longer enforces, so it was removed rather than left to
      // promise protections that do not exist. A stale `?tab=permissions`
      // link falls back to Overview.
      { id: "versions", label: "Versions", icon: VersionsIcon },
    ],
  },
];

const agentDetailTabs: AgentDetailTab[] = agentDetailTabGroups.flatMap((g) => g.tabs);

// Shell navigation writes browser history directly and dispatches popstate.
// Subscribe to it so tab clicks, deep links, and back/forward stay in sync.
const subscribeAgentLocation = (listener: () => void) => {
  window.addEventListener("popstate", listener);
  return () => window.removeEventListener("popstate", listener);
};
const agentTabSnapshot = () => new URLSearchParams(window.location.search).get("tab");

interface AgentDetailProps {
  agent: Agent;
  agents: Agent[];
  runtimeAgentsLoading?: boolean;
  onBack?: () => void;
  // Optional explicit refresh hook. Most save paths no longer need this —
  // saveAgent dispatches `agent-os:agent-saved` and both runtime/chat hooks
  // background-refetch. Kept as an escape hatch for callers that want a
  // forced reload from outside the React event flow.
  onAgentSaved?: () => Promise<void>;
  /**
   * Open a DM chat with this agent. Wired to the shell's `navigateToChat`, which
   * updates the URL *and* the shell's internal route in one step. The raw
   * `updateShellUrl` fallback below goes through a synthetic popstate instead;
   * the shell resolves the chat selection from the URL (`resolveChatSelection`),
   * so both land on the agent's DM.
   */
  onChat?: (agentSlug: string) => void;
}


const agentDetailTabIds = new Set<AgentDetailTabId>(
  agentDetailTabs.map((t) => t.id),
);

function isAgentDetailTabId(value: string | null | undefined): value is AgentDetailTabId {
  return Boolean(value && agentDetailTabIds.has(value as AgentDetailTabId));
}

/**
 * Where each header chip sends you — the tab that MANAGES that capability, so
 * MCP clients land on Tools, which is where they are attached.
 *
 * A total map rather than a ternary on purpose: adding a fourth chip kind then
 * fails to compile here instead of silently routing the new chip to Tools.
 */
const CAPABILITY_CHIP_TABS: Record<CapabilityChipKind, AgentDetailTabId> = {
  tools: "tools",
  skills: "skills",
  mcp: "tools",
};

/** A tab's body while the agent's full row (its prompt) is still loading. */
function AgentDetailTabSkeleton() {
  return (
    <div className="space-y-3 p-4" aria-busy>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export function AgentDetailSkeleton() {
  return (
    <div className="@container/agent-detail flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="w-full min-w-0 shrink-0 border-b bg-card/40 px-3 py-2.5 @[48rem]/agent-detail:px-4 @[48rem]/agent-detail:py-3">
        <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-2">
          <Skeleton className="size-10 rounded-full" />
          <div className="min-w-0 space-y-1.5">
            <Skeleton className="h-5 w-40 max-w-full" />
            <Skeleton className="h-3 w-32 max-w-full" />
          </div>
          <Skeleton className="size-9 rounded-md" />
          <Skeleton className="col-span-3 h-6 w-64 max-w-full" />
        </div>
      </div>
      <div className="shrink-0 overflow-hidden border-b bg-sidebar-accent/70 px-3 py-1.5 @[64rem]/agent-detail:hidden">
        <Skeleton className="h-9 w-full rounded-md @[36rem]/agent-detail:hidden" />
        <div className="hidden gap-1 @[36rem]/agent-detail:flex">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-9 w-28 shrink-0 rounded-md" />
          ))}
        </div>
      </div>
      <div className="flex min-h-0 w-full min-w-0 flex-1">
        <div className="hidden w-52 shrink-0 border-r p-3 @[64rem]/agent-detail:block">
          <div className="space-y-3">
            {[0, 1, 2].map((group) => (
              <div key={group} className="space-y-2">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-8 w-full rounded-md" />
                <Skeleton className="h-8 w-4/5 rounded-md" />
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1 p-4">
          <div className="rounded-lg border bg-card p-4">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="mt-6 h-4 w-24" />
            <Skeleton className="mt-3 h-10 w-full rounded-md" />
            <Skeleton className="mt-5 h-4 w-36" />
            <Skeleton className="mt-3 h-32 w-full rounded-md" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The page a member sees for an agent they cannot run.
 *
 * A private agent's CONFIG reaches only those who may run it, plus everyone
 * when its owner shares the blueprint (`cloneable`, for the clone gallery) —
 * the API redacts it otherwise. This page is also the door to the agent's
 * CONVERSATIONS — its Run history
 * tab lists the LINE/Lark transcripts, its Memory tab the stored threads. Those
 * are refused server-side now (`getSessionAccess`, and the channel-thread
 * listing route), so the page behind this card would render a wall of 403s.
 *
 * The blur sits over a SKELETON, never the real page: CSS blur hides nothing —
 * the text would still be in the DOM in plaintext — and mounting the live page
 * would fire a burst of requests that are all about to be denied. A blurred
 * skeleton is honest about both.
 */
function AgentDetailLocked({
  agent,
  onBack,
}: {
  agent: Agent;
  onBack?: () => void;
}) {
  const t = useT();
  // The owner lets members copy it ("Allow remix"): the page stays closed, but
  // the copy is on offer here too, as on the agent's chat page and in the Inbox.
  const cloneSource = React.useMemo(
    () => (agent.cloneable === true && agent.dbId ? { id: agent.dbId, slug: agent.id } : null),
    [agent.cloneable, agent.dbId, agent.id],
  );
  const { myCopySlug, cloning, clone } = useCloneToMyTeam(cloneSource);
  return (
    <div className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 select-none opacity-70 blur-[6px]"
      >
        <AgentDetailSkeleton />
      </div>
      {/* Inline, NOT a <Dialog>. The dialog overlay portals to the body and
          carries its own `backdrop-blur`, which frosted the entire viewport —
          the workspace rail, the agent list, the breadcrumb — so the whole app
          looked broken rather than this one page being closed. Scoping the
          card to this region keeps the blur where it belongs: the body of the
          page you can't see, and nothing else.

          It is also why there's no dismiss affordance to get wrong: nothing is
          covering the rest of the app, so the member can just navigate away,
          and Back is a shortcut rather than the only exit. */}
      <div className="absolute inset-0 flex items-center justify-center bg-background/25 p-4">
        {/* Frosted rather than solid: the card's own `backdrop-blur` re-blurs
            whatever shows through it, so the copy stays legible at a much
            lower opacity than a flat panel would need. */}
        <div
          role="note"
          className="w-full max-w-md rounded-xl border bg-popover/70 p-6 text-popover-foreground shadow-lg backdrop-blur-md"
        >
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Lock className="size-4 shrink-0 text-muted-foreground" />
            {t("This agent is private")}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t(
              "{name} belongs to another member, and its settings and conversations are only visible to them. Ask its owner to share it with you if you need access.",
              { name: agent.name },
            )}
          </p>
          {cloneSource ? (
            <div className="mt-4 rounded-lg border bg-background/60 px-3 py-3">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <GitBranch aria-hidden="true" className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                {t("Invitation to clone")}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {myCopySlug
                  ? t("You already added a copy of this agent.")
                  : t("The copy joins your team — you'll connect your own accounts.")}
              </p>
              {myCopySlug ? null : (
                <Button size="sm" className="mt-3 h-8 gap-1.5" disabled={cloning} onClick={() => void clone()}>
                  {cloning ? <Loader2 className="size-4 animate-spin" /> : <CopyPlus className="size-4" />}
                  {t("Clone to my team")}
                </Button>
              )}
            </div>
          ) : null}
          {/* The one change an agent computer owner/admin may still make here
              (`canChangeAgentModelSync`) — the save sends the model alone. */}
          {agent.canChangeModel ? (
            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-background/60 px-3 py-2 text-sm">
                <span className="text-muted-foreground">{t("Model")}</span>
                <AgentModelPicker
                  agent={{ slug: agent.id, model: agent.llmProvider, canChangeModel: true }}
                  align="end"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t("As an admin you can change its model. Its owner is notified.")}
              </p>
            </div>
          ) : null}
          <div className="mt-5 flex justify-end">
            <Button variant={cloneSource && !myCopySlug ? "outline" : "default"} onClick={() => onBack?.()}>
              {t("Back to agents")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AgentDetail(props: AgentDetailProps) {
  // Gate before the real page MOUNTS, not inside it: its tabs fetch on mount,
  // and every one of those reads is about to be refused.
  if (props.agent.canRun === false) {
    return <AgentDetailLocked agent={props.agent} onBack={props.onBack} />;
  }
  return <AgentDetailContent {...props} />;
}

function AgentDetailContent({
  agent: listAgent,
  agents,
  runtimeAgentsLoading = false,
  onBack,
  onChat,
  // onAgentSaved is part of the public prop contract (see interface above)
  // but the in-page save flow no longer needs it; the agent-os:agent-saved
  // window event drives reconciliation.
}: AgentDetailProps) {
  const t = useT();
  // The list row is slim: the prompt text and profile card arrive with the
  // agent's own read and are laid over it here, so every tab below sees one
  // complete agent. Tabs that edit the prompt wait for it (see `detailReady`)
  // rather than seeding an editor from an empty string.
  const detail = useAgentDetail(listAgent.id);
  const agent = withAgentDetail(listAgent, detail.agent);
  const detailReady = agent.instructions !== undefined || (!detail.loading && detail.agent === null);
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const rawTab = React.useSyncExternalStore(subscribeAgentLocation, agentTabSnapshot, () => null);
  // Access is about other people: who may chat, edit or copy, and whose the
  // agent is. A local edition has one person, so it has no such tab, and an
  // old link to it opens Overview.
  const localEdition = isLocalEdition();
  const tab: AgentDetailTabId =
    isAgentDetailTabId(rawTab) && !(localEdition && rawTab === "access") ? rawTab : "overview";

  // Delete-agent flow: general-purpose removal (any agent), backed by
  // DELETE /api/agents/[agentId]. Confirm in a dialog, then leave the detail view
  // and let the agent-os:agent-saved listeners refresh the fleet.
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const deleteAgent = React.useCallback(async () => {
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `delete failed (${res.status})`);
      }
      // Dispatched before agent-os:agent-saved: this one carries the slug, so the
      // agents cache drops the row up front and the refetch it triggers only
      // confirms it — the fleet we're about to navigate back to is already
      // correct. It also lets the shell prune this agent's real threads from
      // conversation state (the agents refetch only drops the synthetic
      // placeholder, not the real sessions). `agent.id` is the slug here.
      window.dispatchEvent(
        new CustomEvent("agent-os:agent-deleted", { detail: { slug: agent.id } }),
      );
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      toast.success(t("{name} deleted.", { name: agent.name }));
      setDeleteOpen(false);
      onBack?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  }, [apiFetch, agent.id, agent.name, onBack, t]);

  // Clone and Remix share the copy rule in agent-clone.ts: your
  // own agent, an agent shared with everyone, or a private one whose owner
  // turned on "Allow remix" (`cloneable`). Being shared on a private agent is
  // not enough. Clone copies the saved configuration directly; Remix shapes
  // a new agent in a conversation with the caller's Agent Manager.
  const canCopy =
    agent.isOwner === true || agent.runVisibility === "public" || agent.cloneable === true;
  const [cloning, setCloning] = React.useState(false);
  const cloneAgent = async () => {
    if (cloning || deleting || !canCopy) return;
    const sourcePath = window.location.pathname;
    setCloning(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/clone`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => null)) as {
        error?: unknown;
        agent?: { slug?: string };
      } | null;
      if (!res.ok) {
        throw new Error(typeof body?.error === "string" ? body.error : t("Couldn't clone this agent. Please try again."));
      }
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      toast.success(t("Cloned into your agents"));
      if (body?.agent?.slug && window.location.pathname === sourcePath) {
        // Reload on the new copy: the shell's cached roster doesn't contain
        // it yet, and an immediate SPA navigation would select another agent.
        window.location.assign(buildAgentDetailUrl(workspaceSlug ?? "", body.agent.slug));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Couldn't clone this agent. Please try again."));
    } finally {
      setCloning(false);
    }
  };
  const manager = findOwnAgentManager(agents);
  const remixAgent = () => {
    if (!manager) return;
    const params = new URLSearchParams({
      agent: manager.id,
      q: t(
        "Help me remix {name} (`{slug}`) into a new private agent of my own. Review its instructions, tools and skills, then ask me what I'd like to change before creating the new agent. Keep the original unchanged and help me set up any connections the new agent needs.",
        { name: agent.name, slug: agent.id },
      ),
    });
    updateShellUrl(
      `${buildModuleUrl(workspaceSlug ?? "", "chat", "Direct messages")}?${params}`,
    );
  };

  // Server-computed edit access (see src/lib/agents/edit-access.ts): owner and
  // collaborators always; workspace admins only for workspace-shared agents.
  // Another member's private agent renders read-only — config stays visible
  // (config visibility is workspace-wide, feeding the clone gallery), but the
  // editing surfaces are disabled and the mutation routes 403 regardless.
  // Fail closed on undecorated rows.
  const canEdit = agent.canEdit ?? false;
  // An agent computer owner/admin may still change the model of an agent they
  // can't otherwise edit — the LLM tab stays live for them, nothing else.
  const canChangeModel = canEdit || (agent.canChangeModel ?? false);
  const canDelete = agent.canDelete ?? false;
  // Sleep and startup are normal transitions. Keep their explanatory badges
  // and wait for the agent computer to serve before showing Chat.
  const { sleeping: runtimeSleeping, starting: runtimeStarting } = useRuntimeSleeping();
  // Disable a tab's controls (inputs, save/restore buttons) for read-only
  // viewers. The server gates are authoritative; this keeps the page honest.
  const editorGuard = React.useCallback(
    (node: React.ReactNode) => (canEdit ? node : <fieldset disabled>{node}</fieldset>),
    [canEdit],
  );

  // The Connections tab only applies to agents that actually own external
  // connections (specialists like freee); hide it everywhere else.
  const showConnections = agentHasConnections(agent);
  // Warn when attached connections still need authorizing, and guide there.
  const unauthorizedConnections = useUnauthorizedConnectionCount(agent);
  const needsConnectionAuth = showConnections && unauthorizedConnections > 0;
  const visibleTabGroups = React.useMemo(
    () =>
      agentDetailTabGroups.map((g) => ({
        ...g,
        tabs: g.tabs.filter(
          (ti) => (ti.id !== "connections" || showConnections) && (ti.id !== "access" || !localEdition),
        ),
      })),
    [localEdition, showConnections],
  );
  const visibleTabs = React.useMemo(
    () => visibleTabGroups.flatMap((g) => g.tabs),
    [visibleTabGroups],
  );
  const chatHref = `${buildModuleUrl(workspaceSlug ?? "chat", workspaceSlug ? "chat" : "Direct messages", workspaceSlug ? "Direct messages" : undefined)}?agent=${encodeURIComponent(agent.id)}`;

  // Capability counters on the identity row, mirroring the chat hub's header.
  // Here each chip navigates to the tab where that capability is managed
  // (MCP servers live on the Tools tab) instead of opening an inline list.
  const toolItems = React.useMemo(
    () => (agent.toolNames ?? []).map((id) => ({ id, name: formatCapabilityName(id) })),
    [agent.toolNames],
  );
  const skillItems = React.useMemo(
    () => (agent.skillNames ?? []).map((id) => ({ id, name: formatCapabilityName(id) })),
    [agent.skillNames],
  );
  const mcpItems = React.useMemo(
    () => (agent.mcpClientIds ?? []).map((id) => ({ id, name: formatCapabilityName(id) })),
    [agent.mcpClientIds],
  );

  const selectedTab = visibleTabs.find((item) => item.id === tab) ?? visibleTabs[0];
  const SelectedTabIcon = selectedTab.icon;

  // Reveal sections opened from links or capability chips, including when a
  // resize switches between the phone picker, tablet strip and desktop rail.
  const railTabRef = React.useRef<HTMLButtonElement | null>(null);
  const stripTabRef = React.useRef<HTMLButtonElement | null>(null);
  const stripRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const revealSelectedTab = () => {
      for (const el of [railTabRef.current, stripTabRef.current]) {
        el?.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    };
    revealSelectedTab();
    const observer = new ResizeObserver(revealSelectedTab);
    if (stripRef.current) observer.observe(stripRef.current);
    return () => observer.disconnect();
  }, [tab]);

  const setTab = React.useCallback(
    (next: AgentDetailTabId) => {
      const url = new URL(window.location.href);
      if (next === "overview") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      updateShellUrl(`${url.pathname}${url.search}${url.hash}`, "replace");
    },
    [],
  );

  const saveAgent = React.useCallback(
    async (patch: AgentEditorPatch) => {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: agent.id,
          ...patch,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : `save failed ${res.status}`);
      }
      // We used to `await onAgentSaved()` here AND dispatch `agent-os:agent-saved`.
      // Both ended up calling the same `runtimeAgents.refreshAgents()` (one
      // synchronously, one via window listener), and `useChatRuntimeAgents`
      // re-fetched on top — three /api/agents requests + three state
      // replacements per save, which read as a "full page refresh" every
      // time a tool was attached. We now dispatch the window event only;
      // both hooks listen, both refetch in background mode (loading stays
      // false because they already have data), so the agent detail page no
      // longer flickers and chat surfaces still see the new agent metadata.
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("agent-os:agent-saved"));
      }
    },
    [agent.id, apiFetch],
  );

  return (
    <div className="@container/agent-detail flex h-full min-h-0 w-full min-w-0 flex-col">
      {/* Blocked-state banner at the very top of the page (above the header):
          an unauthorized connection makes the agent unusable, so it reads as
          page state, not tab content. Full-bleed, and it stays put across tab
          switches; on the Connections tab itself the cards ARE the fix, so the
          banner yields. */}
      {!canEdit ? (
        <div className="flex w-full shrink-0 items-center gap-2.5 border-b bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" />
          <span>
            {canChangeModel
              ? t(
                  "Read-only — this agent belongs to another member. As an admin you can change only its model, on the LLM tab.",
                )
              : t(
                  "Read-only — this agent belongs to another member. Only its owner and collaborators can edit it.",
                )}
          </span>
        </div>
      ) : null}
      {needsConnectionAuth && tab !== "connections" ? (
        <button
          type="button"
          onClick={() => setTab("connections")}
          className="flex w-full shrink-0 items-center gap-2.5 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-left text-sm transition-colors hover:bg-amber-500/15"
        >
          <AlertTriangle className="size-4 shrink-0 text-amber-500" />
          <span className="flex-1 text-amber-700 dark:text-amber-300">
            {t("This specialist has a service to connect before it can be used.")}
          </span>
          <span className="shrink-0 text-xs font-medium text-amber-700 dark:text-amber-300">
            {t("Connect")} →
          </span>
        </button>
      ) : null}
      <div className="@container/agent-header w-full min-w-0 shrink-0 border-b bg-card/40 px-3 py-2.5 @[48rem]/agent-detail:px-4 @[48rem]/agent-detail:py-3">
        {onBack && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="mb-1 -ml-2 h-7 gap-1 px-2 text-muted-foreground hover:text-foreground md:hidden pointer-coarse:min-h-11"
          >
            <ChevronDown className="size-3.5 rotate-90" />
            {t("Fleet")}
          </Button>
        )}
        <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-2 @[44rem]/agent-header:grid-cols-[3rem_minmax(0,1fr)_auto] @[44rem]/agent-header:gap-x-3">
          <div className="size-10 @[44rem]/agent-header:size-12">
            <AgentAvatar slug={agent.handle} name={agent.name} px={64} />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5">
              <h1 className="line-clamp-2 min-w-0 break-words text-base font-semibold tracking-tight @[30rem]/agent-header:text-lg @[44rem]/agent-header:text-xl" title={agent.name}>
                {agent.name}
              </h1>
              {agent.runVisibility === "private" && !localEdition ? (
                <span
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-muted p-1 text-[11px] font-medium text-muted-foreground @[44rem]/agent-header:px-2 @[44rem]/agent-header:py-0.5"
                  title={t("Private — only its owner can chat with this agent.")}
                >
                  <Lock className="size-3" />
                  <span className="sr-only @[44rem]/agent-header:not-sr-only">{t("Private")}</span>
                </span>
              ) : null}
              {agent.publishStatus && agent.publishStatus !== "published" ? (
                <AgentPublishBadge status={agent.publishStatus} />
              ) : null}
            </div>
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground" title={displayAgentHandle(agent.handle)}>
              <AgentIcon className="size-3 shrink-0" />
              <span className="truncate font-mono">{displayAgentHandle(agent.handle)}</span>
            </span>
          </div>
          <div className="flex items-center justify-end gap-1 @[44rem]/agent-header:gap-2">
            {canCopy ? (
              <div className="hidden items-center gap-2 @[44rem]/agent-header:flex">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void cloneAgent()}
                        disabled={cloning || deleting}
                        aria-busy={cloning}
                        className="h-8 gap-1.5 pointer-coarse:h-11"
                      />
                    }
                  >
                    {cloning ? <Loader2 className="size-4 animate-spin" /> : <CloneIcon className="size-4" />}
                    {cloning ? t("Cloning…") : t("Clone")}
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="end" className="max-w-72 leading-relaxed">
                    {t("Create a private copy of this agent's saved configuration. Connected accounts and conversation history aren't copied.")}
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={remixAgent}
                        disabled={!manager || cloning || deleting}
                        focusableWhenDisabled
                        className="h-8 gap-1.5 data-disabled:opacity-50 pointer-coarse:h-11"
                      />
                    }
                  >
                    <RemixIcon className="size-4" />
                    {t("Remix")}
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="end" className="max-w-72 leading-relaxed">
                    {manager
                      ? t("Create your own private version of this agent with Agent Manager. Customize its instructions, tools, and skills while keeping the original unchanged.")
                      : runtimeAgentsLoading
                        ? t("Loading…")
                        : t("Your Agent Manager isn't available yet.")}
                  </TooltipContent>
                </Tooltip>
              </div>
            ) : null}
            {/* The wake control owns the sleeping/starting state. */}
            {!runtimeSleeping && !runtimeStarting ? (
              <Button
                type="button"
                size="sm"
                onClick={() => (onChat ? onChat(agent.id) : updateShellUrl(chatHref))}
                aria-label={t("Chat")}
                title={t("Chat")}
                className="size-9 gap-1.5 px-0 @[24rem]/agent-header:w-auto @[24rem]/agent-header:px-3 @[44rem]/agent-header:h-8 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              >
                <MessageSquare className="size-4" />
                <span className="sr-only @[24rem]/agent-header:not-sr-only">{t("Chat")}</span>
              </Button>
            ) : null}
            {canCopy || canDelete ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-9 text-muted-foreground hover:text-foreground @[44rem]/agent-header:size-8 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                      aria-label={t("Agent actions")}
                      aria-busy={cloning}
                    />
                  }
                >
                  {cloning ? <Loader2 className="size-4 animate-spin" /> : <MoreVertical className="size-4" />}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  {canCopy ? (
                    <>
                      <DropdownMenuItem
                        className="gap-2 py-2 pointer-coarse:min-h-11"
                        onClick={() => void cloneAgent()}
                        disabled={cloning || deleting}
                      >
                        <CloneIcon className="size-4" />
                        {cloning ? t("Cloning…") : t("Clone")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="gap-2 py-2 pointer-coarse:min-h-11"
                        onClick={remixAgent}
                        disabled={!manager || cloning || deleting}
                        title={!manager ? t("Your Agent Manager isn't available yet.") : undefined}
                      >
                        <RemixIcon className="size-4" />
                        {t("Remix")}
                      </DropdownMenuItem>
                    </>
                  ) : null}
                  {canCopy && canDelete ? <DropdownMenuSeparator /> : null}
                  {canDelete ? (
                    <DropdownMenuItem
                      variant="destructive"
                      className="gap-2 whitespace-nowrap py-2 pointer-coarse:min-h-11"
                      disabled={cloning || deleting}
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 className="size-4" />
                      {t("Delete agent")}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
          <div className="col-span-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground @[44rem]/agent-header:col-span-2 @[44rem]/agent-header:col-start-2">
            {agent.llmProvider ? (
              <span className="inline-flex min-w-0 max-w-full items-center gap-1" title={agent.llmProvider}>
                <ModelIcon className="size-3 shrink-0" />
                <ModelLabel model={agent.llmProvider} />
              </span>
            ) : null}
            <CapabilityChips
              toolItems={toolItems}
              skillItems={skillItems}
              mcpItems={mcpItems}
              onOpen={(kind) => setTab(CAPABILITY_CHIP_TABS[kind])}
            />
            {runtimeAgentsLoading ? (
              <Skeleton className="h-6 w-20 rounded-md" />
            ) : !agent.runtimeLive ? (
              runtimeSleeping ? (
                // Asleep runtime = every agent unloaded by design. A calm
                // "sleeping" chip, not an amber warning; chatting (or the wake
                // banner) wakes the runtime and loads the agent.
                <Badge
                  variant="outline"
                  title={t("The agent computer is asleep. The agent loads automatically when it wakes.")}
                  className="h-6 gap-1.5 border-muted bg-muted text-[11px] text-muted-foreground"
                >
                  <Moon className="size-3" />
                  {t("Sleeping")}
                </Badge>
              ) : runtimeStarting ? (
                // Mid-wake boot window: progress, not a problem.
                <Badge
                  variant="outline"
                  className="h-6 gap-1.5 border-muted bg-muted text-[11px] text-muted-foreground"
                >
                  <Loader2 className="size-3 animate-spin" />
                  {t("Agent computer starting…")}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  title={t("The agent computer can't run this agent right now. Try again in a moment; if it persists, check Settings → Status.")}
                  className="h-6 gap-1.5 border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300"
                >
                  <AlertTriangle className="size-3" />
                  {t("Unavailable")}
                </Badge>
              )
            ) : null}
            {agent.status === "suspended" ? <AgentStatusBadge status={agent.status} /> : null}
          </div>
        </div>
      </div>

      <DeleteAgentDialog
        agent={deleteOpen ? agent : null}
        deleting={deleting}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void deleteAgent()}
      />

      <nav
        aria-label={t("Agent details")}
        className="shrink-0 border-b bg-sidebar-accent/70 px-3 py-1.5 @[36rem]/agent-detail:hidden"
      >
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="flex min-h-9 w-full items-center gap-2 rounded-md bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
              />
            }
          >
            <SelectedTabIcon className="size-4 shrink-0" />
            <span className="truncate">{t(selectedTab.label)}</span>
            {selectedTab.id === "connections" && needsConnectionAuth ? (
              <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />
            ) : null}
            <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-[min(26rem,var(--available-height))]">
            <DropdownMenuRadioGroup value={tab} onValueChange={(value) => {
              if (isAgentDetailTabId(value)) setTab(value);
            }}>
              {visibleTabGroups.map((group, index) => (
                <React.Fragment key={group.id}>
                  {index > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="px-2">{t(group.label)}</DropdownMenuLabel>
                    {group.tabs.map((item) => {
                      const Icon = item.icon;
                      return (
                        <DropdownMenuRadioItem key={item.id} value={item.id} className="gap-2 py-2 pl-2 pointer-coarse:min-h-11">
                          <Icon className="size-4" />
                          {t(item.label)}
                          {item.id === "connections" && needsConnectionAuth ? (
                            <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title={t("Connection needs authorization")} />
                          ) : null}
                        </DropdownMenuRadioItem>
                      );
                    })}
                  </DropdownMenuGroup>
                </React.Fragment>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>

      <nav
        ref={stripRef}
        role="tablist"
        aria-orientation="horizontal"
        aria-label={t("Agent details")}
        className="hidden min-w-0 shrink-0 scroll-px-3 overflow-x-auto border-b bg-sidebar-accent/70 px-3 py-1.5 @[36rem]/agent-detail:block @[64rem]/agent-detail:hidden"
      >
        <div className="flex w-max min-w-full items-center gap-1">
          {visibleTabs.map((item) => {
            const Icon = item.icon;
            const active = item.id === tab;
            return (
              <button
                key={item.id}
                ref={active ? stripTabRef : undefined}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={cn(
                  "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11",
                  active
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                {t(item.label)}
                {item.id === "connections" && needsConnectionAuth ? (
                  <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title={t("Connection needs authorization")} />
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>

      <div className="flex min-h-0 w-full min-w-0 flex-1">
        <nav
          role="tablist"
          aria-orientation="vertical"
          aria-label={t("Agent details")}
          className="hidden w-52 shrink-0 scroll-py-3 flex-col gap-3 overflow-y-auto border-r bg-sidebar-accent/70 p-3 @[64rem]/agent-detail:flex"
        >
          {visibleTabGroups.map((group) => (
            <div key={group.id} className="space-y-1">
              {/* Same inset as the rows, so the heading starts on the icons' edge. */}
              <div className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {t(group.label)}
              </div>
              <div className="flex flex-col gap-0.5">
                {group.tabs.map((item) => {
                  const Icon = item.icon;
                  const active = item.id === tab;
                  return (
                    <button
                      key={item.id}
                      ref={active ? railTabRef : undefined}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(item.id)}
                      className={cn(
                        "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        active
                          ? "bg-background font-medium text-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                      {t(item.label)}
                      {item.id === "connections" && needsConnectionAuth ? (
                        <span
                          className="ml-auto size-2 shrink-0 rounded-full bg-amber-500"
                          title={t("Connection needs authorization")}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <ScrollArea className="min-w-0 flex-1">
          <div className="@container/agent space-y-4 p-4">
            {tab === "overview" && (
              <AgentOverview agent={agent} onSelectTab={setTab} />
            )}
            {tab === "character" &&
              editorGuard(
                detailReady ? (
                  <AgentCharacter agent={agent} onSave={saveAgent} />
                ) : (
                  <AgentDetailTabSkeleton />
                ),
              )}
            {tab === "skills" && editorGuard(<AgentSkills agent={agent} onSave={saveAgent} />)}
            {tab === "tools" && editorGuard(<AgentToolsConnected agent={agent} onSave={saveAgent} />)}
            {tab === "connections" && editorGuard(<AgentConnections agent={agent} />)}
            {tab === "subagents" && editorGuard(<AgentSubagents agent={agent} onSave={saveAgent} />)}
            {tab === "channels" && editorGuard(<AgentChannels agent={agent} />)}
            {tab === "tasks" && (
              <AgentTasks
                key={agent.id}
                agent={agent}
                onChat={() => onChat ? onChat(agent.id) : updateShellUrl(chatHref)}
              />
            )}
            {tab === "logs" && <AgentLogs agent={agent} />}
            {/* Tests gates editing itself; runners may still start a run. */}
            {tab === "tests" && (
              <AgentTestsPanel key={agent.id} agentSlug={agent.id} />
            )}
            {/* Access manages its own rule via can_manage / can_reassign. */}
            {tab === "access" && (
              <AgentAccess
                agent={agent}
                needsConnectionAuth={needsConnectionAuth}
                onReviewConnection={() => setTab("connections")}
              />
            )}
            {tab === "memory" && editorGuard(<AgentMemory agent={agent} />)}
            {tab === "llm" &&
              (canChangeModel ? (
                <AgentLlm agent={agent} onSave={saveAgent} />
              ) : (
                editorGuard(<AgentLlm agent={agent} onSave={saveAgent} />)
              ))}
            {tab === "versions" && editorGuard(<AgentVersions agent={agent} />)}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}
