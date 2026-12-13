"use client";

import { ArrowLeft, GitFork, GripHorizontal, LayoutGrid, LockKeyhole, Network, UserRound, Users } from "lucide-react";
import * as React from "react";

import type { AgentLinks } from "@/lib/agents/agent-links";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentBusyDot } from "@/components/agents/agent-busy-dot";
import type { Agent } from "@/components/shell/types";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import {
  memberPresenceStatus,
  type MemberPresenceStatus,
  type MemberPresenceView,
} from "@/lib/presence/snapshot";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { AgentLinkMarks, agentLinksDescription } from "./agent-link-marks";
import { anchorOnRect, rectCenter, type Rect } from "./sketch";
import { dragStep } from "./drag-gesture";
import { laneAgentsForMember } from "./lane-agents";
import {
  moveCard,
  nearestSlot,
  orderByRank,
  ranksAfterReorder,
  ranksFromStored,
  ranksToStored,
  type LaneRanks,
} from "./lane-order";
import {
  MAX_AGENT_COLS,
  centerMemberLane,
  layoutOrgChart,
  orgBranchPath,
  memberLaneBounds,
  type LaidOutMember,
  type OrgChartInput,
  type OrgMemberInput,
} from "./org-tree-layout";
import { BORROWED_SURFACE, initials, MemberIdentity, OrgTeamOverview } from "./org-team-overview";
import { PanZoomControls, usePanZoom, type PanZoomView } from "./pan-zoom-canvas";
import { RunningAgentsPill, type RunningAgentEntry } from "./running-agents-pill";
import type { AgentActiveRunStatus, AgentActivityState } from "./use-agent-active-runs";
import type { WorkspaceMember } from "./use-workspace-members";

/** The display name the workspace admin always carries, regardless of slug. */
const ADMIN_DISPLAY_NAME = "管理者";

const FIT_PADDING = 28;
/** A frame narrower than this has room for one column of agent cards, not two. */
const TWO_COLUMN_MIN_PX = 620;
/** The back arrow's right edge, with a little room: a member's card left of this is under it. */
const BACK_CLEAR_PX = 56;
/** The row the camera leaves for the back arrow when the member's card would be under it. */
const BACK_ROW_PX = 44;
/**
 * The view switch's left edge from the pane's right, with a little room (three
 * 40 px phone buttons, its padding and inset): a member's card right of this
 * is under it.
 */
const SWITCH_CLEAR_PX = 156;

function memberDisplayName(m: WorkspaceMember): string {
  return m.name?.trim() || m.email?.trim() || m.userId.slice(0, 8);
}

type ChartPage =
  // The signed-in person's own team: their agents and the ones shared with them.
  | { kind: "mine"; locate?: string }
  | { kind: "overview" }
  | { kind: "full" }
  | { kind: "member"; userId: string | null; locate?: string; from?: "full" };

/** World pixels between the canvas dots. Every fifth dot is a stronger one. */
const GRID_STEP = 24;
const GRID_MAJOR = 5;
const GRID_CROSS_MIN_PX = 80;
/** How long cards take to move over when one is dropped in a new place. */
const REORDER_SETTLE_MS = 220;

/**
 * Stable per-card keys for a card's place in its lane. A borrowed card shares
 * its slug with the owner's card, so its key is scoped to the lane it sits in
 * — moving your copy of a teammate's agent must not move theirs.
 */
const agentKey = (a: { id: string; shared?: boolean }, laneUserId: string | null): string =>
  a.shared ? `s:${laneUserId ?? "unassigned"}:${a.id}` : `a:${a.id}`;

/** A card being dragged to a new place in its lane. */
type Reorder = {
  key: string;
  laneId: string | null;
  /** Where the card was picked up. */
  origin: Rect;
  from: number;
  /** The place it would take if dropped now. */
  to: number;
  /** How far the pointer has carried it, in canvas units. */
  dx: number;
  dy: number;
};

