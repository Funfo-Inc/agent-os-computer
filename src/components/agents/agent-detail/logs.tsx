"use client";

import {
  Check,
  CircleCheck,
  CircleSlash,
  CircleX,
  Clock,
  Copy,
  ExternalLink,
  FolderTree,
  Hash,
  LayoutGrid,
  MessageSquareText,
  MessagesSquare,
  MoreHorizontal,
  Play,
  RefreshCw,
  Repeat,
} from "lucide-react";
import * as React from "react";

import { AssetsIcon, PagesIcon, TablesIcon } from "@/components/icons/emblems";
import { ChannelPlatformLogo } from "@/components/chat/channel-platform-icon";
import {
  formatLogTimestamp,
  LogTranscriptRow,
  type LogMessage,
} from "@/components/chat/transcript-log";
import { WorkspaceTreePanel } from "@/components/chat/workspace-tree";
import { tasksCanonicalPath, updateShellUrl } from "@/components/shell/navigation";
import type { Agent, TaskComment } from "@/components/shell/types";
import { MessageStream } from "@/components/discussion/stream";
import { translateTaskActivityBody } from "@/components/tasks/task-activity-feed";
import { useTicketMentionables } from "@/components/tasks/ticket-discussion-hooks";
import { renderTicketStatusRow } from "@/components/tasks/ticket-conversation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useWorkspaceApi,
  useWorkspaceSlug,
} from "@/lib/api/workspace-fetch";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { AgentEditorError } from "./editor-error";
import {
  groupRunsBySession,
  runTimestamp,
  type AgentRun,
  type RunGroup,
} from "./run-groups";

type ChannelThread = {
  id: string;
  title: string | null;
  platform: string;
  resourceId: string | null;
  lastMessageAt: string | null;
  createdAt: string | null;
};

/**
 * Another person's chat with this agent, listed for the agent's owner while
 * "Share chat history" is on (docs/agent-sharing.md). Only chats started after
 * the owner switched it on; the person sees a notice in each one.
 */
type SharedChat = {
  id: string;
  title: string | null;
  userId: string | null;
  userName: string | null;
  lastMessageAt: string | null;
  createdAt: string | null;
};

/**
 * The things this tab lists, merged into one time-ordered log: the runs of
 * one conversation, a channel conversation, and — for the agent's owner, with
 * "Share chat history" on — another person's chat. Channel turns never open a run
 * row — they execute inside the agent computer and only mirror their thread
 * back — so "every background run" has to be this union, not one table.
 *
 * A run entry holds a *group* of runs because the discussion surfaces reuse
 * one session per anchor: four `@`-mentions on the same page are four runs of
 * a single thread, and one row each repeated the same title over the same
 * transcript four times. `runs` is newest-first, and `runs[0]` is the row's
 * representative.
 */
type LogEntry =
  | ({ kind: "run" } & RunGroup)
  | { kind: "thread"; id: string; at: string | null; thread: ChannelThread }
  | { kind: "chat"; id: string; at: string | null; chat: SharedChat };

/**
 * An artifact discussion is anchor-generic: one trigger kind (`project_artifact`)
 * covers a page, a table and an app (src/lib/projects/artifact-anchors.ts), so
 * the row has to read the run's anchor kind to name the thing that was actually
 * commented on — otherwise a page discussion reads as "Asset comment" under a
 * generic bubble. Runs enqueued before the API surfaced the anchor kind, and any
 * kind added later, keep the generic phrasing rather than guessing.
 */
function artifactLabelKey(run: AgentRun): string {
  switch (run.artifactAnchorKind) {
    case "page":
      return "Page comment";
    case "table":
      return "Table comment";
    case "app":
      return "Dashboard comment";
    default:
      return "Asset comment";
  }
}

/** What fired a run, in one phrase. Ticket runs name their inner trigger. */
function triggerLabelKey(run: AgentRun): string {
  if (run.triggerKind === "task_ticket") {
    return run.taskTriggerKind === "drive_watch"
      ? "Drive watch"
      : run.taskTriggerKind === "manual"
        ? "Manual task run"
        : "Scheduled task";
  }
  switch (run.triggerKind) {
    case "task_mention":
      return "Task mention";
    case "project_topic":
      return "Project discussion";
    case "project_artifact":
      return artifactLabelKey(run);
    case "feed_channel":
      return "Feed mention";
    case "app_action":
      return "App action";
    default:
      return "Run";
  }
}

/**
 * The mark an artifact comment wears: the commented surface's own nav emblem,
 * so the row points at the thing — the page sheet, the table, the app cube —
 * instead of at "a comment somewhere". An anchor kind added later falls back to
 * the generic bubble.
 */
const ARTIFACT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  page: PagesIcon,
  table: TablesIcon,
  app: AssetsIcon,
};

function TriggerIcon({ run, className }: { run: AgentRun; className?: string }) {
  const Icon =
    run.triggerKind === "task_ticket"
      ? run.taskTriggerKind === "drive_watch"
        ? FolderTree
        : run.taskTriggerKind === "manual"
          ? Play
          : Repeat
      : run.triggerKind === "app_action"
        ? LayoutGrid
        : run.triggerKind === "feed_channel"
          ? Hash
          : run.triggerKind === "project_artifact"
            ? (ARTIFACT_ICON[run.artifactAnchorKind ?? ""] ?? MessageSquareText)
            : run.triggerKind === "project_topic" ||
                run.triggerKind === "task_mention"
              ? MessageSquareText
              : Clock;
  return <Icon className={className} />;
}

