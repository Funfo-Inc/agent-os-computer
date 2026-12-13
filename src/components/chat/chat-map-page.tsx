"use client";

import { ArrowUp, Loader2, Lock, MessageSquare, Network, X } from "lucide-react";
import * as React from "react";

import { displayAgentHandle } from "@/lib/agents/handle-display";
import { orgChartAgentsForViewer } from "@/components/agents/canvas/lane-agents";
import { OrgChartCanvas } from "@/components/agents/canvas/org-chart-canvas";
import { useAgentActiveRuns } from "@/components/agents/canvas/use-agent-active-runs";
import { useAgentGrants } from "@/components/agents/canvas/use-agent-grants";
import { useAgentLinks } from "@/components/agents/canvas/use-agent-links";
import { useAgentRecentUsers } from "@/components/agents/canvas/use-agent-recent-users";
import { useMemberPresence } from "@/components/agents/canvas/use-member-presence";
import {
  useWorkspaceMembers,
  type WorkspaceMember,
} from "@/components/agents/canvas/use-workspace-members";
import { useChatConversations } from "@/components/chat/context";
import { newThreadId } from "@/components/chat/chat-start-helpers";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { AgentIcon } from "@/components/icons/emblems";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { PixelSprite } from "@/components/pixel-art/sprite";
import {
  cellCenterPct,
  composeOpenOffice,
  CORE_COLS,
  CORE_ROWS,
  type DeskZone,
  DESK_SPRITE,
  partitionDeskZones,
  PLANT_SPRITE,
} from "@/components/pixel-art/office";
import { buildAgentDetailUrl, buildModuleUrl, HQ_MEMBER_PARAM, updateShellUrl } from "@/components/shell/navigation";
import type { ChatConversation, ChatMessage } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

const VIEW_STORAGE_KEY = "agent-os:chat-start-view";

// How long a marker takes to glide between cells. A normal stroll is leisurely;
// a billiard knock is a quick impulse so the bumped agent visibly pops aside.
const STROLL_S = 3.9;
const KNOCK_S = 0.5;

/** Stable key for a tile cell, used for occupancy/membership lookups. */
function cellKey(tx: number, ty: number): string {
  return `${tx},${ty}`;
}

// FNV-1a, same family as the avatar/palette seeds — deterministic so an agent
// always loiters in the same spot across reloads.
function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h);
}

/** A member's display name for the desk nameplate (name → email → short id). */
function memberLabel(m: WorkspaceMember): string {
  return m.name?.trim() || m.email?.trim() || m.userId.slice(0, 8);
}

/** Full-surface loading overlay: the agents goggle icon, spinning. */
function TeamLoadingOverlay() {
  const t = useT();
  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-background/40 backdrop-blur-[2px]">
      <span role="status" aria-label={t("Gathering your team…")}>
        <AgentIcon className="size-14 animate-spin text-foreground" />
      </span>
    </div>
  );
}

/** The member roster didn't load: a retry instead of an all-"Unassigned" chart. */
function TeamLoadError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="absolute inset-0 z-20 grid place-items-center p-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="text-sm text-muted-foreground">{t("Couldn't load your team.")}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("Try again")}
        </Button>
      </div>
    </div>
  );
}

/** 1–2 letter initials for an avatar fallback. */
function memberInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

type Placement = { tx: number; ty: number };

/**
 * Seat each member's agents inside that member's desk zone. Within a zone we
 * hash the slug to a free tile and linear-probe to the next one so nobody
 * stacks; if a zone fills up the overflow spills onto the remaining zone tiles.
 * Returns tile coordinates; the marker converts them to screen percentages so it
 * tracks the office at any size.
 */
function placeAgents(
  zones: DeskZone[],
  slugsByZone: Map<string, string[]>,
): Map<string, Placement> {
  const placement = new Map<string, Placement>();
  for (const zone of zones) {
    const slugs = slugsByZone.get(zone.id) ?? [];
    const cells = zone.cells;
    if (cells.length === 0) continue;
    const taken = new Set<number>();
    slugs.forEach((slug, n) => {
      // Past capacity, wrap so everyone still gets a (shared) tile rather than
      // vanishing — desks are small and the roam loop spreads them out anyway.
      let idx = (hashSeed(slug) + (taken.size >= cells.length ? n : 0)) % cells.length;
      for (let probe = 0; probe < cells.length && taken.has(idx); probe += 1) {
        idx = (idx + 1) % cells.length;
      }
      taken.add(idx);
      placement.set(slug, cells[idx]);
    });
  }
  return placement;
}

