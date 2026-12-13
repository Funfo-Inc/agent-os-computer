"use client";

import {
  CopyPlus,
  EllipsisVertical,
  GitFork,
  Link2,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Search,
  Trash2,
  User,
  Users,
} from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import type { Agent, RuntimeAgentsState } from "@/components/shell/types";
import { useAgentRecentUsers } from "@/components/agents/canvas/use-agent-recent-users";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { DeleteAgentDialog } from "@/components/agents/delete-agent-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { buildModuleUrl } from "@/components/shell/navigation";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { DEFAULT_MASTRA_MODEL } from "@/lib/mastra/default-agents";
import { isRuntimeBootingMessage, sanitizeRuntimeError } from "@/lib/runtime/unavailable";
import { useMissingAgentKeys } from "./use-missing-agent-keys";
import { AgentStatusDot, agentNeedsReview } from "./status-badges";

export type FleetFilter = "all" | "mine" | "running" | "review";

const fleetFilterLabel: Record<FleetFilter, string> = {
  all: "All agents",
  mine: "My agents",
  running: "Running",
  review: "Needs review",
};

type FleetMember = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: string;
};

type OwnerGroup = {
  key: string;
  label: string;
  avatarUrl: string | null;
  isYou: boolean;
  agents: Agent[];
};

const UNOWNED_KEY = "__unowned__";

function fleetMemberLabel(member: FleetMember): string {
  return member.name || member.email || member.userId.slice(0, 8);
}

function AgentRowSkeleton() {
  return (
    <li className="grid grid-cols-1 gap-2 px-4 py-3 @xl:grid-cols-[minmax(0,1.6fr)_minmax(0,3fr)_110px] @xl:items-center">
      <div className="flex min-w-0 items-center gap-3">
        <Skeleton className="aspect-square size-8 shrink-0 rounded-md" />
        <div className="min-w-0 space-y-1.5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-3 w-16" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Skeleton className="h-3 w-64 max-w-full" />
        <Skeleton className="h-3 w-40 max-w-full" />
      </div>
      <div className="flex shrink-0 items-center gap-1 @xl:justify-end">
        <Skeleton className="size-7 rounded-md" />
        <Skeleton className="size-7 rounded-md" />
      </div>
    </li>
  );
}

interface AgentFleetProps {
  filter: FleetFilter;
  agents: Agent[];
  runtimeState: RuntimeAgentsState & {
    fleetAgents: Agent[];
    refreshAgents: (signal?: AbortSignal) => Promise<void>;
    refreshing?: boolean;
  };
  createInitiallyOpen?: boolean;
  onOpen: (id: string) => void;
  onChat: (agentSlug: string) => void;
}