/** The same agent drawn in two places joins at the two cards' nearest borders. */
function directConnection(from: Rect, to: Rect): string {
  const start = anchorOnRect(from, rectCenter(to));
  const end = anchorOnRect(to, rectCenter(from));
  return `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
}

/**
 * The workspace org chart: 管理者 at the root, each human member beneath it, and
 * each member's agents (personal assistant, specialists, created agents) under
 * them. Degrades gracefully before ownership backfill — any owner-less agents
 * group under an "unassigned / workspace" lane.
 */
export function OrgChartCanvas({
  agents,
  members,
  callerUserId,
  recentUsersBySlug,
  grantedUsersBySlug,
  activeRunsBySlug,
  activeRunsState = "loading",
  linksBySlug,
  memberPresence,
  openMember,
  onOpenAgent,
  onOpenAgentPage,
  onOpenOffice,
}: {
  agents: Agent[];
  members: WorkspaceMember[];
  /** The signed-in member. Their lane is centered in the member grid. */
  callerUserId?: string | null;
  /**
   * Distinct member user ids that recently ran each agent (by slug). Drives
   * the adoption avatar stack on shared agents; optional — cards render
   * without it and the stacks appear when it loads.
   */
  recentUsersBySlug?: Record<string, string[]>;
  /**
   * Members each private agent is explicitly shared with (by slug). Gives the
   * grantee a borrowed card from the moment it's shared, without waiting for
   * them to open a thread.
   */
  grantedUsersBySlug?: Record<string, string[]>;
  /**
   * Agents with a run in flight right now (by slug), polled. Lights the live
   * dot on the card and feeds the running count. Never gates first paint — a card renders
   * dot-less until the first poll lands.
   *
   * Note this is run activity, NOT `Agent.status`: that field is `"running"`
   * whenever an agent is registered and healthy in the runtime, which is nearly
   * always, and would light every card permanently.
   */
  activeRunsBySlug?: Record<string, AgentActiveRunStatus>;
  /** Keep unavailable activity distinct from a confirmed zero. */
  activeRunsState?: AgentActivityState;
  /**
   * The channels each agent is on and the accounts it is signed in to (by
   * slug), drawn as small logos on its card. Optional: cards render without
   * them until they load.
   */
  linksBySlug?: Record<string, AgentLinks>;
  /**
   * Which human members are online, polled. Only the person cards read it —
   * it never feeds the layout, so a status change can't move a card, reset
   * pan/zoom, or change the agent counts. Omitted = no presence UI.
   */
  memberPresence?: MemberPresenceView;
  /**
   * Open on this person's team (the ⌘K palette's people rows). Read when the
   * chart mounts and again whenever a new object arrives, so asking for the
   * same person twice still opens them; the back arrow then goes to the
   * overview. Someone not on the chart leaves it on the overview.
   */
  openMember?: { userId: string } | null;
  /** Card body → chat with the agent. */
  onOpenAgent: (agentId: string) => void;
  /** A view-only card opens the agent's own page. */
  onOpenAgentPage: (agentId: string) => void;
  /** Switch to the (easter-egg) office view. Renders an action button when set. */
  onOpenOffice?: () => void;
}) {
  const t = useT();
  // Count identities, including the admin dock, rather than cards: a shared
  // agent can appear in several lanes. Queued/approval runs are not running.
  const runningAgents = React.useMemo(() => {
    const seen = new Set<string>();
    return agents.filter((agent) => {
      if (seen.has(agent.id)) return false;
      seen.add(agent.id);
      return activeRunsBySlug?.[agent.id] === "running";
    });
  }, [agents, activeRunsBySlug]);
  const runningCount = runningAgents.length;
  const runningLabel = activeRunsState === "unavailable"
    ? t("Activity unavailable")
    : activeRunsState === "loading"
      ? t("Checking activity…")
      : runningCount === 1
        ? t("1 agent working")
        : t("{count} agents working", { count: runningCount });
  const memberById = React.useMemo(
    () => new Map(members.map((m) => [m.userId, m])),
    [members],
  );

  // Clone lineage, resolved to slugs: `clonedFromAgentId` stores the origin's
  // DB uuid while the chart keys agents by slug.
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

  // Measure the actual canvas: even on desktop it may be a narrow split pane.
  const [frame, setFrame] = React.useState<{ w: number; h: number } | null>(null);
  const viewAspect =
    frame && frame.w > 0 && frame.h > 0 && frame.w < frame.h ? frame.w / frame.h : undefined;
  const compactDock = frame !== null && frame.w < 480;
  // Two columns of cards and the line between them need this much width. A
  // frame with that much room never gets the phone's single column, however
  // tall it is.
  const maxAgentCols =
    frame === null ? undefined : frame.w < TWO_COLUMN_MIN_PX ? 1 : MAX_AGENT_COLS;
  const narrowFrame = frame !== null && frame.w < 768;

  // Each person arranges the chart for themself, by changing the order of the
  // cards under a member. The order is kept per (agent computer, person)
  // through /api/agents/canvas-layout, so it follows them across browsers and
  // changes nobody else's chart.
  const apiFetch = useWorkspaceApi();
  const [ranks, setRanks] = React.useState<LaneRanks>({});
  // Last order confirmed on the server (JSON). null = the first load hasn't
  // succeeded yet — never save then, so a failed fetch can't make a fresh
  // reorder overwrite the order that was saved.
  const lastSyncedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/agents/canvas-layout");
        if (!res.ok) return;
        const body = (await res.json()) as { offsets?: unknown };
        if (cancelled) return;
        const stored = ranksFromStored(body.offsets);
        lastSyncedRef.current = JSON.stringify(stored);
        // Don't clobber a reorder that finished before the fetch landed.
        setRanks((prev) => (Object.keys(prev).length > 0 ? prev : stored));
      } catch {
        /* offline — the order stays session-local */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch]);
  React.useEffect(() => {
    if (lastSyncedRef.current === null) return;
    const serialized = JSON.stringify(ranks);
    if (serialized === lastSyncedRef.current) return;
    // A short wait, so two quick reorders are one save.
    const id = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await apiFetch("/api/agents/canvas-layout", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ offsets: ranksToStored(ranks) }),
          });
          if (res.ok) lastSyncedRef.current = serialized;
        } catch {
          /* transient — retried on the next reorder */
        }
      })();
    }, 400);
    return () => window.clearTimeout(id);
  }, [ranks, apiFetch]);

  const roster = React.useMemo(() => {
    const adminAgent = agents.find((a) => isAdminAgentSlug(a.id)) ?? null;
    // The 管理者 is the fixed dock, not a lane leaf.
    const pool = adminAgent ? agents.filter((a) => a.id !== adminAgent.id) : agents;
    const knownOwners = new Set(members.map((m) => m.userId));
    const laneCards = (memberUserId: string | null) => {
      const cards = orderByRank(
        laneAgentsForMember({
          memberUserId,
          agents: pool,
          recentUsersBySlug,
          grantedUsersBySlug,
          knownOwners,
        }),
        (card) => agentKey(card, memberUserId),
        ranks,
      );
      // A person's own agents first, then the ones shared with them: the chart
      // hangs the two kinds apart, and a dragged card stays among its kind.
      return [...cards.filter((card) => !card.shared), ...cards.filter((card) => card.shared)];
    };

    const lanes: OrgMemberInput<Agent>[] = members.map((m) => ({
      userId: m.userId,
      name: memberDisplayName(m),
      avatarUrl: m.avatarUrl,
      agents: laneCards(m.userId),
    }));

    // Agents nobody owns — plus any whose owner is no longer a member — fall
    // into a lane of their own so nothing silently disappears from the chart.
    const unassigned = laneCards(null);
    if (unassigned.length > 0) {
      lanes.push({ userId: null, name: t("Unassigned"), avatarUrl: null, agents: unassigned });
    }
    return { adminAgent, lanes };
  }, [agents, members, recentUsersBySlug, grantedUsersBySlug, t, ranks]);

  const [page, setPage] = React.useState<ChartPage | null>(() =>
    openMember ? { kind: "member", userId: openMember.userId } : null,
  );
  const myLane = callerUserId ? roster.lanes.find((lane) => lane.userId === callerUserId) : undefined;
  const hasMine = Boolean(myLane && myLane.agents.length > 0);
  // HQ opens on your own agents, or on the people in the team while you have
  // none. A solo agent computer opens straight on its one team.
  const shown: ChartPage = page
    ?? (roster.lanes.length === 1 ? { kind: "member", userId: roster.lanes[0]!.userId }
      : hasMine ? { kind: "mine" } : { kind: "overview" });
  const selectedId = shown.kind === "member" ? shown.userId
    : shown.kind === "mine" ? myLane?.userId : undefined;
  const selected = selectedId === undefined ? undefined
    : roster.lanes.find((lane) => lane.userId === selectedId);
  const overview = !selected && shown.kind !== "full";
  // With one person there is no team to go back to and no wider chart to open.
  const hasTeam = roster.lanes.length > 1;
  // Someone's team opened from the people or the full chart has a way back;
  // your own agents are a view of their own, picked in the switch.
  const showBack = shown.kind === "member" && Boolean(selected) && hasTeam;
  const fitBottom = narrowFrame || selected ? 64 : 0;
  const focusedWidth = selected && frame ? Math.max(1, frame.w - 2 * FIT_PADDING) : undefined;
  const overviewTrigger = React.useRef<HTMLButtonElement | null>(null);
  const backButton = React.useRef<HTMLButtonElement>(null);
  const overviewPane = React.useRef<HTMLDivElement>(null);
  function enterChart(next: ChartPage, trigger?: HTMLButtonElement) {
    if (trigger) overviewTrigger.current = trigger;
    setPage(next);
    requestAnimationFrame(() => backButton.current?.focus({ preventScroll: true }));
  }
  function showOverview() {
    setPage({ kind: "overview" });
    requestAnimationFrame(() => {
      const trigger = overviewTrigger.current;
      (trigger?.isConnected ? trigger : overviewPane.current)?.focus({ preventScroll: true });
    });
  }
  // A later request for someone's team, while the chart is already open. The
  // one it mounted with is already the first page.
  const handledOpenMember = React.useRef(openMember);
  React.useEffect(() => {
    if (!openMember || openMember === handledOpenMember.current) return;
    handledOpenMember.current = openMember;
    setPage({ kind: "member", userId: openMember.userId });
    requestAnimationFrame(() => backButton.current?.focus({ preventScroll: true }));
  }, [openMember]);
  // A team opened from the full chart goes back to the full chart.
  const cameFromFull = shown.kind === "member" && shown.from === "full";
  function goBack() {
    if (cameFromFull) setPage({ kind: "full" });
    else showOverview();
  }

  // A card being dragged to a new place. The lane is laid out as if it had
  // already been dropped, so the other cards make room while it moves.
  const [reorder, setReorder] = React.useState<Reorder | null>(null);
  // `undefined` = nothing is moving; `null` is the Unassigned lane.
  const movingLane = reorder ? reorder.laneId : undefined;
  const movingFrom = reorder?.from ?? -1;
  const movingTo = reorder?.to ?? -1;
  const input = React.useMemo<OrgChartInput<Agent>>(() => {
    const lanes =
      movingLane === undefined
        ? roster.lanes
        : roster.lanes.map((lane) =>
            lane.userId === movingLane
              ? { ...lane, agents: moveCard(lane.agents, movingFrom, movingTo) }
              : lane,
          );
    return {
      admin: roster.adminAgent
        ? { id: roster.adminAgent.id, name: ADMIN_DISPLAY_NAME, agent: roster.adminAgent }
        : null,
      members: selected
        ? lanes.filter((lane) => lane.userId === selectedId)
        : overview ? [] : centerMemberLane(lanes, callerUserId, viewAspect, maxAgentCols),
    };
  }, [roster, movingLane, movingFrom, movingTo, callerUserId, viewAspect, maxAgentCols, selected, selectedId, overview]);

  const [cardHeights, setCardHeights] = React.useState<ReadonlyMap<string, number>>(new Map());
  const layout = React.useMemo(
    () => layoutOrgChart(input, { viewAspect, maxAgentCols, focusedWidth, cardHeights }),
    [input, viewAspect, maxAgentCols, focusedWidth, cardHeights],
  );

  const focusedLane = selected ? layout.members[0] : undefined;
  const laneBounds = focusedLane ? memberLaneBounds(focusedLane) : undefined;
  const locate = shown.kind === "member" || shown.kind === "mine" ? shown.locate : undefined;
  const requestedCard = locate && focusedLane?.agents.find((a) => a.id === locate);
  const bounds = requestedCard ? requestedCard.rect : laneBounds;
  // The back arrow floats over the chart's top left corner and the view switch
  // over its top right, so no header takes a row from the chart. Only when the
  // member's card would sit under one of them does the team start a row lower.
  // The full chart fills the pane edge to edge, so it always leaves that row.
  let fitTop = 0;
  if (focusedLane && frame && bounds) {
    const k = Math.min(1, Math.max(1, frame.w - 2 * FIT_PADDING) / bounds.w);
    // The camera centers what it frames across the pane.
    const memberLeft = frame.w / 2 + (focusedLane.rect.x - bounds.x - bounds.w / 2) * k;
    const memberRight = memberLeft + focusedLane.rect.w * k;
    if ((showBack && memberLeft < BACK_CLEAR_PX) || (hasTeam && memberRight > frame.w - SWITCH_CLEAR_PX)) {
      fitTop = BACK_ROW_PX;
    }
  } else if (shown.kind === "full" && hasTeam) {
    fitTop = BACK_ROW_PX;
  }
  const { view, viewRef, containerRef, zoomBy, fitView, focusRect, backgroundHandlers } =
    usePanZoom({
      world: layout.world,
      // Even a desktop split pane can need less than 25% to fit a large organization.
      zoomMin: frame && frame.w > 0 && frame.h > 0
        ? Math.min(
            0.25,
            Math.max(1, frame.w - FIT_PADDING * 2) / layout.world.w,
            Math.max(1, frame.h - fitTop - fitBottom - FIT_PADDING * 2) / layout.world.h,
          )
        : 0.25,
      autoFit: !selected,
      fitMax: 1,
      fitPad: FIT_PADDING,
      fitBottom,
      fitTop,
    });
  React.useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setFrame((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef]);

  // Measure the wrapping text in CSS pixels, independent of pan and zoom.
  // The measured block includes the sharing details and identity. Reserve the
  // same footer space before links arrive so loading their logos never moves a card.
  React.useLayoutEffect(() => {
    if (!selected || !containerRef.current) return;
    const labels = containerRef.current.querySelectorAll<HTMLElement>("[data-agent-caption]");
    const measure = () => {
      const heights = new Map<string, number>();
      for (const label of labels) heights.set(label.dataset.agentCaption!, label.offsetHeight + 2);
      setCardHeights((prev) => {
        if (prev.size === heights.size && [...heights].every(([id, h]) => prev.get(id) === h)) return prev;
        return heights;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    labels.forEach((label) => observer.observe(label));
    return () => observer.disconnect();
  }, [containerRef, selected]);

  // The pointer math of a reorder lives here; `reorder` only says what to draw.
  const drag = React.useRef<{
    key: string;
    laneId: string | null;
    /** The lane's places and card keys when the card was picked up. */
    slots: Rect[];
    keys: string[];
    /** The places the card may go: those of its own kind, owned or shared. */
    group: number[];
    /** Every card on the chart then, so ranks of cards that left can be dropped. */
    liveKeys: Set<string>;
    from: number;
    to: number;
    px: number;
    py: number;
    committed: boolean;
  } | null>(null);
  // True while a dropped card slides into its place.
  const [settling, setSettling] = React.useState(false);
  const settleTimer = React.useRef<number | null>(null);
  React.useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    },
    [],
  );
  const finishReorder = React.useCallback(() => {
    const d = drag.current;
    drag.current = null;
    // A press that never moved past the slop changed nothing.
    if (!d?.committed) return;
    if (d.to !== d.from) {
      setRanks((prev) => ranksAfterReorder(prev, moveCard(d.keys, d.from, d.to), d.liveKeys));
    }
    setReorder(null);
    setSettling(true);
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => setSettling(false), REORDER_SETTLE_MS);
  }, []);
  const dragHandlersFor = React.useCallback(
    (key: string, laneId: string | null): NodeDragHandlers => ({
      onPointerDown: (e) => {
        // Touch always navigates the canvas, including a pinch over a card.
        if (e.button !== 0 || e.pointerType === "touch") return;
        const lane = layout.members.find((m) => m.userId === laneId);
        const from = lane ? lane.agents.findIndex((a) => agentKey(a, laneId) === key) : -1;
        if (!lane || from < 0) return;
        const shared = Boolean(lane.agents[from]!.shared);
        // The grip OWNS this gesture: stop the background from also panning, and
        // capture so moves keep flowing here as the cursor leaves the card.
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          key,
          laneId,
          slots: lane.agents.map((a) => a.rect),
          keys: lane.agents.map((a) => agentKey(a, laneId)),
          group: lane.agents.flatMap((a, index) => (Boolean(a.shared) === shared ? [index] : [])),
          liveKeys: new Set(
            roster.lanes.flatMap((m) => m.agents.map((a) => agentKey(a, m.userId))),
          ),
          from,
          to: from,
          px: e.clientX,
          py: e.clientY,
          committed: false,
        };
      },
      onPointerMove: (e) => {
        const d = drag.current;
        if (!d || d.key !== key) return;
        if (e.buttons === 0) {
          finishReorder();
          return;
        }
        // Below the slop the card doesn't move (drag-gesture.ts).
        const step = dragStep(
          { px: d.px, py: d.py, ox: 0, oy: 0 },
          { x: e.clientX, y: e.clientY },
          viewRef.current.k,
          d.committed,
        );
        d.committed = step.committed;
        if (!step.offset) return;
        const origin = d.slots[d.from]!;
        const center = rectCenter(origin);
        const nearest = nearestSlot(d.group.map((index) => d.slots[index]!), {
          x: center.x + step.offset.x,
          y: center.y + step.offset.y,
        });
        d.to = d.group[nearest] ?? d.from;
        setReorder({
          key: d.key,
          laneId: d.laneId,
          origin,
          from: d.from,
          to: d.to,
          dx: step.offset.x,
          dy: step.offset.y,
        });
      },
      onPointerUp: finishReorder,
      onPointerCancel: finishReorder,
      onLostPointerCapture: finishReorder,
    }),
    [layout, roster.lanes, viewRef, finishReorder],
  );

  const { x: bx, y: by, w: bw, h: bh } = bounds ?? {};
  const frameW = frame?.w;
  const frameH = frame?.h;
  const lastFrame = React.useRef<{
    page: ChartPage | null;
    id: typeof selectedId;
    width: number | undefined;
    height: number;
    camera: typeof view;
  } | null>(null);
  const locating = Boolean(requestedCard);
  // Frame a team from its top at reading size: the person sits at the top of
  // the pane, whether their agents fill it or not. Scalar dependencies preserve
  // the camera during presence polls, hovering and ordinary card reordering.
  React.useLayoutEffect(() => {
    if (!frameW || !frameH || bx === undefined || by === undefined || bw === undefined || bh === undefined) return;
    const last = lastFrame.current;
    const sameFrame = last && last.page === page && last.id === selectedId
      && last.width === focusedWidth && last.height === frameH;
    if (sameFrame && (drag.current || last.camera !== viewRef.current)) return;
    const room = Math.max(1, frameH - fitTop - fitBottom - 2 * FIT_PADDING);
    // A card someone asked to see is centered. A team is given a pane's worth
    // of height at the zoom its width allows, which puts its top at the top.
    const k = Math.min(1, Math.max(1, frameW - 2 * FIT_PADDING) / bw);
    const h = locating ? Math.min(bh, room) : room / k;
    focusRect({ x: bx, y: by, w: bw, h }, 1);
    lastFrame.current = { page, id: selectedId, width: focusedWidth, height: frameH, camera: viewRef.current };
  }, [viewRef, page, selectedId, bx, by, bw, bh, locating, focusedWidth, frameW, frameH, fitTop, fitBottom, focusRect]);

  const [hover, setHover] = React.useState<{ kind: "agent" | "member"; id: string } | null>(null);

  // A shared agent has two cards on the chart — the owner's and a borrowed twin
  // in every lane that uses it — so the canonical (owner-lane) rect is tracked
  // separately: clone lineage and the twin threads below both anchor on it.
  const ownedRectBySlug = new Map<string, Rect>();
  const sharedCards: Array<{ slug: string; laneUserId: string | null; rect: Rect }> = [];
  for (const m of layout.members) {
    for (const a of m.agents) {
      if (a.shared) sharedCards.push({ slug: a.id, laneUserId: m.userId, rect: a.rect });
      else ownedRectBySlug.set(a.id, a.rect);
    }
  }

  // The chart's line language: SOLID = ownership (a member and their agents),
  // DASHED = usage (a member and the agents they borrow), DOTTED = "the same
  // agent, drawn elsewhere" — clone lineage here, twin threads below. Both
  // dotted kinds stay hidden at rest so the chart doesn't turn into spaghetti;
  // hovering either endpoint fades in just that one thread.
  const lineageEdges: Array<{ id: string; from: Rect; to: Rect; focused: boolean }> = [];
  for (const m of layout.members) {
    for (const a of m.agents) {
      if (a.shared) continue; // lineage is drawn between canonical cards only
      if (!a.agent.clonedFromAgentId) continue;
      const originSlug = slugByDbId.get(a.agent.clonedFromAgentId);
      if (!originSlug || originSlug === a.id) continue;
      const from = ownedRectBySlug.get(originSlug);
      const to = ownedRectBySlug.get(a.id);
      if (!from || !to) continue;
      lineageEdges.push({
        id: `lineage:${originSlug}->${a.id}`,
        from,
        to,
        focused: hover?.kind === "agent" && (hover.id === a.id || hover.id === originSlug),
      });
    }
  }

  // Twin threads: a borrowed card back to the one agent it stands for. Also
  // hover-only — the dashed card already says "someone else's agent" and its
  // caption says whose; this answers "which card over there?" when you ask.
  const twinEdges = sharedCards.flatMap(({ slug, laneUserId, rect }) => {
    const from = ownedRectBySlug.get(slug);
    if (!from) return [];
    return [
      {
        id: `twin:${slug}@${laneUserId ?? "unassigned"}`,
        from,
        to: rect,
        focused: hover?.kind === "agent" && hover.id === slug,
      },
    ];
  });

  // Who the running count is made of. Cached runs aren't listed once a poll
  // fails, so the list agrees with the activity label.
  const runningEntries: RunningAgentEntry[] =
    activeRunsState === "ready"
      ? runningAgents.map((agent) => {
          const isAdmin = isAdminAgentSlug(agent.id);
          // The 管理者 serves the whole agent computer, so it reads as its
          // handle (like the dock), never as whoever happens to own the row.
          const owner = isAdmin ? undefined : memberById.get(agent.ownerUserId ?? "");
          const lane = roster.lanes.find((m) => m.agents.some((a) => a.id === agent.id && !a.shared))
            ?? roster.lanes.find((m) => m.agents.some((a) => a.id === agent.id));
          return {
            slug: agent.id,
            name: isAdmin ? ADMIN_DISPLAY_NAME : agent.name,
            caption: owner ? memberDisplayName(owner) : displayAgentHandle(agent.handle),
            onLocate: lane
              ? () => enterChart(lane === myLane && hasMine
                ? { kind: "mine", locate: agent.id }
                : { kind: "member", userId: lane.userId, locate: agent.id })
              : undefined,
          };
        })
      : [];

  const branches = React.useMemo(
    () =>
      layout.edges.map((edge) => {
        const cardKey = agentKey(edge.agent, edge.memberId);
        return {
          key: `${edge.memberId ?? "unassigned"}->${cardKey}`,
          cardKey,
          d: orgBranchPath(edge.points),
          dashed: edge.agent.shared ? "4 4" : undefined,
          agentId: edge.agent.id,
          memberId: edge.memberId,
        };
      }),
    [layout.edges],
  );
  // The branch of the card in hand, else of whatever the pointer is over.
  const focusedBranches = reorder
    ? branches.filter((b) => b.cardKey === reorder.key)
    : hover
      ? branches.filter((b) =>
          hover.kind === "agent" ? b.agentId === hover.id : b.memberId === hover.id,
        )
      : [];

  return (
    <div className="absolute inset-0 flex flex-col bg-background"
      onKeyDown={(e) => {
        // Escape is the back arrow.
        if (e.key === "Escape" && showBack && !e.defaultPrevented && !drag.current) {
          e.preventDefault();
          goBack();
        }
      }}>
      <div className="relative min-h-0 flex-1">
        <div
          ref={containerRef}
          aria-hidden={overview}
          inert={overview}
          className={cn("absolute inset-0 cursor-grab touch-none select-none overflow-hidden bg-muted/30 active:cursor-grabbing", overview && "invisible")}
          {...backgroundHandlers}
        >
          <CanvasGrid view={view} />
          <div
            className="absolute left-0 top-0"
            style={{
              width: layout.world.w,
              height: layout.world.h,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
              transformOrigin: "0 0",
            }}
          >
            <svg
              width={layout.world.w}
              height={layout.world.h}
              className="pointer-events-none absolute inset-0 overflow-visible text-foreground"
              aria-hidden
            >
              {/* Every agent's branch is drawn whole, from its member's card. The
                  group opacity composites the runs they share once, so a trunk
                  that feeds ten agents is no darker than one that feeds two. */}
              <g fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                <g opacity={focusedBranches.length > 0 ? 0.13 : 0.22} className="transition-opacity">
                  {branches.map((branch) => (
                    <path key={branch.key} d={branch.d} strokeDasharray={branch.dashed} />
                  ))}
                </g>
                <g opacity={0.62}>
                  {focusedBranches.map((branch) => (
                    <path key={branch.key} d={branch.d} strokeDasharray={branch.dashed} />
                  ))}
                </g>
              </g>

              {lineageEdges.map((edge) => (
                <path
                  key={edge.id}
                  d={directConnection(edge.from, edge.to)}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={edge.focused ? 1.5 : 1.1}
                  strokeDasharray="1.5 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={edge.focused ? 0.6 : 0}
                  className="transition-opacity"
                />
              ))}

              {twinEdges.map((edge) => (
                <path
                  key={edge.id}
                  d={directConnection(edge.from, edge.to)}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.4}
                  strokeDasharray="1.5 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="text-sidebar-primary transition-opacity"
                  opacity={edge.focused ? 0.85 : 0}
                />
              ))}
            </svg>

            {layout.members.map((m) => (
              <MemberNode
                key={m.userId ?? "unassigned"}
                member={m}
                focused={Boolean(selected)}
                onSelect={selected ? undefined : () => enterChart({ kind: "member", userId: m.userId, from: "full" })}
                memberById={memberById}
                recentUsersBySlug={recentUsersBySlug}
                activeRunsBySlug={activeRunsBySlug}
                linksBySlug={linksBySlug}
                presence={memberPresence ? memberPresenceStatus(memberPresence, m.userId) : null}
                forkCountBySlug={forkCountBySlug}
                onOpenAgent={onOpenAgent}
                onOpenAgentPage={onOpenAgentPage}
                onHover={setHover}
                reorder={reorder}
                animate={reorder !== null || settling}
                dragHandlersFor={dragHandlersFor}
                t={t}
              />
            ))}
          </div>
        </div>
        <div hidden={!overview} className="absolute inset-0 bg-muted/30">
          <CanvasGrid />
          {/* The people scroll over a still surface, and under the dock. */}
          <div ref={overviewPane} tabIndex={-1} className="absolute inset-0 overflow-y-auto overscroll-contain outline-none">
            <OrgTeamOverview members={roster.lanes} callerUserId={callerUserId} presence={memberPresence}
              activeRunsBySlug={activeRunsBySlug}
              onSelect={(userId, trigger) => enterChart({ kind: "member", userId }, trigger)} />
          </div>
        </div>

        {/* Back and the view switch float over the chart's top corners as
            icons alone, named on hover, so the chart keeps the whole height
            of the pane. */}
        {showBack ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  ref={backButton}
                  type="button"
                  data-org-back
                  onClick={goBack}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={cameFromFull ? t("Full chart") : t("Team overview")}
                  className="absolute left-3 top-3 z-20 inline-flex size-9 items-center justify-center rounded-lg border bg-card/90 text-muted-foreground shadow-sm backdrop-blur transition hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                />
              }
            >
              <ArrowLeft className="size-4" />
            </TooltipTrigger>
            <TooltipContent side="bottom">{cameFromFull ? t("Full chart") : t("Team overview")}</TooltipContent>
          </Tooltip>
        ) : null}
        {hasTeam ? (
          <ViewSwitch
            className="absolute right-3 top-3 z-20"
            // A person's team is one step into the view it was opened from.
            current={shown.kind === "mine" ? "mine"
              : shown.kind === "full" || cameFromFull ? "full" : "overview"}
            // Until you have an agent, your team is only your name.
            onMine={hasMine ? (trigger) => enterChart({ kind: "mine" }, trigger) : undefined}
            onOverview={showOverview}
            onFull={(trigger) => enterChart({ kind: "full" }, trigger)}
            t={t}
          />
        ) : null}

        <div
          className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-center justify-between gap-2"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <RunningAgentsPill
            entries={runningEntries}
            state={activeRunsState}
            label={runningLabel}
            onOpenAgent={onOpenAgent}
            className="pointer-events-auto h-10 shrink-0 max-md:h-12"
          />
          <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-2">
            {layout.admin ? (
              <button
                type="button"
                title={t("Open {name}", { name: ADMIN_DISPLAY_NAME })}
                aria-label={t("Open {name}", { name: ADMIN_DISPLAY_NAME })}
                onClick={() => onOpenAgent(layout.admin!.agent.id)}
                className={cn(
                  "flex h-10 items-center rounded-lg border bg-card/95 text-left shadow-sm backdrop-blur transition hover:bg-accent max-md:h-12",
                  // On a phone-width frame the chip would span the canvas and sit
                  // on top of the chart; the avatar alone still says who it is.
                  compactDock ? "w-10 justify-center max-md:w-12" : "gap-2 px-2.5",
                )}
              >
                <span className="size-7 shrink-0">
                  <AgentAvatar slug={layout.admin.id} name={ADMIN_DISPLAY_NAME} isLeader px={28} />
                </span>
                {compactDock ? null : (
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold leading-tight">
                      {ADMIN_DISPLAY_NAME}
                    </span>
                    <span className="block font-mono text-[10px] leading-tight text-muted-foreground">
                      {displayAgentHandle(layout.admin.agent.handle)}
                    </span>
                  </span>
                )}
              </button>
            ) : null}

            {/* The office is a hidden easter egg: double-click the zoom percentage. */}
            {!overview && <PanZoomControls
              view={view}
              zoomBy={zoomBy}
              fitView={fitView}
              onPercentDoubleClick={onOpenOffice}
              className="flex h-10 items-center gap-1 rounded-lg border bg-card/90 p-1 shadow-sm backdrop-blur max-md:h-12"
            />}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The surface under the chart: a small dot every 24 px and a small cross on
 * every fifth, like a drafting mat. The dots give the scale up close, and the
 * crosses keep it when the dots would crowd into a grey wash. With a `view`
 * the marks move and spread with the chart, so a pan reads as moving a surface
 * rather than sliding cards over a still page. Zoomed out, every second cross
 * drops away each time they would come closer than `GRID_CROSS_MIN_PX`, so the
 * whole chart is not seen through a field of them. They thin out toward the
 * edges of the pane, which keeps the eye on the chart.
 */
function CanvasGrid({ view }: { view?: PanZoomView }) {
  // Never zero: the cross spacing below is doubled until it is wide enough.
  const k = Math.max(0.05, view?.k ?? 1);
  const step = GRID_STEP * k;
  let major = step * GRID_MAJOR;
  while (major < GRID_CROSS_MIN_PX) major *= 2;
  // The dots fade out between 60% and 35% zoom.
  const dotAlpha = Math.round(13 * Math.min(1, Math.max(0, (k - 0.35) / 0.25)));
  const ink = (alpha: number) => `color-mix(in oklab, var(--foreground) ${alpha}%, transparent)`;
  // One arm of a cross: an ellipse so thin that it draws as a short stroke.
  const arm = (w: number, h: number) =>
    `radial-gradient(${w}px ${h}px at center, ${ink(30)} 0, ${ink(30)} 99%, transparent 100%)`;
  const layers = [
    { image: arm(3.5, 0.6), size: major },
    { image: arm(0.6, 3.5), size: major },
  ];
  if (dotAlpha > 0) {
    layers.push({
      image: `radial-gradient(circle, ${ink(dotAlpha)} 0.9px, transparent 1.4px)`,
      size: step,
    });
  }
  // A gradient draws in the middle of its tile, so each layer starts half a
  // tile before the chart's origin. All of them then land on the same points.
  const at = (size: number) => `${(view?.x ?? 0) - size / 2}px ${(view?.y ?? 0) - size / 2}px`;
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: layers.map((layer) => layer.image).join(", "),
          backgroundSize: layers.map((layer) => `${layer.size}px ${layer.size}px`).join(", "),
          backgroundPosition: layers.map((layer) => at(layer.size)).join(", "),
          maskImage: "radial-gradient(ellipse 85% 85% at 50% 42%, #000 40%, rgb(0 0 0 / 0.35) 100%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 95% 85% at 50% 40%, transparent 55%, rgb(0 0 0 / 0.035) 100%)",
        }}
      />
    </>
  );
}

type ChartView = "mine" | "overview" | "full";

/**
 * Your own agents, the people, or the whole chart: the ways to look at a team.
 * Icons alone in the pane's top right corner, each named on hover.
 */
function ViewSwitch({
  current,
  onMine,
  onOverview,
  onFull,
  className,
  t,
}: {
  current: ChartView;
  /** Left out while the signed-in person has no agents. */
  onMine?: (trigger: HTMLButtonElement) => void;
  onOverview: () => void;
  onFull: (trigger: HTMLButtonElement) => void;
  className?: string;
  t: ReturnType<typeof useT>;
}) {
  const views: Array<{ view: ChartView; label: string; icon: React.ReactNode; onPick: (trigger: HTMLButtonElement) => void }> = [
    ...(onMine ? [{ view: "mine" as const, label: t("My agents"), icon: <UserRound className="size-4" />, onPick: onMine }] : []),
    { view: "overview", label: t("Team overview"), icon: <LayoutGrid className="size-4" />, onPick: onOverview },
    { view: "full", label: t("Full chart"), icon: <Network className="size-4" />, onPick: onFull },
  ];
  return (
    <div
      role="group"
      className={cn("flex h-10 items-center gap-0.5 rounded-lg border bg-card/90 p-1 shadow-sm backdrop-blur max-md:h-12", className)}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {views.map(({ view, label, icon, onPick }) => (
        <Tooltip key={view}>
          <TooltipTrigger
            render={
              <button
                type="button"
                {...{ [`data-org-${view}`]: "" }}
                aria-pressed={current === view}
                aria-label={label}
                className={cn(
                  "inline-flex h-full min-w-8 cursor-pointer items-center justify-center rounded-md px-2 transition focus-visible:outline-2 focus-visible:outline-ring max-md:min-w-10",
                  current === view ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
                onClick={(e) => onPick(e.currentTarget)}
              />
            }
          >
            {icon}
          </TooltipTrigger>
          <TooltipContent side="bottom">{label}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

type NodeDragHandlers = {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onLostPointerCapture: () => void;
};
type DragHandlersFor = (key: string, laneId: string | null) => NodeDragHandlers;

function MemberNode({
  member,
  focused,
  onSelect,
  memberById,
  recentUsersBySlug,
  activeRunsBySlug,
  linksBySlug,
  presence,
  forkCountBySlug,
  onOpenAgent,
  onOpenAgentPage,
  onHover,
  reorder,
  animate,
  dragHandlersFor,
  t,
}: {
  member: LaidOutMember<Agent>;
  focused: boolean;
  onSelect?: () => void;
  memberById: Map<string, WorkspaceMember>;
  recentUsersBySlug?: Record<string, string[]>;
  activeRunsBySlug?: Record<string, AgentActiveRunStatus>;
  linksBySlug?: Record<string, AgentLinks>;
  /** This person's online status; `null` for no presence UI (and always for Unassigned). */
  presence: MemberPresenceStatus | null;
  forkCountBySlug: Map<string, number>;
  /** Start a conversation with the agent (the card body). */
  onOpenAgent: (agentId: string) => void;
  /** Open a view-only agent's page. */
  onOpenAgentPage: (agentId: string) => void;
  onHover: (hover: { kind: "agent" | "member"; id: string } | null) => void;
  /** The card being dragged to a new place, on any lane. */
  reorder: Reorder | null;
  /** Cards slide to their places instead of jumping, while one is being moved. */
  animate: boolean;
  dragHandlersFor: DragHandlersFor;
  t: ReturnType<typeof useT>;
}) {
  // One card has no other place to go.
  const canReorder = member.agents.length > 1;
  // Moving the captured grip in the DOM releases native pointer capture.
  // Change its coordinates during the drag and its DOM order only on drop.
  const cards = reorder && reorder.laneId === member.userId
    ? moveCard(member.agents, reorder.to, reorder.from)
    : member.agents;
  return (
    <>
      {/* A person is a pill and an agent is a card, so the two kinds read
          apart before any name does. */}
      <NodeBox
        x={member.rect.x}
        y={member.rect.y}
        w={member.rect.w}
        h={member.rect.h}
        className="rounded-full shadow-sm"
        onActivate={onSelect}
        activateLabel={t("Open {name}", { name: member.name })}
        hoverHandlers={
          member.userId
            ? {
                onPointerEnter: () => onHover({ kind: "member", id: member.userId! }),
                onPointerLeave: () => onHover(null),
              }
            : undefined
        }
      >
        <MemberIdentity member={member} presence={presence} expandable={Boolean(onSelect)} />
      </NodeBox>

      {cards.map((a) => {
        const aKey = agentKey(a, member.userId);
        const moving = reorder?.key === aKey ? reorder : null;
        // The card in hand follows the pointer; `a.rect` is where it would land.
        const aRect = moving
          ? { ...a.rect, x: moving.origin.x + moving.dx, y: moving.origin.y + moving.dy }
          : a.rect;
        const compactCard = focused && aRect.w < 220;
        const avatarPx = focused ? (compactCard ? 28 : 40) : 32;
        const viewOnly = a.agent.canRun === false;
        const forks = forkCountBySlug.get(a.id) ?? 0;
        const handle = displayAgentHandle(a.agent.handle);
        const showPrivate = !a.shared && a.agent.runVisibility === "private" && !isLocalEdition();
        const sharedOwner = a.shared ? memberById.get(a.agent.ownerUserId ?? "") ?? null : null;
        const links = linksBySlug?.[a.agent.id];
        const linksText = agentLinksDescription(links, t);
        return (
          <React.Fragment key={aKey}>
            {moving ? (
              <div
                className="absolute rounded-xl border border-dashed border-foreground/25 bg-foreground/[0.04] transition-[left,top] duration-200 ease-out"
                style={{ left: a.rect.x, top: a.rect.y, width: a.rect.w, height: a.rect.h }}
              />
            ) : null}
            <NodeBox
              x={aRect.x}
              y={aRect.y}
              w={aRect.w}
              h={aRect.h}
              className={a.shared ? BORROWED_SURFACE : undefined}
              lifted={moving !== null}
              animate={animate}
              dragHandlers={canReorder ? dragHandlersFor(aKey, member.userId) : undefined}
              hoverHandlers={{
                onPointerEnter: () => onHover({ kind: "agent", id: a.id }),
                onPointerLeave: () => onHover(null),
              }}
              onActivate={() => (viewOnly ? onOpenAgentPage : onOpenAgent)(a.agent.id)}
              activateLabel={t(viewOnly ? "Open {name}" : "Chat with {name}", { name: a.name })}
              description={[showPrivate ? `${handle} · ${t("Private")}` : handle, linksText].filter(Boolean).join("\n")}
              dragLabel={t("Drag to reorder")}
            >
              <div data-agent-caption={focused ? a.id : undefined} className={cn("px-1.5", focused ? "pt-2 pb-6" : "pt-1.5")}>
                <div className="flex min-h-3.5 items-center gap-1 text-[11px] leading-[14px] text-muted-foreground">
                  {a.shared ? (
                    <SharedFromRow owner={sharedOwner} wrap={focused} t={t} />
                  ) : (
                    <>
                      {showPrivate && (
                        <span role="img" aria-label={t("Private")}>
                          <LockKeyhole className="size-3" />
                        </span>
                      )}
                      {a.agent.runVisibility !== "private" && (
                        <AdoptionRow
                          agent={a.agent}
                          memberById={memberById}
                          userIds={recentUsersBySlug?.[a.agent.id]}
                          t={t}
                        />
                      )}
                      {viewOnly && <span className="truncate">{t("View only")}</span>}
                      {forks > 0 && (
                        <span
                          className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[10px] font-medium"
                          title={t("Forked {count} times", { count: forks })}
                          aria-label={t("Forked {count} times", { count: forks })}
                        >
                          <GitFork className="size-2.5" />
                          {forks}
                        </span>
                      )}
                    </>
                  )}
                </div>
                <div className={cn("flex items-center gap-2.5 px-1.5", focused && "mt-0.5", compactCard && "gap-1.5 px-0.5")}>
                  <div className="relative shrink-0" style={{ width: avatarPx, height: avatarPx }}>
                    <AgentAvatar slug={a.agent.id} name={a.name} templateId={a.agent.templateId} px={avatarPx} />
                    <AgentBusyDot status={activeRunsBySlug?.[a.agent.id]} />
                  </div>
                  <div title={a.name} className={cn("min-w-0 text-sm font-semibold [line-break:strict] [overflow-wrap:anywhere]", focused ? "leading-[18px]" : "line-clamp-2 leading-4")}>
                    {a.name}
                  </div>
                </div>
              </div>
              <AgentLinkMarks links={links} t={t} maxMarks={aRect.w < 180 ? 3 : 5} />
            </NodeBox>
          </React.Fragment>
        );
      })}
    </>
  );
}

/**
 * The upper-left corner of a borrowed card identifies the owner. Pairs with
 * the dashed border — the border says "not this member's", this says whose. If
 * the owner is absent from the roster, the card still identifies the share.
 */
function SharedFromRow({
  owner,
  wrap,
  t,
}: {
  owner: WorkspaceMember | null;
  wrap: boolean;
  t: ReturnType<typeof useT>;
}) {
  if (!owner) return <span className="truncate">{t("Shared agent")}</span>;
  const name = memberDisplayName(owner);
  const label = t("Shared by {name}", { name });
  return (
    <div className="flex min-w-0 items-center gap-1 font-medium text-sky-700 dark:text-sky-300" title={label} aria-label={label}>
      <span className="flex size-3.5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[6px] font-semibold ring-1 ring-border">
        {owner.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={owner.avatarUrl} alt="" className="size-full object-cover" />
        ) : (
          initials(name)
        )}
      </span>
      <span className={wrap ? "[overflow-wrap:anywhere]" : "truncate"}>{label}</span>
    </div>
  );
}

/** Max teammate avatars on a card before collapsing into a "+N" chip. */
const ADOPTION_MAX_AVATARS = 3;

/**
 * The upper-left corner of a public agent's card shows tiny overlapping avatars of the
 * teammates who ran this agent recently — sharing drawn as people gathered
 * around the card, not a badge. The owner is excluded (their own usage is
 * expected); a shared agent nobody else has used yet falls back to a quiet
 * Users icon so the shared state itself stays visible.
 */
function AdoptionRow({
  agent,
  memberById,
  userIds,
  t,
}: {
  agent: Agent;
  memberById: Map<string, WorkspaceMember>;
  userIds: string[] | undefined;
  t: ReturnType<typeof useT>;
}) {
  const users = (userIds ?? [])
    .filter((id) => id !== agent.ownerUserId)
    .map((id) => memberById.get(id))
    .filter((m): m is WorkspaceMember => Boolean(m));

  if (users.length === 0) {
    return (
      <div
        className="flex shrink-0 items-center text-muted-foreground/70"
        title={t("Shared with everyone in the agent computer")}
        aria-label={t("Shared with everyone in the agent computer")}
      >
        <Users className="size-3" />
      </div>
    );
  }

  const shown = users.slice(0, ADOPTION_MAX_AVATARS);
  const overflow = users.length - shown.length;
  const names = users.map(memberDisplayName).join(", ");
  return (
    <div
      className="flex shrink-0 items-center"
      title={t("Used by {names}", { names })}
      aria-label={t("Used by {names}", { names })}
    >
      <div className="flex -space-x-1">
        {shown.map((m) => (
          <span
            key={m.userId}
            className="flex size-3.5 items-center justify-center overflow-hidden rounded-full bg-muted text-[6px] font-semibold text-muted-foreground ring-1 ring-card"
          >
            {m.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.avatarUrl} alt="" className="size-full object-cover" />
            ) : (
              initials(memberDisplayName(m))
            )}
          </span>
        ))}
      </div>
      {overflow > 0 ? (
        <span className="ml-1 text-[8px] font-medium text-muted-foreground">+{overflow}</span>
      ) : null}
    </div>
  );
}

/** The card body handles navigation and the grip handles reordering. */
function NodeBox({
  x,
  y,
  w,
  h,
  className,
  lifted = false,
  animate = false,
  dragHandlers,
  hoverHandlers,
  onActivate,
  activateLabel,
  description,
  dragLabel,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  className?: string;
  /** The card is in the person's hand: it sits above the others and follows the pointer. */
  lifted?: boolean;
  /** Slide to a new position instead of jumping there. */
  animate?: boolean;
  /** Applied to the grip handle — the only element that starts a reorder. Absent = no grip. */
  dragHandlers?: NodeDragHandlers;
  hoverHandlers?: { onPointerEnter: () => void; onPointerLeave: () => void };
  /** Primary action for the card body — a plain click, since the grip owns dragging. */
  onActivate?: () => void;
  activateLabel?: string;
  description?: string;
  /** Tooltip for the grip handle. */
  dragLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "group absolute rounded-xl border bg-card text-card-foreground",
        onActivate && "hover:border-foreground/25 hover:shadow-sm focus-within:border-ring",
        lifted
          ? "z-30 border-foreground/25 shadow-lg"
          : animate
            ? "transition-[left,top,border-color,box-shadow] duration-200 ease-out"
            : onActivate && "transition-[border-color,box-shadow]",
        className,
      )}
      style={{ left: x, top: y, width: w, height: h }}
      // A mouse click belongs to the card. Touch bubbles so a swipe or pinch
      // can start anywhere; the canvas preserves taps and suppresses drag clicks.
      onPointerDown={(e) => {
        if (e.pointerType !== "touch") e.stopPropagation();
      }}
      {...hoverHandlers}
    >
      {onActivate ? (
        // A transparent overlay spanning the card body. The canvas filters out
        // touch gestures before a tap reaches this button.
        <button
          type="button"
          aria-label={activateLabel}
          title={[activateLabel, description].filter(Boolean).join("\n")}
          className="absolute inset-0 z-0 cursor-pointer rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          onClick={(e) => {
            e.stopPropagation();
            onActivate();
          }}
        />
      ) : null}
      {dragHandlers ? (
        <div
          // Pointer-only affordance: reordering has no keyboard path (and never
          // did), so this is hidden from the accessibility tree rather than
          // announced as a button that Enter cannot press. The card body
          // remains a keyboard-reachable button.
          aria-hidden
          title={dragLabel}
          // touch-action:none so pointer capture holds for touch drags too. Not a
          // <button>: a captured pointer's click dispatches here, and a real
          // button would treat every drop as a press.
          className={cn(
            "absolute left-1/2 top-0 z-10 grid h-4 w-7 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-md border bg-card text-muted-foreground shadow-sm transition hover:bg-accent hover:text-foreground hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing max-md:hidden pointer-coarse:hidden",
            lifted ? "cursor-grabbing opacity-100" : "opacity-0 group-hover:opacity-70",
          )}
          {...dragHandlers}
        >
          <GripHorizontal className="size-3.5" />
        </div>
      ) : null}
      <div className="pointer-events-none relative h-full">{children}</div>
    </div>
  );
}