type StartView = "map" | "org";

export function ChatMapPage() {
  // The org chart is the default top page. The office is an "easter egg" view,
  // reached from a button in the org canvas's control dock — but a stored
  // preference for it is still honoured.
  const [view, setView] = React.useState<StartView>(() => {
    if (typeof window === "undefined") return "org";
    // A link to someone's team (below) wants the org chart, not the office.
    if (new URL(window.location.href).searchParams.has(HQ_MEMBER_PARAM)) return "org";
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return stored === "map" ? "map" : "org";
  });

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  }, [view]);

  // `?member=<user id>` (the ⌘K palette's people rows): open the org chart on
  // that person's team, even from the office view. Taken once and dropped
  // from the address bar, so a reload lands on the overview as usual. A new
  // object each time, so asking for the same person again still opens them.
  const [openMember, setOpenMember] = React.useState<{ userId: string } | null>(null);
  React.useEffect(() => {
    const consumeMember = () => {
      const url = new URL(window.location.href);
      const userId = url.searchParams.get(HQ_MEMBER_PARAM);
      if (!userId) return;
      url.searchParams.delete(HQ_MEMBER_PARAM);
      updateShellUrl(`${url.pathname}${url.search}${url.hash}`, "replace");
      setOpenMember({ userId });
      setView("org");
    };
    consumeMember();
    // Also when the palette asks while HQ is already open. The shell reads
    // the address back after each navigation (`navigateShell`), so dropping
    // the parameter here leaves it with the right route.
    window.addEventListener("popstate", consumeMember);
    return () => window.removeEventListener("popstate", consumeMember);
  }, []);

  if (view === "org") {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col md:p-4">
        <OrgChartView
          openMember={openMember}
          onOpenOffice={() => {
            // Coming back from the office starts on the overview again.
            setOpenMember(null);
            setView("map");
          }}
        />
      </div>
    );
  }

  return <AgentMap onOrg={() => setView("org")} />;
}

/**
 * Org-chart top page: 管理者 → members → their agents, grouped by `ownerUserId`.
 * Clicking an agent opens its detail/capability canvas; clicking the caller's own
 * lane jumps to the Specialists hub to add an agent.
 */
function OrgChartView({
  openMember,
  onOpenOffice,
}: {
  openMember?: { userId: string } | null;
  onOpenOffice?: () => void;
}) {
  const { fleetAgents, loading: agentsLoading } = useRuntimeAgents();
  const {
    members,
    callerUserId,
    loading: membersLoading,
    error: membersError,
    refetch: refetchMembers,
  } = useWorkspaceMembers();
  // The two sharing signals: who an agent is shared WITH (grants) and who has
  // actually run it (adoption). Both decide how many cards a lane has, so both
  // are part of `isLoading` — arriving late would re-flow the whole tree under
  // a chart that already framed itself, not just pop an avatar in.
  const { bySlug: recentUsersBySlug, loading: recentUsersLoading } = useAgentRecentUsers();
  const { bySlug: grantedUsersBySlug, loading: grantsLoading } = useAgentGrants();
  // Who's working right now. Polled, and deliberately NOT part of `isLoading`
  // below: it updates card dots and the fixed running count without re-flowing
  // the chart.
  const { bySlug: activeRunsBySlug, state: activeRunsState } = useAgentActiveRuns();
  const linksBySlug = useAgentLinks();
  // Which people are online. Same rule as the busy dot: it only decorates an
  // already-placed person card, so it never holds the chart's first paint —
  // until it lands, eligible members simply read "Status unavailable".
  const memberUserIds = React.useMemo(() => members.map((m) => m.userId), [members]);
  const memberPresence = useMemberPresence(memberUserIds);
  const workspaceSlug = useWorkspaceSlug();

  // Hold the chart until BOTH agents and members are in: rendering with agents
  // but no members yet groups everyone under the "Unassigned" root — a wrong,
  // jarring flash. `loading` is react-query's first-load flag, so cached revisits
  // skip the spinner (no flicker on refetch).
  const isLoading = agentsLoading || membersLoading || recentUsersLoading || grantsLoading;
  // Without the roster no agent finds its owner's lane, so every card would
  // pile into "Unassigned" — say the team didn't load instead. An agent
  // computer always has at least the caller, so an empty roster is a failure.
  const rosterFailed = members.length === 0 && membersError !== null;

  // The org chart is the "who's on the team" map: every live agent is on it,
  // except the 管理者 for a viewer who can't run it.
  const chartAgents = React.useMemo(() => orgChartAgentsForViewer(fleetAgents), [fleetAgents]);

  const onOpenAgent = React.useCallback(
    (slug: string) => {
      const params = new URLSearchParams({ agent: slug });
      updateShellUrl(
        `${buildModuleUrl(workspaceSlug ?? "", "chat", "Direct messages")}?${params.toString()}`,
      );
    },
    [workspaceSlug],
  );
  const onOpenAgentPage = React.useCallback(
    (slug: string) => {
      updateShellUrl(buildAgentDetailUrl(workspaceSlug ?? "", slug));
    },
    [workspaceSlug],
  );

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden md:rounded-2xl md:border">
      {isLoading ? (
        <TeamLoadingOverlay />
      ) : rosterFailed ? (
        <TeamLoadError onRetry={refetchMembers} />
      ) : (
        <OrgChartCanvas
          agents={chartAgents}
          members={members}
          callerUserId={callerUserId}
          recentUsersBySlug={recentUsersBySlug}
          grantedUsersBySlug={grantedUsersBySlug}
          activeRunsBySlug={activeRunsBySlug}
          activeRunsState={activeRunsState}
          linksBySlug={linksBySlug}
          memberPresence={memberPresence}
          openMember={openMember}
          onOpenAgent={onOpenAgent}
          onOpenAgentPage={onOpenAgentPage}
          onOpenOffice={onOpenOffice}
        />
      )}
    </div>
  );
}