export function AgentFleet({
  filter,
  agents,
  runtimeState,
  createInitiallyOpen = false,
  onOpen,
  onChat,
}: AgentFleetProps) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const { starting: runtimeStarting } = useRuntimeSleeping();
  const [query, setQuery] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(createInitiallyOpen);
  const [createName, setCreateName] = React.useState("");
  const [createModel, setCreateModel] = React.useState(DEFAULT_MASTRA_MODEL);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  React.useEffect(() => {
    if (createInitiallyOpen) setCreateOpen(true);
  }, [createInitiallyOpen]);

  const createAgent = React.useCallback(async () => {
    setCreating(true);
    setCreateError(null);
    try {
      const name = createName.trim();
      // Every agent is a workspace (runtime) agent — the serverless "Enable
      // API" copy this used to exclude no longer exists (removed in #194).
      const instructions = `You are ${name || "this agent"}, a helpful assistant for this agent computer. Use your agent computer carefully.`;
      // Left at the default, the server picks the lane this computer runs on.
      const model = createModel.trim();
      const res = await apiFetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          ...(model && model !== DEFAULT_MASTRA_MODEL ? { model } : {}),
          instructions,
          tool_names: [],
          skill_names: [],
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(typeof body?.error === "string" ? body.error : `create failed ${res.status}`);
      }
      await runtimeState.refreshAgents();
      setCreateOpen(false);
      setCreateName("");
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  }, [apiFetch, createModel, createName, runtimeState]);

  const filtered = agents.filter((a) => {
    if (filter === "mine" && !a.isOwner) return false;
    if (filter === "review" && !agentNeedsReview(a)) return false;
    if (filter === "running" && a.status !== "running") return false;
    if (!query) return true;
    const q = query.toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      (a.description ?? "").toLowerCase().includes(q) ||
      a.handle.toLowerCase().includes(q) ||
      a.llmProvider.toLowerCase().includes(q)
    );
  });

  // Workspace members, to resolve each agent's `ownerUserId` to a display name
  // and to know which group is the caller's own. Cheap read; the list renders
  // fine before it arrives (owners just show as a short id until it lands).
  const [members, setMembers] = React.useState<Map<string, FleetMember>>(new Map());
  const [callerUserId, setCallerUserId] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/agents/access/members");
        if (!res.ok) return;
        const body = (await res.json()) as {
          members?: FleetMember[];
          callerUserId?: string;
        };
        if (cancelled) return;
        setMembers(new Map((body.members ?? []).map((m) => [m.userId, m])));
        setCallerUserId(body.callerUserId ?? null);
      } catch {
        /* leave owners as ids — non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch]);

  // The collaboration signals: who ran each shared agent recently (adoption),
  // clone lineage (fork counts + "forked from"), and the clone/share actions.
  const { bySlug: recentUsersBySlug } = useAgentRecentUsers();
  const agentBySlug = React.useMemo(
    () => new Map(agents.map((a) => [a.id, a])),
    [agents],
  );
  const slugByDbId = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) if (a.dbId) map.set(a.dbId, a.id);
    return map;
  }, [agents]);
  const forkCountBySlug = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of agents) {
      if (!a.clonedFromAgentId) continue;
      const originSlug = slugByDbId.get(a.clonedFromAgentId);
      if (!originSlug || originSlug === a.id) continue;
      counts.set(originSlug, (counts.get(originSlug) ?? 0) + 1);
    }
    return counts;
  }, [agents, slugByDbId]);

  const [cloningSlug, setCloningSlug] = React.useState<string | null>(null);
  const cloneAgent = React.useCallback(
    async (a: Agent) => {
      setCloningSlug(a.id);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(a.id)}/clone`, {
          method: "POST",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        await runtimeState.refreshAgents();
        toast.success(t("Cloned into your agents"));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setCloningSlug(null);
      }
    },
    [apiFetch, runtimeState, t],
  );

  // Blueprint sharing on an OWN private agent: members may clone it (config
  // only — auth never copies) while it stays private/chattable by you alone.
  // A toggle: the same item turns it back off.
  const [cloneableSlug, setCloneableSlug] = React.useState<string | null>(null);
  const setAgentCloneable = React.useCallback(
    async (a: Agent, next: boolean) => {
      setCloneableSlug(a.id);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(a.id)}/access`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cloneable: next }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        await runtimeState.refreshAgents();
        toast.success(
          next
            ? t("Members can now clone this agent (its auth stays yours).")
            : t("Cloning turned off."),
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setCloneableSlug(null);
      }
    },
    [apiFetch, runtimeState, t],
  );

  // "Introduce this agent": blueprint sharing with a handable artifact — make
  // sure the agent is cloneable, then copy a link to the agent's CHAT page,
  // where any teammate sees the inline clone card (chat-agent-hub.tsx). The
  // old ?introduce dialog is gone; the shell forwards legacy links
  // (legacyIntroduceUrl).
  const introduceAgent = React.useCallback(
    async (a: Agent) => {
      setCloneableSlug(a.id);
      try {
        if (a.cloneable !== true) {
          const res = await apiFetch(`/api/agents/${encodeURIComponent(a.id)}/access`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cloneable: true }),
          });
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { error?: string } | null;
            throw new Error(body?.error ?? `HTTP ${res.status}`);
          }
          await runtimeState.refreshAgents();
        }
        const url = `${window.location.origin}${buildModuleUrl(workspaceSlug ?? "", "chat", "Direct messages")}?agent=${encodeURIComponent(a.id)}`;
        await navigator.clipboard.writeText(url);
        toast.success(t("Link copied — teammates with it can clone this agent."));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setCloneableSlug(null);
      }
    },
    [apiFetch, runtimeState, t, workspaceSlug],
  );

  // One-click publish of an OWN private agent to the whole workspace — the
  // lowest-friction share path. Reverting (or per-member grants) lives on the
  // agent detail Access tab; `member_user_ids` is deliberately not sent so
  // existing explicit grants are untouched.
  const [sharingSlug, setSharingSlug] = React.useState<string | null>(null);
  const shareAgent = React.useCallback(
    async (a: Agent) => {
      setSharingSlug(a.id);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(a.id)}/access`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ run_visibility: "public" }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        await runtimeState.refreshAgents();
        toast.success(t("Now shared with the agent computer"));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setSharingSlug(null);
      }
    },
    [apiFetch, runtimeState, t],
  );

  // Row-level delete — same flow as the agent-detail dropdown (confirm dialog →
  // DELETE /api/agents/[agentId] → window events so the shell prunes threads and
  // the fleet listeners drop the row + refetch). Shown where the API allows it:
  // your own agents, or any agent when you're a workspace owner/admin.
  const [deleteTarget, setDeleteTarget] = React.useState<Agent | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  // The row whose DELETE is in flight — dimmed and inert underneath the dialog
  // so the list never looks untouched while the request is still running.
  const [deletingSlug, setDeletingSlug] = React.useState<string | null>(null);
  const deleteAgent = React.useCallback(async () => {
    if (!deleteTarget) return;
    const slug = deleteTarget.id;
    setDeleting(true);
    setDeletingSlug(slug);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(slug)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `delete failed (${res.status})`);
      }
      // Dispatched before agent-os:agent-saved: this one carries the slug, so the
      // agents cache drops the row up front and the refetch it triggers only
      // confirms it. It also lets the shell prune this agent's real threads from
      // conversation state. `Agent.id` holds the slug.
      window.dispatchEvent(new CustomEvent("agent-os:agent-deleted", { detail: { slug } }));
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      toast.success(t("{name} deleted.", { name: deleteTarget.name }));
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
      setDeletingSlug(null);
    }
  }, [apiFetch, deleteTarget, t]);

  const callerRole = callerUserId ? members.get(callerUserId)?.role ?? null : null;
  const callerIsAdmin = callerRole === "owner" || callerRole === "admin";

  // Group the (filtered) agents by owner. Your own group sorts first, then other
  // members by name, then any unowned/legacy agents. Replaces the old Version
  // column — ownership is the primary axis people scan this list by.
  const ownerGroups = React.useMemo<OwnerGroup[]>(() => {
    const byOwner = new Map<string, Agent[]>();
    for (const agent of filtered) {
      const key = agent.ownerUserId ?? UNOWNED_KEY;
      const list = byOwner.get(key);
      if (list) list.push(agent);
      else byOwner.set(key, [agent]);
    }
    const owned: OwnerGroup[] = [];
    let unowned: OwnerGroup | null = null;
    for (const [key, list] of byOwner) {
      if (key === UNOWNED_KEY) {
        unowned = { key, label: t("No owner"), avatarUrl: null, isYou: false, agents: list };
        continue;
      }
      const member = members.get(key);
      owned.push({
        key,
        label: member ? fleetMemberLabel(member) : key.slice(0, 8),
        avatarUrl: member?.avatarUrl ?? null,
        isYou: key === callerUserId,
        agents: list,
      });
    }
    owned.sort((a, b) => {
      if (a.isYou !== b.isYou) return a.isYou ? -1 : 1;
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    });
    return unowned ? [...owned, unowned] : owned;
  }, [filtered, members, callerUserId, t]);

  const runningCount = agents.filter((a) => a.status === "running").length;
  // `loading` also covers a refetch whose cached snapshot never got a runtime
  // verdict (see useRuntimeAgents) — skeleton over rows whose grey status
  // dots would be stale lies, like the runtime settings page does.
  const initialLoading = runtimeState.loading;
  const refreshing = runtimeState.refreshing === true && !initialLoading;
  // Which rows can't run for want of a key. The banner above says which KEY is
  // missing; this marks the AGENTS, so the answer is visible while scanning the
  // roster instead of only by reading the banner and mapping names to rows.
  const keyGapsBySlug = useMissingAgentKeys(
    React.useMemo(
      () =>
        agents.map((a) => ({
          id: a.id,
          name: a.name,
          model: a.llmProvider,
          toolNames: a.toolNames,
        })),
      [agents],
    ),
  );
  const filteredLabel = filter === "all" ? t("Shared agents") : t(fleetFilterLabel[filter]);
  const hasQuery = query.trim().length > 0;

  // A runtime-probe timeout/abort just means the runtime was unreachable when we
  // landed here — typically a cold start while scaled to zero, which self-heals
  // on the next load. The Supabase list is authoritative, so it isn't a sync
  // problem worth alarming about. Surface the banner only for genuine errors or
  // actual Supabase↔runtime drift, never for a transient probe timeout.
  const runtimeProbeTimedOut =
    !!runtimeState.runtimeError && /abort|time[\s-]?out|timed\s*out/i.test(runtimeState.runtimeError);
  const showRuntimeProbeError = !!runtimeState.runtimeError && !runtimeProbeTimedOut;
  const hasRuntimeMismatch =
    runtimeState.mismatches.onlyInSupabase.length > 0 ||
    runtimeState.mismatches.onlyInRuntime.length > 0;
  // A booting runtime (waking, or redeployed by an image rollout) is reachable
  // at the router but has no instance behind it, so every read fails with a
  // 503 and the drift check reports the whole roster as "only in Supabase".
  // None of that is a sync problem — it is a normal window with a known end, so
  // say that instead of showing a status code and an internal tenant id. The
  // provider's own status is authoritative; the error shape is the fallback for
  // the gap before the next status poll sees the redeploy.
  const runtimeBooting =
    runtimeStarting ||
    isRuntimeBootingMessage(runtimeState.error) ||
    isRuntimeBootingMessage(runtimeState.runtimeError);
  // A scaled-to-zero runtime answers the probe with an asleep 503 — that's the
  // wake banner's job to surface, not a sync warning. Suppress the banner while
  // asleep (the Supabase agent list still renders); real errors/drift show once
  // it's awake.
  const showRuntimeSyncWarning =
    !runtimeState.runtimeAsleep &&
    !runtimeBooting &&
    (!!runtimeState.error || showRuntimeProbeError || hasRuntimeMismatch);
  // Only worth saying while something is actually missing because of it: once
  // the roster renders from Supabase and nothing has failed, the boot is
  // invisible to the user and the notice would be noise.
  const showRuntimeStartingNotice =
    runtimeBooting &&
    !runtimeState.runtimeAsleep &&
    (!!runtimeState.error || !!runtimeState.runtimeError || hasRuntimeMismatch);

  const renderRow = (a: Agent) => {
    const forks = forkCountBySlug.get(a.id) ?? 0;
    const originSlug = a.clonedFromAgentId ? slugByDbId.get(a.clonedFromAgentId) : undefined;
    const origin = originSlug ? agentBySlug.get(originSlug) : undefined;
    const adopters =
      a.runVisibility === "private"
        ? []
        : (recentUsersBySlug[a.id] ?? [])
            .filter((id) => id !== a.ownerUserId)
            .map((id) => members.get(id))
            .filter((m): m is FleetMember => Boolean(m));
    const isMine = Boolean(callerUserId) && a.ownerUserId === callerUserId;
    // Public agents are always cloneable; a private one only when its owner
    // opted in to blueprint sharing (the server 403s otherwise).
    const canClone =
      Boolean(callerUserId) &&
      !isMine &&
      (a.runVisibility !== "private" || a.cloneable === true);
    const canShare = isMine && a.runVisibility === "private";
    // Blueprint toggle: own private agents only — public ones are cloneable
    // by definition, so the flag would be dead weight there.
    const canToggleCloneable = isMine && a.runVisibility === "private";
    // The server decides — owner-or-admin, minus the seeded agents nobody may
    // delete (the 管理者 and every member's Agent Manager / Project Manager) —
    // and ships the verdict as `can_delete` on every /api/agents row, which
    // agent-detail reads too. Fail closed on an undecorated row.
    const canDelete = (a.canDelete ?? false) && (isMine || callerIsAdmin);
    const isDeleting = deletingSlug === a.id;
    const keyGap = keyGapsBySlug.get(a.id) ?? null;
    // This row has a share/clone/delete in flight — surface it on the kebab
    // trigger since the action buttons now live inside the (closed) menu.
    const rowBusy =
      sharingSlug === a.id || cloningSlug === a.id || cloneableSlug === a.id || isDeleting;
    return (
    <li
      key={a.id}
      role="button"
      tabIndex={isDeleting ? -1 : 0}
      aria-busy={isDeleting || undefined}
      onClick={() => {
        if (isDeleting) return;
        onOpen(a.id);
      }}
      onKeyDown={(event) => {
        if (isDeleting) return;
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(a.id);
        }
      }}
      aria-label={
        isDeleting
          ? t("Deleting…")
          : t("View agent details", { name: a.name })
      }
      className={[
        "grid cursor-pointer grid-cols-1 gap-2 px-4 py-3 transition-[background-color,opacity] hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 @xl:grid-cols-[minmax(0,1.6fr)_minmax(0,3fr)_110px] @xl:items-center",
        // The row is on its way out — inert and faded so it never reads as
        // still-present while its DELETE is in flight.
        isDeleting ? "pointer-events-none opacity-50" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex min-w-0 items-center gap-3 text-left">
        <div className="relative shrink-0">
          {/* No backing plate: that tile was drawn for the pixel sprite, which
              needed a frame to read against the row. A generated mark carries
              its own silhouette and glow, and a rounded square clips both. */}
          <div className="aspect-square size-10">
            <AgentAvatar slug={a.handle} name={a.name} px={40} />
          </div>
          <AgentStatusDot
            status={a.status}
            className="absolute -bottom-0.5 -right-0.5 size-2.5 ring-2 ring-card"
            title={t(
              a.status === "running"
                ? "Running"
                : a.status === "starting"
                  ? "Onboarding"
                  : "Suspended",
            )}
          />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{a.name}</span>
            {/* Only the bare lock lives on the name line (private agents the
                viewer CAN run — their own / granted). The view-only badge
                moved to the tag line below and carries its own lock glyph, so
                showing it here too would double the marker. */}
            {a.runVisibility === "private" && a.canRun !== false ? (
              <Lock
                className="size-3 shrink-0 text-muted-foreground"
                aria-label={t("Private agent")}
              />
            ) : null}
            {/* This agent can't answer until a key is set. On the name line
                because it is a property of the agent, not of the run. */}
            {keyGap ? (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[10px] font-medium text-amber-700 dark:text-amber-300"
                title={t("Needs {keys} — used by {via}", {
                  keys: keyGap.keys.join(", "),
                  via: [...new Set(keyGap.via)].join(", "),
                })}
              >
                <KeyRound className="size-2.5" aria-hidden />
                {t("Key needed")}
              </span>
            ) : null}
            {/* Blueprint marker: explains why a private agent offers clone to
                members, and shows the owner the flag is on. */}
            {a.runVisibility === "private" && a.cloneable === true ? (
              <span
                title={t("Members can clone this agent")}
                className="inline-flex shrink-0 items-center gap-0.5 rounded border px-1 py-px text-[9px] uppercase tracking-wide text-muted-foreground"
              >
                <GitFork className="size-2.5" />
                {t("Cloneable")}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[11px] text-muted-foreground">{displayAgentHandle(a.handle)}</span>
            {adopters.length > 0 ? (
              <span
                className="flex shrink-0 -space-x-1"
                title={t("Used by {names}", {
                  names: adopters.map(fleetMemberLabel).join(", "),
                })}
              >
                {adopters.slice(0, 3).map((m) =>
                  m.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- external provider avatar
                    <img
                      key={m.userId}
                      src={m.avatarUrl}
                      alt=""
                      className="size-4 rounded-full object-cover ring-1 ring-card"
                    />
                  ) : (
                    <span
                      key={m.userId}
                      className="flex size-4 items-center justify-center rounded-full bg-muted text-[7px] font-semibold text-muted-foreground ring-1 ring-card"
                    >
                      {fleetMemberLabel(m).slice(0, 2).toUpperCase()}
                    </span>
                  ),
                )}
                {adopters.length > 3 ? (
                  <span className="pl-1.5 text-[9px] font-medium text-muted-foreground">
                    +{adopters.length - 3}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          {/* Tag line — badges live on their own third line (under the slug)
              instead of crowding the name, which used to truncate first on
              badge-heavy rows (view-only forks). */}
          {a.canRun === false || forks > 0 || origin ? (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {a.canRun === false ? (
                <Badge
                  variant="outline"
                  className="shrink-0 gap-1 px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                >
                  <Lock className="size-2.5" />
                  {/* Not "View only" any more: the agent's page is gated too,
                      so the badge would promise a view the card can't deliver. */}
                  {t("Private")}
                </Badge>
              ) : null}
              {forks > 0 ? (
                <span
                  className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium text-muted-foreground"
                  title={t("Forked {count} times", { count: forks })}
                >
                  <GitFork className="size-3" />
                  {forks}
                </span>
              ) : null}
              {origin ? (
                <Badge
                  variant="outline"
                  className="min-w-0 gap-0.5 px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                  title={t("Forked from {name}", { name: origin.name })}
                >
                  <GitFork className="size-2.5 shrink-0" />
                  <span className="max-w-40 truncate">{origin.name}</span>
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <div className="min-w-0 text-xs leading-5 text-muted-foreground">
        <span className="line-clamp-2">
          {a.description || t("No description yet.")}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1 @xl:justify-end">
        {/* Chat stays as the visible quick action — it's the row's most common
            use. Everything else (share / clone / delete) folds into the kebab
            menu so rows don't carry a variable-width icon cluster. */}
        <Button
          size="sm"
          variant="ghost"
          className="size-7 p-0"
          disabled={a.canRun === false}
          onClick={(event) => {
            event.stopPropagation();
            onChat(a.id);
          }}
          aria-label={t("Chat with agent", { name: a.name })}
          title={a.canRun === false ? t("You don't have access to run this agent") : t("Chat")}
        >
          <MessageSquare className="size-3.5" />
        </Button>
        {canShare || canToggleCloneable || canClone || canDelete ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="sm"
                  variant="ghost"
                  className="size-7 p-0"
                  onClick={(event) => {
                    // The whole row is a click-to-open target — opening the
                    // menu must not also open the agent detail.
                    event.stopPropagation();
                  }}
                  aria-label={t("More actions")}
                  title={t("More actions")}
                >
                  {rowBusy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <EllipsisVertical className="size-3.5" />
                  )}
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-56">
              {canShare ? (
                <DropdownMenuItem
                  className="gap-2"
                  disabled={sharingSlug !== null}
                  onClick={(event) => {
                    event.stopPropagation();
                    void shareAgent(a);
                  }}
                >
                  <Users className="size-3.5 text-muted-foreground" />
                  {t("Share with the agent computer")}
                </DropdownMenuItem>
              ) : null}
              {canToggleCloneable ? (
                <DropdownMenuItem
                  className="gap-2"
                  disabled={cloneableSlug !== null}
                  onClick={(event) => {
                    event.stopPropagation();
                    void introduceAgent(a);
                  }}
                >
                  <Link2 className="size-3.5 text-muted-foreground" />
                  {t("Copy link to introduce this agent")}
                </DropdownMenuItem>
              ) : null}
              {canToggleCloneable && a.cloneable === true ? (
                <DropdownMenuItem
                  className="gap-2"
                  disabled={cloneableSlug !== null}
                  onClick={(event) => {
                    event.stopPropagation();
                    void setAgentCloneable(a, false);
                  }}
                >
                  <GitFork className="size-3.5 text-muted-foreground" />
                  {t("Stop members cloning")}
                </DropdownMenuItem>
              ) : null}
              {canClone ? (
                <DropdownMenuItem
                  className="gap-2"
                  disabled={cloningSlug !== null}
                  onClick={(event) => {
                    event.stopPropagation();
                    void cloneAgent(a);
                  }}
                >
                  <CopyPlus className="size-3.5 text-muted-foreground" />
                  {t("Clone {name}", { name: a.name })}
                </DropdownMenuItem>
              ) : null}
              {canDelete ? (
                <DropdownMenuItem
                  className="gap-2 text-destructive data-[highlighted]:text-destructive"
                  onClick={(event) => {
                    event.stopPropagation();
                    setDeleteTarget(a);
                  }}
                >
                  <Trash2 className="size-3.5" />
                  {t("Delete agent")}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </li>
    );
  };

  return (
    <div className="@container/agent min-h-0 flex-1 overflow-y-auto flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight">
            {filteredLabel}
          </h1>
          {initialLoading ? (
            <Skeleton className="mt-1 h-3 w-32" />
          ) : (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              <span>
                {hasQuery
                  ? `${filtered.length} / ${agents.length} ${t("agents")}`
                  : `${agents.length} ${t("agents")}`}
              </span>
              {agents.length > 0 ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="inline-flex items-center gap-1">
                    <AgentStatusDot status="running" />
                    {runningCount} {t("running")}
                  </span>
                </>
              ) : null}
              {/* A refetch is running over the list already on screen (after a
                  create/clone/share/delete, or on window focus). No skeleton —
                  the rows stay readable — but the counts above are provisional,
                  so say so instead of letting a stale number look settled. */}
              {refreshing ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="inline-flex items-center gap-1" role="status">
                    <Loader2 className="size-3 animate-spin" />
                    {t("Updating…")}
                  </span>
                </>
              ) : null}
            </p>
          )}
        </div>
        <div className="ml-auto flex w-full items-center gap-2 @sm/agent:w-auto">
          <div className="relative w-full @sm/agent:w-auto">
            <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Search agents...")}
              className="h-9 w-full pl-9 @sm/agent:w-56"
            />
          </div>
        </div>
      </div>

      {createOpen ? (
        <div className="rounded-lg border bg-card p-3">
          <div className="grid gap-3 @md:grid-cols-[1fr_1fr_auto] @md:items-end">
            <label className="space-y-1.5 text-sm">
              <span className="text-xs font-medium text-muted-foreground">{t("Name")}</span>
              <Input value={createName} onChange={(event) => setCreateName(event.target.value)} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-xs font-medium text-muted-foreground">{t("Model")}</span>
              <Input value={createModel} onChange={(event) => setCreateModel(event.target.value)} />
            </label>
            <Button onClick={createAgent} disabled={creating || !createName.trim()}>
              {creating ? t("Creating...") : t("Create")}
            </Button>
          </div>
          {createError ? (
            <div className="mt-2 text-xs text-rose-600 dark:text-rose-400">{createError}</div>
          ) : null}
        </div>
      ) : null}

      {showRuntimeStartingNotice && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          <span>
            {t(
              "This agent computer is starting. Your agents are listed below; live status and chat will be available in a moment.",
            )}
          </span>
        </div>
      )}

      {showRuntimeSyncWarning && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="font-medium">{t("Agent computer sync warning")}</div>
          {runtimeState.error && (
            <div>
              {t("Agent list")}: {sanitizeRuntimeError(runtimeState.error)}
            </div>
          )}
          {showRuntimeProbeError && (
            <div>
              {t("Agent computer probe")}: {sanitizeRuntimeError(runtimeState.runtimeError)}
            </div>
          )}
          {runtimeState.mismatches.onlyInSupabase.length > 0 && (
            <div>{t("Only in Supabase")}: {runtimeState.mismatches.onlyInSupabase.join(", ")}</div>
          )}
          {runtimeState.mismatches.onlyInRuntime.length > 0 && (
            <div>{t("Only in agent computer")}: {runtimeState.mismatches.onlyInRuntime.join(", ")}</div>
          )}
        </div>
      )}


      {/* shrink-0: this card's `overflow-hidden` makes its flex min-height
          resolve to 0, so without it the flex column shrinks the list to fit
          the viewport and clips the rows instead of letting the scroll
          container (parent) scroll — breaks once rows stack tall on a narrow
          viewport. */}
      <div className="shrink-0 overflow-hidden rounded-lg border bg-card">
        {initialLoading ? (
          <ul className="divide-y">
            {Array.from({ length: 6 }, (_, index) => (
              <AgentRowSkeleton key={index} />
            ))}
          </ul>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
            <div className="size-10 opacity-70">
              <AgentAvatar slug="newbie" name="agent" px={40} />
            </div>
            <p className="text-sm text-muted-foreground">
              {hasQuery
                ? t("No agents match your search.")
                : t("No agents yet. Create your first agent to get started.")}
            </p>
          </div>
        ) : filter === "all" ? (
          // Full list — grouped by owner (the primary axis people scan by).
          <div className="divide-y">
            {ownerGroups.map((group) => (
              <div key={group.key}>
                {/* Owner section header — the primary grouping axis. */}
                <div className="flex items-center gap-2 bg-muted/30 px-4 py-2">
                  {group.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- external provider avatar; next/image not configured for arbitrary hosts
                    <img
                      src={group.avatarUrl}
                      alt=""
                      className="size-5 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <User className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 truncate text-sm font-medium">
                    {group.label}
                  </span>
                  {group.isYou ? (
                    <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                      {t("You")}
                    </Badge>
                  ) : null}
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {group.agents.length} {t("agents")}
                  </span>
                </div>
                <ul className="divide-y border-t">
                  {group.agents.map((a) => renderRow(a))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          // Filtered views (My agents, Drafts, etc.) are already scoped, so a
          // flat list reads cleaner than one-owner-per-group sections.
          <ul className="divide-y">{filtered.map((a) => renderRow(a))}</ul>
        )}
      </div>

      <DeleteAgentDialog
        agent={deleteTarget}
        deleting={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deleteAgent()}
      />

    </div>
  );
}