/**
 * `background_agent_runs.status` has seven values — three more than the tasks
 * board's, so its badge can't be reused. Cancelled and timeout read as
 * neither success nor failure, which is exactly what they are.
 */
function RunStatusBadge({ status }: { status: string }) {
  const t = useT();
  const tone =
    status === "failed" || status === "timeout"
      ? "bg-destructive/10 text-destructive"
      : status === "succeeded"
        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
        : "bg-muted text-muted-foreground";
  const Icon =
    status === "succeeded"
      ? CircleCheck
      : status === "failed" || status === "timeout"
        ? CircleX
        : status === "cancelled"
          ? CircleSlash
          : status === "running"
            ? RefreshCw
            : Clock;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[11px]",
        tone,
      )}
    >
      <Icon className={cn("size-3", status === "running" && "animate-spin")} />
      {t(status)}
    </span>
  );
}

/**
 * The dot in the list row, for the two states a reader might act on: still
 * running, and failed. Everything settled and unremarkable gets no dot —
 * a colour on every row is a colour that says nothing, and the green one
 * marking *finished* was being read as "live", the opposite of what it meant.
 */
function runStatusDotClass(status: string): string | null {
  if (status === "failed" || status === "timeout") return "bg-rose-500";
  if (status === "running") return "animate-pulse bg-emerald-500";
  return null;
}

/**
 * Transcripts load newest-window-first (`?limit=…&page=0`) and grow backwards
 * via "Load earlier" — long channel threads used to arrive as one multi-second
 * 200-message payload. `nextPage` is the next OLDER window to request.
 */
const TRANSCRIPT_PAGE_SIZE = 50;

type TranscriptState = {
  messages: LogMessage[];
  hasMore: boolean;
  nextPage: number;
};

/**
 * The platform sender behind an ownerless channel thread, e.g.
 * `lark:ou_abc…` → `ou_abc…`. It's the only stable "who" we have, so show it
 * verbatim rather than inventing a friendlier label we can't verify.
 */
function formatSenderId(resourceId: string | null): string | null {
  if (!resourceId) return null;
  const colon = resourceId.indexOf(":");
  const id = colon >= 0 ? resourceId.slice(colon + 1) : resourceId;
  return id.trim() || null;
}

/**
 * Height (px) that lets the referenced element end exactly `bottomGapPx`
 * above the viewport bottom, measured from its real position — no hardcoded
 * chrome offsets (the previous `calc(100dvh - N px)` drifted every time the
 * header above changed and either left a fat bottom gap or forced page
 * scroll). Position is taken relative to the page's scroll container
 * (the Base UI scroll-area viewport), so it stays correct when the user has
 * scrolled; re-measures on resize and on layout shifts above (error banner,
 * wrapping header). Returns null below the md breakpoint — the stacked mobile
 * layout keeps its fixed max-heights.
 */
function useViewportFillHeight<T extends HTMLElement>(
  bottomGapPx: number,
  minPx: number,
): { ref: React.RefObject<T | null>; height: number | null } {
  const ref = React.useRef<T | null>(null);
  const [height, setHeight] = React.useState<number | null>(null);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const media = window.matchMedia("(min-width: 768px)");
    const scroller = el.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');

    const update = () => {
      if (!media.matches) {
        setHeight(null);
        return;
      }
      // rect.top is viewport-relative; adding the page scroller's scrollTop
      // gives the element's stable distance from the unscrolled page top.
      const top = el.getBoundingClientRect().top + (scroller?.scrollTop ?? 0);
      setHeight(Math.max(minPx, Math.round(window.innerHeight - top - bottomGapPx)));
    };

    update();
    window.addEventListener("resize", update);
    media.addEventListener("change", update);
    // Layout above the panes can change height (threads error banner, header
    // wrap on narrow widths) — watching the scroll content catches those.
    const observed = scroller?.firstElementChild ?? el.parentElement;
    const ro = observed ? new ResizeObserver(update) : null;
    if (observed && ro) ro.observe(observed);
    return () => {
      window.removeEventListener("resize", update);
      media.removeEventListener("change", update);
      ro?.disconnect();
    };
  }, [bottomGapPx, minPx]);

  return { ref, height };
}