function AgentMap({ onOrg }: { onOrg: () => void }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const { conversations, runtimeAgentsLoading, setConversations, streamingConversationIds } =
    useChatConversations();
  // Owner-of-agent (authoritative, from the fleet) + the member roster: the
  // office groups agents into their owner's desk zone, just like the org chart.
  const { fleetAgents } = useRuntimeAgents();
  const { members, loading: membersLoading } = useWorkspaceMembers();

  // Grow the grid to the container's aspect ratio so the office fills the
  // viewport without distorting its square tiles: pick a target on-screen tile
  // size, derive rows from the height and cols from the width. The desk zones
  // then partition this open floor. Falls back to the bare core size before the
  // first measurement (SSR/initial mount).
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const [grid, setGrid] = React.useState({ cols: CORE_COLS, rows: CORE_ROWS });
  React.useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const TARGET_TILE_PX = 38;
    const measure = () => {
      const { width, height } = node.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const rows = Math.max(CORE_ROWS, Math.round(height / TARGET_TILE_PX));
      const cols = Math.max(CORE_COLS, Math.round((rows * width) / height));
      setGrid((prev) => (prev.cols === cols && prev.rows === rows ? prev : { cols, rows }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);

  const world = React.useMemo(() => composeOpenOffice(grid.cols, grid.rows), [grid.cols, grid.rows]);

  const agents = React.useMemo(
    () =>
      conversations.filter(
        (conversation) =>
          conversation.runtimeAgentSlug &&
          conversation.id === `cv_agent_${conversation.runtimeAgentSlug}`,
      ),
    [conversations],
  );

  // The most recent real thread per agent — the "last chat point", used for the
  // speech-bubble preview and the popover's "continue last chat". The
  // conversations array arrives recent-first (pinned, then last_message_at), so
  // the first match wins.
  const lastThreadBySlug = React.useMemo(() => {
    const last = new Map<string, ChatConversation>();
    for (const conversation of conversations) {
      if (conversation.id.startsWith("cv_agent_")) continue;
      // Someone else's chat, readable under "Share chat history", is not one
      // to continue.
      if (conversation.historyReader) continue;
      const slug = conversation.threadAgentSlug ?? conversation.runtimeAgentSlug;
      if (!slug || last.has(slug)) continue;
      last.set(slug, conversation);
    }
    return last;
  }, [conversations]);

  // Authoritative agent → owner map (from the fleet), keyed by slug.
  const ownerBySlug = React.useMemo(() => {
    const map = new Map<string, string | null>();
    for (const a of fleetAgents) map.set(a.id, a.ownerUserId ?? null);
    return map;
  }, [fleetAgents]);

  // One desk zone per member (in roster order), plus an "Unassigned" zone for
  // any owner-less agents (pre-backfill). Each zone carries its member meta + the
  // slugs that roam in it. Mirrors the org chart's owner grouping.
  const UNASSIGNED = "__unassigned__";
  const zoneDefs = React.useMemo(() => {
    const known = new Set(members.map((m) => m.userId));
    const slugsByOwner = new Map<string, string[]>();
    const unassigned: string[] = [];
    for (const agent of agents) {
      const slug = agent.runtimeAgentSlug;
      if (!slug) continue;
      const owner = ownerBySlug.get(slug) ?? null;
      if (owner && known.has(owner)) {
        const list = slugsByOwner.get(owner) ?? [];
        list.push(slug);
        slugsByOwner.set(owner, list);
      } else {
        unassigned.push(slug);
      }
    }
    const defs = members.map((m) => ({
      id: m.userId,
      member: m as WorkspaceMember | null,
      slugs: slugsByOwner.get(m.userId) ?? [],
    }));
    if (unassigned.length > 0) defs.push({ id: UNASSIGNED, member: null, slugs: unassigned });
    return defs;
  }, [agents, members, ownerBySlug]);

  const zoneIdsKey = zoneDefs.map((z) => z.id).join("|");
  const zones = React.useMemo(
    () => partitionDeskZones(world.cols, world.rows, zoneDefs.map((z) => z.id)),
    // zoneIdsKey captures the id-set; world dims captured directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [world.cols, world.rows, zoneIdsKey],
  );
  const defById = React.useMemo(() => {
    const map = new Map<string, (typeof zoneDefs)[number]>();
    for (const def of zoneDefs) map.set(def.id, def);
    return map;
  }, [zoneDefs]);

  const placement = React.useMemo(() => {
    const slugsByZone = new Map<string, string[]>();
    for (const def of zoneDefs) slugsByZone.set(def.id, def.slugs);
    return placeAgents(zones, slugsByZone);
  }, [zones, zoneDefs]);

  // The free tiles each agent may stroll between (its own desk zone), plus a
  // membership set so a billiard knock can check a pushed cell stays in-zone.
  const roamBySlug = React.useMemo(() => {
    const map = new Map<
      string,
      { cells: Array<{ tx: number; ty: number }>; set: Set<string> }
    >();
    for (const zone of zones) {
      const def = defById.get(zone.id);
      if (!def) continue;
      const membership = { cells: zone.cells, set: new Set(zone.cells.map((c) => cellKey(c.tx, c.ty))) };
      for (const slug of def.slugs) map.set(slug, membership);
    }
    return map;
  }, [zones, defById]);

  // Live marker positions (tile coords). Seeded from `placement`, then moved by
  // the roam loop; `flip` faces the avatar the way it last walked, and `dur`/`ease`
  // separate a slow stroll from a quick billiard knock.
  type Pos = { tx: number; ty: number; flip: boolean; dur: number; ease: string };
  const [positions, setPositions] = React.useState<Record<string, Pos>>({});

  // Seed a position for every current agent (preserving the spot of any that are
  // already roaming, so unrelated re-renders don't teleport them home).
  React.useEffect(() => {
    setPositions((prev) => {
      const next: Record<string, Pos> = {};
      for (const [slug, pos] of placement) {
        next[slug] =
          prev[slug] ?? { tx: pos.tx, ty: pos.ty, flip: false, dur: STROLL_S, ease: "ease-in-out" };
      }
      return next;
    });
  }, [placement]);

  // Stroll + billiard. On each tick a few agents pick a new free cell in their
  // room. An empty target → glide there; an occupied one → shove the occupant
  // one cell further along the approach direction (a quick knock) and take its
  // place. Occupancy is tracked live so two agents never share a cell.
  React.useEffect(() => {
    const slugs = [...roamBySlug.keys()];
    if (slugs.length === 0 || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      setPositions((prev) => {
        let changed = false;
        const next = { ...prev };
        const occupied = new Map<string, string>();
        for (const slug of slugs) {
          const p = next[slug];
          if (p) occupied.set(cellKey(p.tx, p.ty), slug);
        }
        const move = (slug: string, tx: number, ty: number, dur: number, ease: string) => {
          const cur = next[slug];
          if (cur) occupied.delete(cellKey(cur.tx, cur.ty));
          const flip = cur && tx !== cur.tx ? tx < cur.tx : (cur?.flip ?? false);
          next[slug] = { tx, ty, flip, dur, ease };
          occupied.set(cellKey(tx, ty), slug);
          changed = true;
        };
        for (const slug of slugs) {
          const room = roamBySlug.get(slug);
          const cur = next[slug];
          if (!room || room.cells.length < 2 || !cur) continue;
          if (Math.random() > 0.3) continue;
          const target = room.cells[Math.floor(Math.random() * room.cells.length)];
          if (target.tx === cur.tx && target.ty === cur.ty) continue;
          const occupant = occupied.get(cellKey(target.tx, target.ty));
          if (occupant && occupant !== slug) {
            // Billiard: knock the occupant one cell further along our heading.
            const dx = Math.sign(target.tx - cur.tx);
            const dy = Math.sign(target.ty - cur.ty);
            const kx = target.tx + dx;
            const ky = target.ty + dy;
            const occRoom = roamBySlug.get(occupant);
            const canKnock = occRoom?.set.has(cellKey(kx, ky)) && !occupied.has(cellKey(kx, ky));
            if (!canKnock) continue; // can't clear the spot — hold position
            move(occupant, kx, ky, KNOCK_S, "ease-out");
            move(slug, target.tx, target.ty, STROLL_S, "ease-in-out");
          } else {
            move(slug, target.tx, target.ty, STROLL_S, "ease-in-out");
          }
        }
        return changed ? next : prev;
      });
    }, 3200);
    return () => window.clearInterval(id);
  }, [roamBySlug]);

  // Which agents are mid-run: any thread for the agent that is streaming
  // locally or carries a live server run status. Mirrors the sidebar dot.
  const busyBySlug = React.useMemo(() => {
    const busy = new Set<string>();
    for (const conversation of conversations) {
      const slug = conversation.threadAgentSlug ?? conversation.runtimeAgentSlug;
      if (!slug) continue;
      const running =
        conversation.serverRunStatus === "running" ||
        conversation.serverRunStatus === "queued" ||
        conversation.serverRunStatus === "waiting_approval" ||
        streamingConversationIds.has(conversation.id);
      if (running) busy.add(slug);
    }
    return busy;
  }, [conversations, streamingConversationIds]);

  const [activeSlug, setActiveSlug] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const [starting, setStarting] = React.useState(false);

  React.useEffect(() => {
    setDraft("");
  }, [activeSlug]);

  const openThread = React.useCallback(
    (slug: string, threadId: string) => {
      const params = new URLSearchParams();
      params.set("agent", slug);
      params.set("thread", threadId);
      updateShellUrl(
        `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params.toString()}`,
      );
    },
    [workspaceSlug],
  );

  // Mirrors ChatNewPage.startNewThread but text-only: mint an id, push an
  // optimistic thread, POST /api/chat to start the durable run, then navigate.
  const startThread = React.useCallback(
    async (agent: ChatConversation, text: string) => {
      const slug = agent.runtimeAgentSlug;
      if (!slug || starting) return;
      // Viewer can't run this agent (e.g. private, owned by someone else):
      // the POST below would 403 — don't push a doomed optimistic thread.
      // The popover hides its composer too; this covers the keyboard path.
      if (agent.agentCanRun === false) return;
      const id = newThreadId();
      const trimmed = text.trim();
      const hasContent = trimmed.length > 0;
      const threadNumber =
        conversations.filter(
          (conversation) =>
            (conversation.threadAgentSlug ?? conversation.runtimeAgentSlug) === slug &&
            conversation.id !== `cv_agent_${slug}`,
        ).length + 1;
      const now = new Date();
      const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const optimisticUserMessage: ChatMessage | null = hasContent
        ? {
            id: `start_${id}`,
            author: "You",
            role: "human",
            time,
            createdAt: now.toISOString(),
            body: trimmed,
          }
        : null;
      const thread: ChatConversation = {
        ...agent,
        id,
        title: trimmed
          ? trimmed.slice(0, 80)
          : threadNumber === 1
            ? "New chat"
            : `New chat ${threadNumber}`,
        preview: trimmed ? trimmed.slice(0, 80) : "No messages yet.",
        updatedAt: "now",
        unread: false,
        mention: false,
        needsApproval: false,
        saved: false,
        persisted: hasContent,
        messages: optimisticUserMessage ? [optimisticUserMessage] : [],
        runtimeAgentSlug: slug,
        threadAgentSlug: slug,
      };
      setConversations((prev) => [thread, ...prev]);
      setActiveSlug(null);

      if (hasContent) {
        setStarting(true);
        try {
          const response = await apiFetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ agentId: slug, sessionId: id, content: trimmed, attachments: [] }),
          });
          void response.body?.cancel().catch(() => undefined);
          if (!response.ok) {
            console.warn("[chat-map] /api/chat returned non-OK", response.status);
          }
        } catch (err) {
          console.warn("[chat-map] /api/chat failed", err);
        } finally {
          setStarting(false);
        }
      }
      openThread(slug, id);
    },
    [apiFetch, conversations, openThread, setConversations, starting],
  );

  const activeAgent = activeSlug
    ? agents.find((agent) => agent.runtimeAgentSlug === activeSlug) ?? null
    : null;
  const activeLastThread = activeSlug ? lastThreadBySlug.get(activeSlug) ?? null : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[radial-gradient(circle_at_top,_hsl(var(--sidebar-primary)/0.1),_transparent_32rem)] p-4">
      <div className="flex min-h-0 w-full flex-1 flex-col">
        <div
          ref={stageRef}
          className="relative min-h-0 w-full flex-1 overflow-hidden rounded-3xl border shadow-lg ring-1 ring-black/5"
        >
          {/* Floating view toggle — a compact icon control so the office fills
              the full height without a label crowding the corner. */}
          <Button
            variant="outline"
            size="icon"
            onClick={onOrg}
            aria-label={t("Org chart")}
            title={t("Org chart")}
            className="absolute right-4 top-4 z-30 size-9 rounded-full bg-card/90 shadow-sm backdrop-blur"
          >
            <Network className="size-4" />
          </Button>
          {/* Office floor plan — one crisp SVG behind every marker. The grid is
              sized to this stage's aspect, so stretch it to fill exactly. */}
          <PixelSprite
            grid={world.grid}
            palette={world.palette}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
          />

          {/* Per-member desk zones: a soft tinted rug + a nameplate, behind the
              roaming agents. One zone per workspace member (plus an Unassigned
              zone for owner-less agents). */}
          {zones.map((zone) => {
            const def = defById.get(zone.id);
            if (!def) return null;
            const member = def.member;
            const hue = hashSeed(zone.id) % 360;
            const leftPct = (zone.rect.tx / world.cols) * 100;
            const topPct = (zone.rect.ty / world.rows) * 100;
            const wPct = (zone.rect.w / world.cols) * 100;
            const hPct = (zone.rect.h / world.rows) * 100;
            const name = member ? memberLabel(member) : t("Unassigned");
            return (
              <React.Fragment key={`zone-${zone.id}`}>
                {/* Rug */}
                <div
                  className="pointer-events-none absolute z-[2] rounded-2xl"
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    width: `${wPct}%`,
                    height: `${hPct}%`,
                    padding: "0.4%",
                    background: member
                      ? `hsl(${hue} 65% 90% / 0.5)`
                      : "hsl(220 10% 88% / 0.45)",
                    border: `1.5px solid ${member ? `hsl(${hue} 45% 72% / 0.6)` : "hsl(220 10% 70% / 0.5)"}`,
                    boxShadow: "inset 0 1px 0 hsl(0 0% 100% / 0.5)",
                  }}
                />
                {/* Pixel-art workstation, centred in the zone, behind the agents. */}
                <div
                  className="pointer-events-none absolute z-[3] aspect-square -translate-x-1/2 -translate-y-1/2 [image-rendering:pixelated]"
                  style={{
                    left: `${leftPct + wPct / 2}%`,
                    top: `${topPct + hPct * 0.46}%`,
                    width: `${(2.9 / world.cols) * 100}%`,
                  }}
                >
                  <PixelSprite
                    grid={DESK_SPRITE.grid}
                    palette={DESK_SPRITE.palette}
                    className="size-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]"
                  />
                </div>
                {/* A potted plant in the zone's bottom-right corner. */}
                <div
                  className="pointer-events-none absolute z-[3] aspect-square -translate-x-1/2 -translate-y-1/2 [image-rendering:pixelated]"
                  style={{
                    left: `${leftPct + wPct - (1.6 / world.cols) * 100}%`,
                    top: `${topPct + hPct - (1.8 / world.rows) * 100}%`,
                    width: `${(1.5 / world.cols) * 100}%`,
                  }}
                >
                  <PixelSprite
                    grid={PLANT_SPRITE.grid}
                    palette={PLANT_SPRITE.palette}
                    className="size-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]"
                  />
                </div>
                {/* Nameplate, pinned to the top of the zone. */}
                <div
                  className="pointer-events-none absolute z-[4] flex max-w-[92%] -translate-x-1/2 items-center gap-1.5 rounded-full border bg-white/95 px-1.5 py-0.5 shadow-sm"
                  style={{
                    left: `${leftPct + wPct / 2}%`,
                    top: `${topPct}%`,
                    marginTop: "0.4%",
                  }}
                >
                  <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[8px] font-semibold text-muted-foreground ring-1 ring-black/5">
                    {member?.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={member.avatarUrl} alt="" className="size-full object-cover" />
                    ) : (
                      memberInitials(name)
                    )}
                  </span>
                  <span className="truncate text-[10px] font-semibold leading-none text-zinc-700">
                    {name}
                  </span>
                  <span className="shrink-0 rounded-full bg-black/5 px-1 text-[9px] font-medium tabular-nums leading-none text-zinc-500">
                    {def.slugs.length}
                  </span>
                </div>
              </React.Fragment>
            );
          })}

          {runtimeAgentsLoading || membersLoading ? (
            <TeamLoadingOverlay />
          ) : agents.length === 0 ? (
            <div className="absolute inset-0 grid place-items-center">
              <div className="rounded-2xl border bg-card/95 px-4 py-2.5 text-sm font-medium text-muted-foreground shadow-lg ring-1 ring-black/5">
                {t("No agent computer agents yet")}
              </div>
            </div>
          ) : null}

          {/* Click-away backdrop for the open agent popover. */}
          {activeSlug ? (
            <button
              type="button"
              aria-label={t("Close")}
              className="absolute inset-0 z-20 cursor-default"
              onClick={() => setActiveSlug(null)}
            />
          ) : null}

          {agents.map((agent) => {
            const slug = agent.runtimeAgentSlug;
            if (!slug) return null;
            const home = placement.get(slug);
            if (!home) return null;
            const pos = positions[slug] ?? {
              tx: home.tx,
              ty: home.ty,
              flip: false,
              dur: STROLL_S,
              ease: "ease-in-out",
            };
            const { leftPct, topPct } = cellCenterPct(world, pos.tx, pos.ty);
            const busy = busyBySlug.has(slug);
            const lastThread = lastThreadBySlug.get(slug);
            // Desync the idle bob so the team doesn't bounce in lockstep.
            const bobDelay = (hashSeed(`${slug}#bob`) % 1600) / 1000;
            const bubble = busy
              ? null
              : lastThread?.preview && lastThread.preview !== "No messages yet."
                ? lastThread.preview
                : null;
            return (
              <div
                key={agent.id}
                className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  transition: `left ${pos.dur}s ${pos.ease}, top ${pos.dur}s ${pos.ease}`,
                }}
              >
                <div
                  className="flex flex-col items-center"
                  style={{
                    animation: "agent-os-agent-bob 2.4s ease-in-out infinite",
                    animationDelay: `${bobDelay}s`,
                  }}
                >
                  {/* Bubble: last chat preview, or a thinking indicator. */}
                  {busy ? (
                    <span className="mb-1 flex items-center gap-0.5 rounded-full border border-black/10 bg-white/95 px-1.5 py-1 shadow-sm">
                      {[0, 1, 2].map((dot) => (
                        <span
                          key={dot}
                          className="size-1 rounded-full bg-sidebar-primary"
                          style={{
                            animation: "agent-os-upload-pulse 1.2s ease-in-out infinite",
                            animationDelay: `${dot * 0.18}s`,
                          }}
                        />
                      ))}
                    </span>
                  ) : bubble ? (
                    <span className="mb-1 max-w-[120px] truncate rounded-md border border-black/10 bg-white/95 px-1.5 py-0.5 text-[9px] leading-tight text-zinc-700 shadow-sm">
                      {bubble}
                    </span>
                  ) : null}

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveSlug((prev) => (prev === slug ? null : slug));
                    }}
                    title={agent.title}
                    className="group relative grid place-items-center transition-transform hover:-translate-y-0.5 focus:outline-none"
                  >
                    {busy ? (
                      <span className="absolute -inset-1 rounded-full bg-sidebar-primary/30 blur-[2px] motion-safe:animate-pulse" />
                    ) : null}
                    {/* Flip to face the direction the agent last walked. */}
                    <span
                      className="relative inline-block [transition:transform_0.4s_ease-out]"
                      style={{ transform: pos.flip ? "scaleX(-1)" : undefined }}
                    >
                      <AgentAvatar
                        slug={slug}
                        name={agent.title}
                        className="h-9 w-auto drop-shadow-[0_2px_1px_rgba(0,0,0,0.35)] sm:h-11"
                      />
                    </span>
                  </button>

                  <span className="mt-0.5 max-w-[88px] truncate rounded-full bg-black/55 px-1.5 py-px text-[9px] font-medium text-white shadow-sm">
                    {agent.title}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Chat popover, pinned to the corner so it stays put while the
              selected agent keeps roaming. */}
          {activeAgent && activeSlug ? (
            <AgentPopover
              agent={activeAgent}
              lastThread={activeLastThread}
              draft={draft}
              starting={starting}
              onDraftChange={setDraft}
              onContinue={
                activeLastThread
                  ? () => openThread(activeSlug, activeLastThread.id)
                  : undefined
              }
              onStart={() => startThread(activeAgent, draft)}
              onClose={() => setActiveSlug(null)}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function AgentPopover({
  agent,
  lastThread,
  draft,
  starting,
  onDraftChange,
  onContinue,
  onStart,
  onClose,
}: {
  agent: ChatConversation;
  lastThread: ChatConversation | null;
  draft: string;
  starting: boolean;
  onDraftChange: (value: string) => void;
  onContinue?: () => void;
  onStart: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const slug = agent.runtimeAgentSlug;
  // Run-access gate, mirroring the agent hub: default to runnable while the
  // agent row loads so the composer never flashes locked on a runnable agent.
  const canRun = agent.agentCanRun ?? true;

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      if (!starting) onStart();
    },
    [onStart, starting],
  );

  return (
    <div
      className="absolute bottom-4 right-4 z-30 w-72 max-w-[calc(100%-2rem)] duration-200 animate-in fade-in slide-in-from-bottom-2"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="overflow-hidden rounded-2xl border bg-card shadow-xl">
        <div className="flex items-start gap-2 border-b bg-muted/40 px-3 py-2.5">
          <AgentAvatar slug={slug} name={agent.title} className="size-7 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{agent.title}</div>
            <div className="truncate text-[11px] text-muted-foreground">
              @{displayAgentHandle(slug ?? "")} · {agent.runtimeAgentModel ?? t("model pending")}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {onContinue ? (
          <button
            type="button"
            onClick={onContinue}
            className="flex w-full items-center gap-2 border-b px-3 py-2 text-left transition-colors hover:bg-muted/60"
          >
            <MessageSquare className="size-3.5 shrink-0 text-sidebar-primary" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium">{t("Continue last chat")}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {lastThread?.preview && lastThread.preview !== "No messages yet."
                  ? lastThread.preview
                  : lastThread?.title}
              </div>
            </div>
          </button>
        ) : null}

        {canRun ? (
          <div className="p-2">
            <textarea
              autoFocus
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t("Start a new chat…")}
              className="h-16 w-full resize-none rounded-lg bg-background px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground/65"
            />
            <div className="flex items-center justify-end pt-1">
              <Button
                size="sm"
                className="h-8 gap-1.5 rounded-full px-3"
                disabled={starting}
                onClick={onStart}
              >
                {starting ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <ArrowUp className="size-3.5" />
                )}
                {starting ? t("Starting…") : t("Start chat")}
              </Button>
            </div>
          </div>
        ) : (
          // Mirrors the hub's RestrictedComposerNotice: no composer, just why.
          <div className="flex items-start gap-2 p-3 text-xs text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {agent.agentRunVisibility === "private"
                ? t("Only its owner can start a chat with this agent.")
                : t("You don't have permission to run this agent.")}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