export function AgentLogs({ agent }: { agent: Agent }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const threadsBase = `/api/agents/${encodeURIComponent(agent.id)}/channel-threads`;
  const runsBase = `/api/agents/${encodeURIComponent(agent.id)}/runs`;
  const chatsBase = `/api/agents/${encodeURIComponent(agent.id)}/shared-chats`;

  const [threads, setThreads] = React.useState<ChannelThread[]>([]);
  const [threadsLoading, setThreadsLoading] = React.useState(true);
  const [threadsError, setThreadsError] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  // Other people's chats the owner may read ("Share chat history"). Empty for
  // everyone else and while the switch is off, so it is never the reason the
  // tab shows a skeleton or an error: a failed load just lists none.
  const [chats, setChats] = React.useState<SharedChat[]>([]);
  const [selectedChatId, setSelectedChatId] = React.useState<string | null>(null);

  // Background runs: every control-plane run row for this agent — scheduled
  // and manual task runs, project discussions, app actions, mentions. One row
  // per RUN, not per ticket: a daily ticket that has fired thirty times is
  // thirty entries in the log, each opening the conversation it ran in.
  const [runs, setRuns] = React.useState<AgentRun[]>([]);
  const [runsLoading, setRunsLoading] = React.useState(true);
  const [runsError, setRunsError] = React.useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(null);
  // The log pages backwards through runs (newest first) rather than capping
  // at one page — a daily ticket outruns any fixed limit within a year.
  const [moreRuns, setMoreRuns] = React.useState(false);
  const [loadingMoreRuns, setLoadingMoreRuns] = React.useState(false);
  // The ticket feed behind a task run's "Summary" view: the ticket's comment
  // log — the same runtime status lines and agent replies the tasks board
  // shows, read-only here. Cached per ticket, not per run.
  const [taskFeed, setTaskFeed] = React.useState<TaskComment[] | null>(null);
  const [taskFeedLoading, setTaskFeedLoading] = React.useState(false);
  const [taskFeedError, setTaskFeedError] = React.useState<string | null>(null);
  const taskFeedCache = React.useRef(new Map<string, TaskComment[]>());

  const [transcript, setTranscript] = React.useState<TranscriptState | null>(null);
  const [messagesLoading, setMessagesLoading] = React.useState(false);
  const [loadingEarlier, setLoadingEarlier] = React.useState(false);
  const [messagesError, setMessagesError] = React.useState<string | null>(null);
  // Per-thread cache so flipping between conversations is instant; Refresh
  // clears it. `refreshTick` re-arms the fetch effect for the selected thread
  // after a clear (selecting the same id alone wouldn't re-run it).
  const transcriptCache = React.useRef(new Map<string, TranscriptState>());
  const [refreshTick, setRefreshTick] = React.useState(0);

  const loadThreads = React.useCallback(
    async (signal?: AbortSignal) => {
      setThreadsError(null);
      try {
        const res = await apiFetch(threadsBase, { cache: "no-store", signal });
        if (!res.ok) throw new Error(`threads fetch ${res.status}`);
        const body = (await res.json()) as { threads?: ChannelThread[] };
        const next = Array.isArray(body.threads) ? body.threads : [];
        setThreads(next);
        // Keep the current selection if it still exists; the default pick
        // happens in the combined effect below, which also knows about tasks.
        setSelectedId((prev) =>
          prev && next.some((thread) => thread.id === prev) ? prev : null,
        );
      } catch (err) {
        if ((err as { name?: string }).name !== "AbortError") {
          setThreadsError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!signal?.aborted) setThreadsLoading(false);
      }
    },
    [apiFetch, threadsBase],
  );

  const loadChats = React.useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await apiFetch(chatsBase, { cache: "no-store", signal });
        if (!res.ok) throw new Error(`chats fetch ${res.status}`);
        const body = (await res.json()) as { chats?: SharedChat[] };
        const next = Array.isArray(body.chats) ? body.chats : [];
        setChats(next);
        setSelectedChatId((prev) => (prev && next.some((chat) => chat.id === prev) ? prev : null));
      } catch (err) {
        if ((err as { name?: string }).name !== "AbortError") setChats([]);
      }
    },
    [apiFetch, chatsBase],
  );

  const fetchRunPage = React.useCallback(
    async (before: string | null, signal?: AbortSignal) => {
      const url = before
        ? `${runsBase}?before=${encodeURIComponent(before)}`
        : runsBase;
      const res = await apiFetch(url, { cache: "no-store", signal });
      if (!res.ok) throw new Error(`runs fetch ${res.status}`);
      const body = (await res.json()) as { runs?: AgentRun[]; hasMore?: boolean };
      return {
        runs: Array.isArray(body.runs) ? body.runs : [],
        hasMore: body.hasMore === true,
      };
    },
    [apiFetch, runsBase],
  );

  const loadRuns = React.useCallback(
    async (signal?: AbortSignal) => {
      setRunsError(null);
      try {
        const page = await fetchRunPage(null, signal);
        setRuns(page.runs);
        setMoreRuns(page.hasMore);
        setSelectedRunId((prev) =>
          prev && page.runs.some((run) => run.id === prev) ? prev : null,
        );
      } catch (err) {
        if ((err as { name?: string }).name !== "AbortError") {
          setRunsError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!signal?.aborted) setRunsLoading(false);
      }
    },
    [fetchRunPage],
  );

  const loadOlderRuns = React.useCallback(async () => {
    const oldest = runs[runs.length - 1];
    if (!oldest || loadingMoreRuns) return;
    setLoadingMoreRuns(true);
    try {
      const page = await fetchRunPage(oldest.createdAt);
      // Ids, not length: a run created between the two requests would shift
      // the window and duplicate a row across the page boundary.
      setRuns((prev) => {
        const seen = new Set(prev.map((run) => run.id));
        return [...prev, ...page.runs.filter((run) => !seen.has(run.id))];
      });
      setMoreRuns(page.hasMore);
    } catch (err) {
      setRunsError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingMoreRuns(false);
    }
  }, [fetchRunPage, loadingMoreRuns, runs]);

  React.useEffect(() => {
    const ac = new AbortController();
    void loadThreads(ac.signal);
    void loadRuns(ac.signal);
    void loadChats(ac.signal);
    return () => ac.abort();
  }, [loadThreads, loadRuns, loadChats]);

  /**
   * The log itself: conversations — a group of runs, or a channel thread —
   * interleaved newest-first, so the tab answers "what has this agent been
   * doing" in one column instead of asking the reader to compare two lists by
   * eye.
   */
  const entries = React.useMemo<LogEntry[]>(() => {
    const merged: LogEntry[] = [
      ...groupRunsBySession(runs).map((group) => ({ kind: "run" as const, ...group })),
      ...threads.map((thread) => ({
        kind: "thread" as const,
        id: `thread:${thread.id}`,
        at: thread.lastMessageAt ?? thread.createdAt,
        thread,
      })),
      ...chats.map((chat) => ({
        kind: "chat" as const,
        id: `chat:${chat.id}`,
        at: chat.lastMessageAt ?? chat.createdAt,
        chat,
      })),
    ];
    merged.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
    return merged;
  }, [runs, threads, chats]);

  // First-load default: land on the newest entry, whatever kind it is.
  React.useEffect(() => {
    if (threadsLoading || runsLoading || selectedId || selectedRunId || selectedChatId) return;
    const first = entries[0];
    if (!first) return;
    if (first.kind === "thread") setSelectedId(first.thread.id);
    else if (first.kind === "chat") setSelectedChatId(first.chat.id);
    else setSelectedRunId(first.runs[0].id);
  }, [threadsLoading, runsLoading, entries, selectedId, selectedRunId, selectedChatId]);

  const selectedThread = React.useMemo(
    () => threads.find((thread) => thread.id === selectedId) ?? null,
    [threads, selectedId],
  );
  const selectedRun = React.useMemo(
    () => runs.find((run) => run.id === selectedRunId) ?? null,
    [runs, selectedRunId],
  );
  const selectedChat = React.useMemo(
    () => chats.find((chat) => chat.id === selectedChatId) ?? null,
    [chats, selectedChatId],
  );
  /**
   * Every run of the selected conversation, newest-first. One row is one
   * thread now, so this is where a single run's status and error stay
   * reachable: a failure in the middle of a discussion must not disappear
   * behind a later success.
   */
  const selectedRunGroup = React.useMemo<AgentRun[]>(() => {
    if (!selectedRun) return [];
    const entry = entries.find(
      (candidate) =>
        candidate.kind === "run" && candidate.runs.some((run) => run.id === selectedRun.id),
    );
    return entry?.kind === "run" ? entry.runs : [selectedRun];
  }, [entries, selectedRun]);
  // The ticket a task run belongs to, when it still exists — deleting a
  // ticket nulls the run's `task_ticket_id`, and the run log outlives it.
  const selectedTicketId = selectedRun?.taskTicketId ?? null;
  // What a selected run shows: the session it ran in — where the real
  // conversation and tool calls live, shared with the other runs of the same
  // discussion — or, for a task run, the ticket's run-summary feed
  // (dispatcher status lines + final replies). The real chat is the default;
  // the summary is the condensed, ticket-wide view.
  const [taskView, setTaskView] = React.useState<"summary" | "transcript">("transcript");
  const runTranscriptSessionId =
    selectedRun && (taskView === "transcript" || !selectedTicketId)
      ? selectedRun.sessionId
      : null;
  // One transcript pipeline serves both panes: a channel thread or a run's
  // backing session — the cache, pagination, and scroll logic key on this.
  const transcriptSessionId = selectedId ?? selectedChatId ?? runTranscriptSessionId;

  const fetchTranscriptPage = React.useCallback(
    async (threadId: string, page: number, signal?: AbortSignal) => {
      // `lazyAttachments=1` swaps inline base64 images/PDFs for per-part fetch
      // URLs — a Lark thread with a few photos is megabytes of JSON otherwise.
      // `history=1` says this is the read-only log: it is what lets the
      // agent's owner read a chat "Share chat history" covers, and it changes
      // nothing for any other thread.
      const res = await apiFetch(
        `/api/chat/sessions/${encodeURIComponent(threadId)}/messages?limit=${TRANSCRIPT_PAGE_SIZE}&page=${page}&lazyAttachments=1&history=1`,
        { cache: "no-store", signal },
      );
      if (!res.ok) throw new Error(`messages fetch ${res.status}`);
      const body = (await res.json()) as {
        messages?: LogMessage[];
        hasMore?: boolean;
      };
      return {
        messages: Array.isArray(body.messages) ? body.messages : [],
        hasMore: body.hasMore === true,
      };
    },
    [apiFetch],
  );

  // Mirrors `transcriptSessionId` for async closures (loadEarlier) so a
  // response that lands after the user switched threads can't clobber the new
  // transcript.
  const transcriptSessionIdRef = React.useRef<string | null>(null);
  transcriptSessionIdRef.current = transcriptSessionId;

  React.useEffect(() => {
    if (!transcriptSessionId) {
      setTranscript(null);
      return;
    }
    scrollAnchor.current = null;
    const cached = transcriptCache.current.get(transcriptSessionId);
    if (cached) {
      setTranscript(cached);
      setMessagesError(null);
      setMessagesLoading(false);
      return;
    }
    const ac = new AbortController();
    setTranscript(null);
    setMessagesLoading(true);
    setMessagesError(null);
    (async () => {
      try {
        const first = await fetchTranscriptPage(transcriptSessionId, 0, ac.signal);
        const next: TranscriptState = {
          messages: first.messages,
          hasMore: first.hasMore,
          nextPage: 1,
        };
        transcriptCache.current.set(transcriptSessionId, next);
        setTranscript(next);
      } catch (err) {
        if ((err as { name?: string }).name !== "AbortError") {
          setMessagesError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!ac.signal.aborted) setMessagesLoading(false);
      }
    })();
    return () => ac.abort();
  }, [fetchTranscriptPage, transcriptSessionId, refreshTick]);

  React.useEffect(() => {
    if (!selectedTicketId) {
      setTaskFeed(null);
      return;
    }
    const cached = taskFeedCache.current.get(selectedTicketId);
    if (cached) {
      setTaskFeed(cached);
      setTaskFeedError(null);
      setTaskFeedLoading(false);
      return;
    }
    const ac = new AbortController();
    setTaskFeed(null);
    setTaskFeedLoading(true);
    setTaskFeedError(null);
    (async () => {
      try {
        const res = await apiFetch(
          `/api/tasks/${encodeURIComponent(selectedTicketId)}/comments`,
          { cache: "no-store", signal: ac.signal },
        );
        if (!res.ok) throw new Error(`task feed fetch ${res.status}`);
        const body = (await res.json()) as { comments?: TaskComment[] };
        const comments = Array.isArray(body.comments) ? body.comments : [];
        taskFeedCache.current.set(selectedTicketId, comments);
        setTaskFeed(comments);
      } catch (err) {
        if ((err as { name?: string }).name !== "AbortError") {
          setTaskFeedError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!ac.signal.aborted) setTaskFeedLoading(false);
      }
    })();
    return () => ac.abort();
  }, [apiFetch, selectedTicketId, refreshTick]);

  // Transcript pane scrolling: fresh loads land at the bottom (newest — it's
  // a log); prepending an older page keeps the currently visible rows fixed
  // by restoring the scroll offset relative to the grown content height.
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const scrollAnchor = React.useRef<{ height: number; top: number } | null>(null);
  const scrolledThread = React.useRef<string | null>(null);

  React.useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !transcript) return;
    if (scrollAnchor.current) {
      scroller.scrollTop =
        scroller.scrollHeight - scrollAnchor.current.height + scrollAnchor.current.top;
      scrollAnchor.current = null;
      return;
    }
    if (scrolledThread.current !== transcriptSessionId) {
      scroller.scrollTop = scroller.scrollHeight;
      scrolledThread.current = transcriptSessionId;
    }
  }, [transcript, transcriptSessionId]);

  // A task feed is a log too — land on the newest entry.
  React.useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !selectedTicketId || !taskFeed || taskView !== "summary") return;
    scroller.scrollTop = scroller.scrollHeight;
  }, [taskFeed, selectedTicketId, taskView]);

  const loadEarlier = React.useCallback(async () => {
    if (!transcriptSessionId || !transcript?.hasMore || loadingEarlier) return;
    setLoadingEarlier(true);
    const scroller = scrollRef.current;
    if (scroller) {
      scrollAnchor.current = { height: scroller.scrollHeight, top: scroller.scrollTop };
    }
    try {
      const older = await fetchTranscriptPage(transcriptSessionId, transcript.nextPage);
      // Offset pages drift when new messages arrive between requests; drop
      // rows we already render instead of showing boundary duplicates.
      const seen = new Set(transcript.messages.map((message) => message.id));
      const next: TranscriptState = {
        messages: [
          ...older.messages.filter((message) => !seen.has(message.id)),
          ...transcript.messages,
        ],
        hasMore: older.hasMore,
        nextPage: transcript.nextPage + 1,
      };
      transcriptCache.current.set(transcriptSessionId, next);
      if (transcriptSessionIdRef.current === transcriptSessionId) {
        setTranscript(next);
      } else {
        scrollAnchor.current = null;
      }
    } catch (err) {
      scrollAnchor.current = null;
      if (transcriptSessionIdRef.current === transcriptSessionId) {
        setMessagesError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoadingEarlier(false);
    }
  }, [fetchTranscriptPage, loadingEarlier, transcriptSessionId, transcript]);

  // 17 = the tab wrapper's p-4 below the card + the card's bottom border.
  const { ref: fillRef, height: fillHeight } = useViewportFillHeight<HTMLDivElement>(17, 320);

  // The workspace-tree dialog: while reading a run, check what the agent
  // actually wrote to disk without leaving the page. Scoped to the selected
  // source's session — the run's own session or the open channel thread — so
  // the tree shows that conversation's files instead of every session folder
  // (the panel hides siblings behind "+N hidden"). Non-UUID channel thread
  // ids resolve to undefined inside the panel → unscoped full tree.
  const [workspaceOpen, setWorkspaceOpen] = React.useState(false);
  // A shared chat scopes nothing: the switch opens what was said, not the
  // files the person keeps in that chat's folder.
  const workspaceScopeThreadId = selectedRun?.sessionId ?? selectedId ?? undefined;

  const refreshAction = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 gap-1.5"
      disabled={threadsLoading || runsLoading}
      onClick={() => {
        setThreadsLoading(true);
        setRunsLoading(true);
        void loadThreads();
        void loadRuns();
        void loadChats();
        // Drop cached transcripts/feeds and refetch the open one from page 0.
        transcriptCache.current.clear();
        taskFeedCache.current.clear();
        scrolledThread.current = null;
        setRefreshTick((tick) => tick + 1);
      }}
    >
      <RefreshCw
        className={cn("size-3.5", (threadsLoading || runsLoading) && "animate-spin")}
      />
      {t("Refresh")}
    </Button>
  );

  return (
    <section className="@container/card overflow-hidden rounded-lg border bg-card">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h2 className="shrink-0 text-sm font-semibold">{t("Run history")}</h2>
          <p className="truncate text-xs text-muted-foreground" title={t(
            "Read-only history of everything this agent ran on its own: scheduled and manual task runs, mentions in projects and groups, and channel conversations (like Lark).",
          )}>
            {t(
              "Read-only history of everything this agent ran on its own: scheduled and manual task runs, mentions in projects and groups, and channel conversations (like Lark).",
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1.5"
            onClick={() => setWorkspaceOpen(true)}
          >
            <FolderTree className="size-3.5" />
            {t("Files")}
          </Button>
          {refreshAction}
        </div>
      </header>

      <Dialog open={workspaceOpen} onOpenChange={setWorkspaceOpen}>
        <DialogContent className="flex h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="border-b px-4 py-3">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <FolderTree className="size-4 text-muted-foreground" />
              {t("Agent workspace")}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {t("Files this agent keeps in its agent computer. Click a file to preview it.")}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1">
            {workspaceOpen ? (
              <WorkspaceTreePanel
                agentSlug={agent.id}
                threadId={workspaceScopeThreadId}
                showSiblingThreads
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {threadsError || runsError ? (
        <div className="border-b px-4 py-3">
          <AgentEditorError error={threadsError ?? runsError ?? ""} />
        </div>
      ) : null}

      {/* On md+ the split's height is MEASURED (useViewportFillHeight) so the
          card ends exactly one tab-padding above the viewport bottom —
          transcripts scroll inside their pane, never the page. */}
      <div
        ref={fillRef}
        style={fillHeight ? { height: fillHeight } : undefined}
        className="grid gap-0 md:grid-cols-[minmax(170px,230px)_1fr]"
      >
        {/* Left pane: one time-ordered log of runs and channel conversations */}
        <div className="max-h-[200px] overflow-y-auto border-b md:h-full md:max-h-none md:min-h-0 md:border-b-0 md:border-r">
          {threadsLoading || runsLoading ? (
            <div className="space-y-2 p-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12 w-full rounded-md" />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-6 text-center text-xs text-muted-foreground">
              <MessagesSquare className="size-5 text-muted-foreground/60" />
              {t("No channel conversations or background runs yet.")}
            </div>
          ) : (
            <ul className="divide-y">
              {entries.map((entry) => {
                const when = formatLogTimestamp(entry.at);
                const active =
                  entry.kind === "thread"
                    ? entry.thread.id === selectedId
                    : entry.kind === "chat"
                      ? entry.chat.id === selectedChatId
                      : entry.runs.some((run) => run.id === selectedRunId);
                const platformLabel =
                  entry.kind === "thread"
                    ? channelPlatformLabel(entry.thread.platform)
                    : null;
                const chatPerson =
                  entry.kind === "chat" ? entry.chat.userName?.trim() || t("A member") : null;
                const title =
                  entry.kind === "thread"
                    ? entry.thread.title?.trim() ||
                      t("{platform} conversation", { platform: platformLabel as string })
                    : entry.kind === "chat"
                      ? entry.chat.title?.trim() || t("{name}'s chat", { name: chatPerson as string })
                      : entry.runs[0].title?.trim() || t(triggerLabelKey(entry.runs[0]));
                const kindLabel =
                  entry.kind === "thread"
                    ? (platformLabel as string)
                    : entry.kind === "chat"
                      ? (chatPerson as string)
                      : t(triggerLabelKey(entry.runs[0]));
                // How many runs this one conversation took. Only worth saying
                // when it is more than one — otherwise every row grows a "1".
                const countLabel =
                  entry.kind === "run" && entry.runs.length > 1
                    ? t("{count} runs", { count: entry.runs.length })
                    : null;
                const subtitle = [kindLabel, countLabel, when]
                  .filter(Boolean)
                  .join(" · ");
                const statusDot =
                  entry.kind === "run" ? runStatusDotClass(entry.runs[0].status) : null;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      title={`${title} — ${subtitle}`}
                      onClick={() => {
                        if (entry.kind === "thread") {
                          setSelectedId(entry.thread.id);
                          setSelectedRunId(null);
                          setSelectedChatId(null);
                        } else if (entry.kind === "chat") {
                          setSelectedChatId(entry.chat.id);
                          setSelectedId(null);
                          setSelectedRunId(null);
                        } else {
                          setSelectedRunId(entry.runs[0].id);
                          setSelectedId(null);
                          setSelectedChatId(null);
                        }
                      }}
                      className={cn(
                        "flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors",
                        active ? "bg-muted" : "hover:bg-muted/60",
                      )}
                    >
                      {entry.kind === "thread" ? (
                        <ChannelPlatformLogo
                          platform={entry.thread.platform}
                          className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-300"
                        />
                      ) : entry.kind === "chat" ? (
                        <MessagesSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <TriggerIcon
                          run={entry.runs[0]}
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          {statusDot ? (
                            <span
                              aria-hidden
                              className={cn("size-1.5 shrink-0 rounded-full", statusDot)}
                            />
                          ) : null}
                          <span className="truncate">{subtitle}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {moreRuns ? (
                <li className="p-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-full gap-1.5 text-[11px] text-muted-foreground"
                    disabled={loadingMoreRuns}
                    onClick={() => void loadOlderRuns()}
                  >
                    <RefreshCw
                      className={cn("size-3", loadingMoreRuns && "animate-spin")}
                    />
                    {t("Load older runs")}
                  </Button>
                </li>
              ) : null}
            </ul>
          )}
        </div>

        {/* Transcript: the partner bar sits OUTSIDE the scroll container so
            the pane's scrollbar starts below it (a sticky bar inside the
            scroller put the scrollbar track behind the header). */}
        <div className="flex min-h-[240px] flex-col md:h-full md:min-h-0">
          {selectedRun ? (
            <div className="flex shrink-0 flex-col gap-1 border-b bg-background/95 px-3 py-1.5 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-2">
                <RunStatusBadge status={selectedRun.status} />
                <span className="truncate">
                  {t(triggerLabelKey(selectedRun))}
                  {formatLogTimestamp(
                    selectedRun.startedAt ?? selectedRun.createdAt,
                  )
                    ? ` · ${formatLogTimestamp(selectedRun.startedAt ?? selectedRun.createdAt)}`
                    : ""}
                </span>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {selectedTicketId && selectedRun.sessionId ? (
                    <div className="flex items-center rounded-md border p-0.5">
                      {(["transcript", "summary"] as const).map((view) => (
                        <button
                          key={view}
                          type="button"
                          onClick={() => setTaskView(view)}
                          className={cn(
                            "rounded-[5px] px-1.5 py-0.5 text-[11px] transition-colors",
                            taskView === view
                              ? "bg-muted font-medium text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {view === "summary" ? t("Summary") : t("Chat")}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {selectedTicketId ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        updateShellUrl(
                          `${tasksCanonicalPath(workspaceSlug)}/${selectedTicketId}`,
                        )
                      }
                    >
                      <ExternalLink className="size-3" />
                      {t("Open task")}
                    </Button>
                  ) : null}
                  <RunActionsMenu run={selectedRun} />
                </div>
              </div>
              {/* The conversation's other runs. Collapsing them into one row
                  would otherwise take each run's status and error with it —
                  a failure in the middle of a discussion must stay reachable,
                  not hide behind a later success. */}
              {selectedRunGroup.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="shrink-0">
                    {t("{count} runs", { count: selectedRunGroup.length })}
                  </span>
                  {selectedRunGroup.map((run) => {
                    const at = formatLogTimestamp(runTimestamp(run));
                    const dot = runStatusDotClass(run.status);
                    return (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => setSelectedRunId(run.id)}
                        title={`${t(run.status)}${at ? ` · ${at}` : ""}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 transition-colors",
                          run.id === selectedRun.id
                            ? "border-border bg-muted font-medium text-foreground"
                            : "border-transparent hover:bg-muted/60",
                        )}
                      >
                        {dot ? (
                          <span
                            aria-hidden
                            className={cn("size-1.5 shrink-0 rounded-full", dot)}
                          />
                        ) : null}
                        {at}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {/* Why a run failed, where the reader already is. The transcript
                  usually stops mid-thought on a crash, so without this the
                  only account of what went wrong is invisible from here. */}
              {selectedRun.lastError ? (
                <p className="whitespace-pre-wrap break-words text-[11px] text-destructive">
                  {selectedRun.lastError}
                </p>
              ) : null}
            </div>
          ) : selectedThread ? (
            <div className="flex shrink-0 items-center gap-1.5 border-b bg-background/95 px-3 py-1.5 text-[11px] text-muted-foreground">
              {formatSenderId(selectedThread.resourceId) ? (
                <>
                  <span>{t("With")}</span>
                  <code className="truncate font-mono text-foreground">
                    {formatSenderId(selectedThread.resourceId)}
                  </code>
                </>
              ) : (
                <span className="truncate">
                  {selectedThread.title?.trim() ||
                    t("{platform} conversation", {
                      platform: channelPlatformLabel(selectedThread.platform),
                    })}
                </span>
              )}
              <div className="ml-auto">
                <ThreadActionsMenu thread={selectedThread} />
              </div>
            </div>
          ) : selectedChat ? (
            <div className="flex shrink-0 items-center gap-1.5 border-b bg-background/95 px-3 py-1.5 text-[11px] text-muted-foreground">
              <span>{t("With")}</span>
              <span className="truncate font-medium text-foreground">
                {selectedChat.userName?.trim() || t("A member")}
              </span>
              <span className="truncate">· {t("Read-only. They see a notice that you can read this chat.")}</span>
            </div>
          ) : null}
          <div
            ref={scrollRef}
            className="max-h-[480px] min-h-0 flex-1 overflow-y-auto bg-background/40 md:max-h-none"
          >
            {selectedTicketId && !runTranscriptSessionId ? (
              <TaskRunFeed
                ticketId={selectedTicketId}
                comments={taskFeed}
                loading={taskFeedLoading}
                error={taskFeedError}
              />
            ) : (
              <TranscriptBody
                selected={Boolean(selectedThread || selectedRun || selectedChat)}
                messages={transcript?.messages ?? []}
                messagesLoading={messagesLoading}
                messagesError={
                  // Two ways a run's transcript can be closed to the reader,
                  // and they mean different things. A task run's session is
                  // owned by whoever created the ticket: everyone else is
                  // 403. A discussion or app-action run has no owner at all —
                  // its audience is the group / project / task it started
                  // from, and someone outside that audience is 404. Either
                  // way, say which it is instead of a raw status line.
                  selectedChat && messagesError?.includes("403")
                    ? t("This chat is no longer shared with you.")
                    : runTranscriptSessionId && messagesError?.includes("403")
                    ? t("Only the task's creator can read this run's conversation.")
                    : runTranscriptSessionId && messagesError?.includes("404")
                      ? t("You don't have access to this run's conversation.")
                      : messagesError
                }
                agentName={agent.name}
                hasEarlier={transcript?.hasMore ?? false}
                loadingEarlier={loadingEarlier}
                onLoadEarlier={() => void loadEarlier()}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Copy to the clipboard, then flash a check for a moment. The menu has already
 * closed by the time the write resolves, so the feedback has to live on the
 * trigger rather than on the item that was clicked.
 */
function useCopyFlash(): { copied: boolean; copy: (value: string) => void } {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<number | null>(null);
  React.useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const copy = React.useCallback((value: string) => {
    // A rejected write (denied permission, a browser that lost focus as the
    // menu closed) must not surface as an unhandled rejection — just skip the
    // check, which is what "nothing happened" already looks like.
    void navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setCopied(true);
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  }, []);
  return { copied, copy };
}

/** The kebab both header menus hang from, check-flash included. */
function ActionsMenuTrigger({ copied, label }: { copied: boolean; label: string }) {
  return (
    <DropdownMenuTrigger
      render={
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-6 text-muted-foreground hover:text-foreground"
          aria-label={label}
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-600" />
          ) : (
            <MoreHorizontal className="size-3.5" />
          )}
        </Button>
      }
    />
  );
}

/**
 * Kebab menu for the selected conversation: copy the thread id (what
 * runtime-debugging and API routes key on) and, when known, the platform-side
 * partner id.
 */
function ThreadActionsMenu({ thread }: { thread: ChannelThread }) {
  const t = useT();
  const { copied, copy } = useCopyFlash();
  const partnerId = formatSenderId(thread.resourceId);

  return (
    <DropdownMenu>
      <ActionsMenuTrigger copied={copied} label={t("Conversation actions")} />
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem onClick={() => copy(thread.id)}>
          <Copy className="size-3.5" />
          {t("Copy thread ID")}
        </DropdownMenuItem>
        {partnerId ? (
          <DropdownMenuItem onClick={() => copy(partnerId)}>
            <Copy className="size-3.5" />
            {t("Copy partner ID")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The same menu for a run, which never had one. Two ids, and they answer
 * different questions: the thread id is the session this run executed in —
 * shared with every other run of the same discussion, and what
 * `/api/chat/sessions/<id>` and docs/runtime-debugging.md key on — while the
 * run id names this one execution in `background_agent_runs`.
 */
function RunActionsMenu({ run }: { run: AgentRun }) {
  const t = useT();
  const { copied, copy } = useCopyFlash();
  const sessionId = run.sessionId;

  return (
    <DropdownMenu>
      <ActionsMenuTrigger copied={copied} label={t("Run actions")} />
      <DropdownMenuContent align="end" className="min-w-44">
        {sessionId ? (
          <DropdownMenuItem onClick={() => copy(sessionId)}>
            <Copy className="size-3.5" />
            {t("Copy thread ID")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => copy(run.id)}>
          <Copy className="size-3.5" />
          {t("Copy run ID")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TranscriptBody({
  selected,
  messages,
  messagesLoading,
  messagesError,
  agentName,
  hasEarlier,
  loadingEarlier,
  onLoadEarlier,
}: {
  /** Whether a source (channel thread or task session) is selected at all. */
  selected: boolean;
  messages: LogMessage[];
  messagesLoading: boolean;
  messagesError: string | null;
  agentName: string;
  hasEarlier: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
}) {
  const t = useT();
  return (
    <>
      {!selected ? (
              <div className="flex h-full min-h-[240px] items-center justify-center p-6 text-xs text-muted-foreground">
                {t("Select a conversation to read its transcript.")}
              </div>
            ) : messagesLoading ? (
              <div className="space-y-3 p-4">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-12 w-3/4 rounded-md" />
                ))}
              </div>
            ) : messagesError ? (
              <div className="p-4">
                <AgentEditorError error={messagesError} />
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full min-h-[240px] items-center justify-center p-6 text-xs text-muted-foreground">
                {t("No messages in this conversation yet.")}
              </div>
            ) : (
              <div className="space-y-2.5 p-3">
                {hasEarlier ? (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1.5 text-xs text-muted-foreground"
                      disabled={loadingEarlier}
                      onClick={onLoadEarlier}
                    >
                      <RefreshCw
                        className={cn("size-3", loadingEarlier && "animate-spin")}
                      />
                      {t("Load earlier messages")}
                    </Button>
                  </div>
                ) : null}
                {messages.map((message) => (
                  <LogTranscriptRow
                    key={message.id}
                    message={message}
                    agentName={agentName}
                  />
                ))}
              </div>
            )}
    </>
  );
}

/**
 * A task's comments as a read-only run feed, drawn the way the task page
 * draws them: runtime status lines ("run queued", "Agent run failed: …") as
 * slim translated rows, and every message a discussion message, so an
 * agent's answer is its live card (steps, status). Flat and oldest first,
 * thread replies included: a log reads in the order things happened.
 */
function TaskRunFeed({
  ticketId,
  comments,
  loading,
  error,
}: {
  ticketId: string;
  comments: TaskComment[] | null;
  loading: boolean;
  error: string | null;
}) {
  const t = useT();
  const { mentionables } = useTicketMentionables(ticketId);
  const threads = React.useMemo(
    () =>
      (comments ?? []).map((comment) => ({
        message: comment.agent_id ? { ...comment, body: translateTaskActivityBody(comment.body, t) } : comment,
        replies: [],
      })),
    [comments, t],
  );
  if (loading) {
    return (
      <div className="space-y-3 p-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-8 w-3/4 rounded-md" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-4">
        <AgentEditorError error={error} />
      </div>
    );
  }
  if (!comments || comments.length === 0) {
    return (
      <div className="flex h-full min-h-[240px] items-center justify-center p-6 text-xs text-muted-foreground">
        {t("No runs logged yet.")}
      </div>
    );
  }
  return (
    <div className="py-2">
      <MessageStream
        enhanced
        threads={threads}
        directory={mentionables}
        callerUserId={mentionables.callerUserId ?? null}
        renderMessage={renderTicketStatusRow}
      />
    </div>
  );
}
