"use client";

import {
  CalendarClock,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Copy,
  Eye,
  FileText,
  GraduationCap,
  Loader2,
  Lock,
  LogOut,
  MoreHorizontal,
  Pencil,
  Search,
  Settings,
  ShieldAlert,
  Square,
  SquarePen,
  Trash2,
  Folder,
  Globe,
  RotateCcw,
  SquareTerminal,
  X,
} from "lucide-react";
import * as React from "react";
import { useSearchParams } from "next/navigation";

import { AgentIcon, PinIcon, ShareIcon, SkillsIcon, ThreadIcon, ToolsIcon } from "@/components/icons/emblems";
import { formatCapabilityName } from "@/components/chat/chat-start-helpers";
import { ProcessWaitLabel } from "@/components/chat/process-wait-label";
import { useChatConversations } from "@/components/chat/context";
import { useAgentOlderSessions } from "@/components/chat/hooks";
import { useAgentDetail } from "@/components/agents/use-agent-detail";
import { AgentModelPicker } from "@/components/agents/agent-model-picker";
import { ToolDetails } from "@/components/agents/tool-details";
import { ChatSchedulesPanel } from "@/components/chat/chat-schedules-panel";
import { ChatRailFilter } from "@/components/chat/chat-rail-filter";
import { useLocalToday } from "./use-local-today";
import { threadListDateFormatter, type ThreadListDate } from "@/components/chat/chat-relative-time";
import { CodingThreadDetails } from "@/components/chat/coding-thread-details";
import { ChatThreadServers, useChatServers } from "@/components/chat/chat-thread-servers";
import { MarkAllThreadsReadButton } from "@/components/chat/mark-all-threads-read-button";
import { ShareThreadAccessPanel } from "@/components/chat/share-thread-access-panel";
import { sortThreadsByRecency, threadActivityDate } from "@/components/chat/thread-order";
import { WorkspaceTreePanel } from "@/components/chat/workspace-tree";
import { AGENT_BROWSING_EVENT, registerAgentBrowserTab } from "@/components/chat/browser/agent-browsing";
import { ChatBrowserTab } from "@/components/chat/browser/chat-browser-tab";
import { ChatTerminalTab } from "@/components/chat/terminal/chat-terminal-tab";
import { isLocalEdition } from "@/lib/local-edition";
import type { PreviewProgram } from "@/lib/local/preview-programs";
import { drivesCodingCli } from "@/lib/models/coding-cli-options";
import { buildAgentDetailUrl, updateShellUrl } from "@/components/shell/navigation";
import type {
  ChatConversation,
  RuntimeAgentRow,
} from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { LIST_CARD_META_CLASS, listCardClassName, listCardTitleClassName, listRowToneClassName } from "@/components/ui/list-card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { useLocale, useT } from "@/lib/i18n";
import { toolDisplayCopy } from "@/lib/tools/display-copy";
import { isRetiredToolId } from "@/lib/tools/retired-tools";
import { cn } from "@/lib/utils";

const WORKSPACE_SPLIT_STORAGE_KEY = "agent-os-chat-workspace-split-percent";
const WORKSPACE_SPLIT_DEFAULT = 50;
const WORKSPACE_SPLIT_MIN = 20;
const WORKSPACE_SPLIT_MAX = 80;
/** The Files card's share of the panel while its Browser or Terminal tab shows: both need more height than a file tree. */
const BROWSER_SPLIT = 72;

type FilesTab = "files" | "browser" | "terminal";

const WORKSPACE_COLLAPSE_STORAGE_KEY = "agent-os-chat-workspace-collapsed";
/** Which half is collapsed to its header only; `null` = normal split. */
type CollapsedPanel = "workspace" | "bottom" | null;
type ThreadScope = "all" | "yours" | "others" | "pinned";

function readStoredCollapsedPanel(): CollapsedPanel {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(WORKSPACE_COLLAPSE_STORAGE_KEY);
  return raw === "workspace" || raw === "bottom" ? raw : null;
}

function readStoredWorkspaceSplit(): number {
  if (typeof window === "undefined") return WORKSPACE_SPLIT_DEFAULT;
  const raw = window.localStorage.getItem(WORKSPACE_SPLIT_STORAGE_KEY);
  const parsed = raw ? Number.parseFloat(raw) : WORKSPACE_SPLIT_DEFAULT;
  if (!Number.isFinite(parsed)) return WORKSPACE_SPLIT_DEFAULT;
  return Math.min(WORKSPACE_SPLIT_MAX, Math.max(WORKSPACE_SPLIT_MIN, parsed));
}

/**
 * Right rail for the chat surface: workspace file tree on top (always
 * visible) and a secondary card below for recents, capabilities, and
 * agent settings. A draggable handle splits the two halves (default 50/50).
 */
/** The Files card's tab last looked at, for the next chat's panel. */
let lastFilesTab: FilesTab = "files";

export function ChatLeftPanel({
  selectedAgentSlug,
  selectedAgent,
  selectedAgentThreads,
  selectedConversationId,
  workspaceThreadId,
  deletingId,
  onSelectConversation,
  onCreateThread,
  onTaskSetup,
  onDeleteThread,
  onTogglePin,
  onRenameThread,
  onLeaveThread,
  disableAgentSettings = false,
  disableThreadSharing = false,
  disableThreadPin = false,
  disableSchedules = false,
  floating = false,
  onWideCard,
}: {
  selectedAgentSlug?: string;
  selectedAgent: RuntimeAgentRow | null;
  selectedAgentThreads: ChatConversation[];
  selectedConversationId?: string;
  /** Persisted session id for workspace tree scoping (`?thread=` or active thread). */
  workspaceThreadId?: string;
  deletingId: string | null;
  onSelectConversation: (id: string) => void;
  onCreateThread: () => void;
  /** Close the floating panel when task setup opens the composer or Projects. */
  onTaskSetup?: () => void;
  /**
   * Whether the Files card has a Browser or Terminal tab. Both want more width
   * than a file tree, and the card is as wide on its Files tab as on them.
   */
  onWideCard?: (wide: boolean) => void;
  onDeleteThread: (c: ChatConversation) => void;
  onTogglePin: (c: ChatConversation) => void;
  onRenameThread?: (c: ChatConversation, nextTitle: string) => void;
  /**
   * Viewer-side "leave thread" — revokes the caller's own
   * chat_session_shares grant. Wired to the overflow menu when
   * `isOwner === false`.
   */
  onLeaveThread?: (c: ChatConversation) => void;
  /**
   * Hide the agent-settings gear. The gear navigates the shell via
   * `updateShellUrl`, which is meaningless (and route-breaking) inside the
   * iframe embed, so the embed passes this true.
   */
  disableAgentSettings?: boolean;
  /**
   * Hide the thread-sharing (Access) tab. Its panel searches workspace
   * members by name/email, so the embed passes this true — external embed
   * viewers must not see member addresses.
   */
  disableThreadSharing?: boolean;
  /**
   * Hide the pin/unpin action in each thread's overflow menu. The embed passes
   * this true — pinning organizes the full app's thread list, which the embed
   * (one fresh thread per visit) doesn't have.
   */
  disableThreadPin?: boolean;
  /**
   * Hide the Schedules tab. Its rows link into the Tasks board and its
   * actions edit workspace Tasks, neither of which exist inside the iframe
   * embed, so the embed passes this true.
   */
  disableSchedules?: boolean;
  floating?: boolean;
}) {
  const t = useT();
  const { sessionsOlderCursor, setConversations } = useChatConversations();
  const {
    hasMore: sessionsHasMore,
    loadingOlder: sessionsLoadingOlder,
    loadOlder: loadOlderSessions,
  } = useAgentOlderSessions(selectedAgentSlug, sessionsOlderCursor, setConversations);
  const searchParams = useSearchParams();
  const tasksPanelRequested = !disableSchedules && searchParams?.get("panel") === "tasks";
  const [tab, setTab] = React.useState<
    "threads" | "schedules" | "access" | "capabilities"
  >(tasksPanelRequested ? "schedules" : "threads");
  const [threadScope, setThreadScope] = React.useState<ThreadScope>("all");
  const [threadSearch, setThreadSearch] = React.useState("");
  const [threadSearchOpen, setThreadSearchOpen] = React.useState(false);
  const threadSearchId = React.useId();
  const threadSearchToggleRef = React.useRef<HTMLButtonElement>(null);
  /** The Files card's height before its Browser tab made it taller. */
  const splitBeforeBrowser = React.useRef<number | null>(null);
  const [workspaceSplitPercent, setWorkspaceSplitPercent] = React.useState(
    WORKSPACE_SPLIT_DEFAULT,
  );
  const [collapsedPanel, setCollapsedPanel] =
    React.useState<CollapsedPanel>(null);
  const splitContainerRef = React.useRef<HTMLDivElement>(null);
  const threadScrollRootRef = React.useRef<HTMLDivElement>(null);
  const userSelectedThreadRef = React.useRef(false);
  const lastThreadListTopResetKeyRef = React.useRef<string | null>(null);
  const draggingSplitRef = React.useRef(false);
  const workspaceSlug = useWorkspaceSlug();
  // The agent-detail route resolves `/agents/a/<key>` against the shell's
  // fleetAgents, which are keyed by **slug** (see `runtimeAgentToFleetAgent`).
  // `selectedAgent.id` here is the Supabase mirror UUID — it matches no fleet
  // agent and the shell falls back to the first agent (the Leader). Navigate by
  // slug; hide the gear until the runtime agent row has loaded.
  const settingsAgentSlug = selectedAgent?.slug ?? null;
  // Run-access gate, mirroring the agent hub: the `/api/agents` row is
  // authoritative and defaults to runnable while it loads, so the button never
  // flashes disabled on an agent the viewer can chat with. The server rejects
  // the send anyway (403); this keeps the UI from offering a doomed thread.
  const canRunSelectedAgent = selectedAgent?.can_run ?? true;
  const restrictedReason =
    selectedAgent?.run_visibility === "private"
      ? t("Only its owner can start a chat with this agent.")
      : t("You don't have permission to run this agent.");

  React.useEffect(() => {
    setWorkspaceSplitPercent(readStoredWorkspaceSplit());
    setCollapsedPanel(readStoredCollapsedPanel());
  }, []);

  React.useEffect(() => {
    if (tasksPanelRequested) {
      setTab("schedules");
      // A saved collapsed rail must not hide the requested Tasks tab.
      setCollapsedPanel(null);
    }
  }, [tasksPanelRequested, selectedAgentSlug]);

  // Collapse a card to its header only (the sibling fills the rest), or
  // restore the proportional split. Persisted so it survives reloads.
  const setCollapsed = React.useCallback((next: CollapsedPanel) => {
    setCollapsedPanel(next);
    if (typeof window === "undefined") return;
    if (next) {
      window.localStorage.setItem(WORKSPACE_COLLAPSE_STORAGE_KEY, next);
    } else {
      window.localStorage.removeItem(WORKSPACE_COLLAPSE_STORAGE_KEY);
    }
  }, []);

  const startResizeWorkspaceSplit = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    // Dragging always returns to a proportional split.
    if (collapsedPanel) setCollapsed(null);
    draggingSplitRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  // The drag ended where this divider never heard of it (let go outside the
  // window, the capture lost): keep the split as it is now, and stop
  // following the mouse, which would otherwise move it on a mere pass over.
  const abandonWorkspaceSplit = (event?: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSplitRef.current) return;
    draggingSplitRef.current = false;
    if (event?.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    window.localStorage.setItem(WORKSPACE_SPLIT_STORAGE_KEY, String(Math.round(workspaceSplitPercent)));
  };

  const resizeWorkspaceSplit = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSplitRef.current || !splitContainerRef.current) return;
    // No button held: see `abandonWorkspaceSplit`.
    if (event.buttons === 0) return abandonWorkspaceSplit(event);
    const rect = splitContainerRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const next = ((event.clientY - rect.top) / rect.height) * 100;
    // Dragged by hand: this is the height to keep, whichever tab shows.
    splitBeforeBrowser.current = null;
    setWorkspaceSplitPercent(
      Math.min(WORKSPACE_SPLIT_MAX, Math.max(WORKSPACE_SPLIT_MIN, next)),
    );
  };

  const stopResizeWorkspaceSplit = (event: React.PointerEvent<HTMLDivElement>) => {
    draggingSplitRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (typeof window === "undefined" || !splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const clamped = Math.min(
      WORKSPACE_SPLIT_MAX,
      Math.max(
        WORKSPACE_SPLIT_MIN,
        ((event.clientY - rect.top) / rect.height) * 100,
      ),
    );
    setWorkspaceSplitPercent(clamped);
    window.localStorage.setItem(WORKSPACE_SPLIT_STORAGE_KEY, String(Math.round(clamped)));
  };

  // One-click snap for the workspace/recents split, so users don't have to
  // drag the thin divider to reach an extreme. Persisted like a manual drag.
  const applyWorkspaceSplit = React.useCallback((percent: number) => {
    const clamped = Math.min(
      WORKSPACE_SPLIT_MAX,
      Math.max(WORKSPACE_SPLIT_MIN, percent),
    );
    setWorkspaceSplitPercent(clamped);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        WORKSPACE_SPLIT_STORAGE_KEY,
        String(Math.round(clamped)),
      );
    }
  }, []);

  const scrollThreadsToTop = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      const viewport = threadScrollRootRef.current?.querySelector<HTMLElement>(
        '[data-slot="scroll-area-viewport"]',
      );
      viewport?.scrollTo({ top: 0, behavior: "auto" });
    });
  }, []);

  const handleCreateThread = React.useCallback(() => {
    setThreadScope("all");
    setThreadSearch("");
    setThreadSearchOpen(false);
    onCreateThread();
    scrollThreadsToTop();
  }, [onCreateThread, scrollThreadsToTop]);

  const closeThreadSearch = () => {
    setThreadSearch("");
    setThreadSearchOpen(false);
    threadSearchToggleRef.current?.focus();
  };

  const handleSelectThreadFromList = React.useCallback(
    (id: string) => {
      userSelectedThreadRef.current = true;
      onSelectConversation(id);
    },
    [onSelectConversation],
  );

  const threadsByScope = React.useMemo(
    () => ({
      all: selectedAgentThreads,
      yours: selectedAgentThreads.filter((thread) => !thread.historyReader && thread.isOwner !== false),
      others: selectedAgentThreads.filter((thread) => thread.historyReader || thread.isOwner === false),
      pinned: selectedAgentThreads.filter((thread) => thread.saved && !thread.historyReader && thread.isOwner !== false),
    }),
    [selectedAgentThreads],
  );
  const showThreadFilter = Boolean(selectedAgentSlug) && !disableThreadSharing;
  const activeThreadScope = showThreadFilter ? threadScope : "all";
  const scopedThreads = threadsByScope[activeThreadScope];
  const searchedAgentThreads = React.useMemo(() => {
    const needle = normalizeThreadSearch(threadSearch);
    return needle
      ? scopedThreads.filter((conversation) => matchesThreadSearch(conversation, needle))
      : scopedThreads;
  }, [scopedThreads, threadSearch]);
  const otherChatsEmptyDescription = selectedAgent?.is_owner
    ? selectedAgent.chat_history_shared_at
      ? t("New chats other people start while chat history sharing is on will appear here.")
      : t("Turn on Share chat history in this agent's Access settings to see new chats other people start.")
    : t("Other people's chats with this agent will appear here when shared with you.");

  React.useEffect(() => {
    if (tab !== "threads") return;
    if (!selectedAgentSlug || !selectedConversationId) return;
    if (selectedAgentThreads.length === 0) return;

    const resetKey = `${selectedAgentSlug}:${selectedConversationId}`;
    if (lastThreadListTopResetKeyRef.current === resetKey) return;
    lastThreadListTopResetKeyRef.current = resetKey;

    if (userSelectedThreadRef.current) {
      userSelectedThreadRef.current = false;
      return;
    }

    scrollThreadsToTop();
  }, [
    scrollThreadsToTop,
    selectedAgentSlug,
    selectedAgentThreads.length,
    selectedConversationId,
    tab,
  ]);

  const selectedThread = React.useMemo(() => {
    if (!selectedConversationId) return null;
    return (
      selectedAgentThreads.find(
        (conversation) => conversation.id === selectedConversationId,
      ) ?? null
    );
  }, [selectedAgentThreads, selectedConversationId]);
  // Start each agent's list with all chats; selecting a row keeps the filter.
  React.useEffect(() => {
    setThreadScope("all");
  }, [selectedAgentSlug]);
  const shareableThread =
    !disableThreadSharing &&
    selectedThread &&
    selectedThread.persisted &&
    selectedThread.isOwner !== false &&
    !selectedThread.id.startsWith("cv_agent_")
      ? selectedThread
      : null;
  React.useEffect(() => {
    if (tab === "access" && !shareableThread) setTab("threads");
  }, [shareableThread, tab]);
  const updateSelectedShareState = React.useCallback(
    (count: number) => {
      const targetId = shareableThread?.id;
      if (!targetId) return;
      const nextIsShared = count > 0;
      setConversations((prev) => {
        let changed = false;
        const next = prev.map((conversation) => {
          if (conversation.id !== targetId) return conversation;
          if (conversation.isShared === nextIsShared) return conversation;
          changed = true;
          return { ...conversation, isShared: nextIsShared };
        });
        return changed ? next : prev;
      });
    },
    [setConversations, shareableThread?.id],
  );
  const bottomSplitPercent = 100 - workspaceSplitPercent;
  const workspaceCollapsed = collapsedPanel === "workspace";

  // Two more tabs beside Files in the same card:
  //   - Browser: the agent's own browser, live (chat-browser-tab.tsx), in the
  //     cloud and on a person's own computer alike. For an agent that has
  //     one, which is one holding the `browser_*` tools.
  //   - Terminal: a shell in this agent's own sandbox (chat-terminal-tab.tsx),
  //     on a person's own computer only (a local edition). For an agent that
  //     drives a coding tool in its shell (Claude Code Cody, Codex Ada): the
  //     ones a person works beside at a command line. Any other agent's chat
  //     is not a place people expect a shell.
  const localAgent = isLocalEdition() ? selectedAgent : null;
  const terminalAgent = localAgent && drivesCodingCli(localAgent) ? localAgent : null;
  const browserAgent =
    selectedAgent && (selectedAgent.tool_names ?? []).some((name) => name.startsWith("browser_")) ? selectedAgent : null;
  const browserAvailable = Boolean(browserAgent);
  const [pickedTab, setFilesTabState] = React.useState<FilesTab>("files");
  const [fileLayout, setFileLayout] = React.useState<"grid" | "tree">("grid");
  const [terminalRestart, setTerminalRestart] = React.useState(0);
  React.useEffect(() => {
    // The tab last looked at, in this window: neither belongs to one chat.
    if (lastFilesTab !== "files") setFilesTabState(lastFilesTab);
  }, []);
  // The tab picked stays picked from chat to chat; an agent that has no
  // browser, or no terminal, shows its files in the meantime.
  const filesTab: FilesTab =
    (pickedTab === "browser" && !browserAvailable) || (pickedTab === "terminal" && !terminalAgent) ? "files" : pickedTab;
  const setFilesTab = React.useCallback((tab: FilesTab) => {
    lastFilesTab = tab;
    setFilesTabState(tab);
  }, []);
  const showsBrowser = filesTab === "browser";
  const showsTerminal = filesTab === "terminal";
  const showsWideTab = showsBrowser || showsTerminal;
  // A card that has a Browser or Terminal tab keeps one width for all three
  // tabs, Files too, so switching tabs never moves the panel's edge.
  const hasWideTab = browserAvailable || Boolean(terminalAgent);
  React.useEffect(() => {
    onWideCard?.(hasWideTab);
  }, [onWideCard, hasWideTab]);
  // Taller while one of them shows, and back to the height it had after.
  // Not saved: the saved height is the one set by hand.
  React.useEffect(() => {
    if (showsWideTab) {
      setWorkspaceSplitPercent((current) => {
        if (current >= BROWSER_SPLIT) return current;
        splitBeforeBrowser.current = current;
        return BROWSER_SPLIT;
      });
    } else if (splitBeforeBrowser.current !== null) {
      const before = splitBeforeBrowser.current;
      splitBeforeBrowser.current = null;
      setWorkspaceSplitPercent(before);
    }
  }, [showsWideTab]);
  // Control-`, as in an editor: to the terminal, and back to the tab it came from.
  const tabBeforeTerminal = React.useRef<FilesTab>("files");
  const canOpenTerminal = Boolean(terminalAgent);
  React.useEffect(() => {
    if (!canOpenTerminal) return;
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.metaKey || event.altKey || event.key !== "`") return;
      const panel = splitContainerRef.current;
      // The copy of this panel that is on screen answers (a narrow window has a second one, in a sheet).
      if (!panel || panel.offsetParent === null) return;
      event.preventDefault();
      if (filesTab === "terminal" && collapsedPanel !== "workspace") {
        setFilesTab(tabBeforeTerminal.current === "browser" && !browserAvailable ? "files" : tabBeforeTerminal.current);
        return;
      }
      if (filesTab !== "terminal") tabBeforeTerminal.current = filesTab;
      setFilesTab("terminal");
      if (collapsedPanel === "workspace") setCollapsed(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `setCollapsed` is made anew on every render; it reads nothing that changes here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canOpenTerminal, filesTab, collapsedPanel, browserAvailable, setFilesTab]);
  // The card an agent posts when it needs the person's hands asks whether a
  // Browser tab for that agent can be seen (browser/agent-browsing.ts): this
  // copy of the panel says, while it has one.
  const browserAgentSlug = browserAgent?.slug ?? null;
  React.useEffect(() => {
    if (!browserAgentSlug) return;
    return registerAgentBrowserTab(browserAgentSlug, () => {
      const panel = splitContainerRef.current;
      return Boolean(panel && panel.offsetParent !== null);
    });
  }, [browserAgentSlug]);
  // The agent started using its browser in the chat beside this card: show it
  // (browser/agent-browsing.ts). Once per reply, so going back to Files stays.
  React.useEffect(() => {
    if (!browserAvailable) return;
    const show = () => {
      const panel = splitContainerRef.current;
      // The copy of this panel that is on screen answers (a narrow window has a second one, in a sheet).
      if (!panel || panel.offsetParent === null) return;
      setFilesTab("browser");
      if (collapsedPanel === "workspace") setCollapsed(null);
    };
    window.addEventListener(AGENT_BROWSING_EVENT, show);
    return () => window.removeEventListener(AGENT_BROWSING_EVENT, show);
    // `setCollapsed` is made anew on every render; it reads nothing that changes here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserAvailable, collapsedPanel, setFilesTab]);
  const bottomCollapsed = collapsedPanel === "bottom";
  // Collapsed card → header-only (`auto`); its sibling fills the rest.
  const gridTemplateRows = workspaceCollapsed
    ? "auto 10px minmax(0, 1fr)"
    : bottomCollapsed
      ? "minmax(0, 1fr) 10px auto"
      : `${workspaceSplitPercent}fr 10px ${bottomSplitPercent}fr`;

  return (
    <div
      ref={splitContainerRef}
      className={cn(
        "grid min-h-0",
        floating ? "h-full" : "hidden h-full @2xl:grid",
      )}
      style={{ gridTemplateRows }}
    >
      <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border bg-card">
        <div className="@container flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
          {browserAvailable || terminalAgent ? (
            <div role="tablist" className="-ms-1.5 flex min-w-0 items-center gap-0.5">
              {(
                [
                  ["files", Folder, t("Files"), true],
                  ["browser", Globe, t("Browser"), browserAvailable],
                  ["terminal", SquareTerminal, t("Terminal"), Boolean(terminalAgent)],
                ] as const
              ).map(([tab, Icon, label, offered]) =>
                offered ? (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={filesTab === tab}
                    aria-label={label}
                    title={label}
                    onClick={() => {
                      setFilesTab(tab);
                      if (workspaceCollapsed) setCollapsed(null);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider transition-colors",
                      filesTab === tab
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    {/* A narrow card has room for one name: the tab that shows. A wide one names all three. */}
                    <span className={cn("truncate", filesTab === tab ? undefined : "hidden @[17rem]:inline")}>
                      {label}
                    </span>
                  </button>
                ) : null,
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("Files")}
              </span>
            </div>
          )}
          <div className="flex shrink-0 items-center gap-0.5">
          {showsTerminal && !workspaceCollapsed ? (
            <button
              type="button"
              aria-label={t("Start a new shell")}
              title={t("Start a new shell")}
              onClick={() => setTerminalRestart((count) => count + 1)}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label={workspaceCollapsed ? t("Expand panel") : t("Collapse panel")}
            title={workspaceCollapsed ? t("Expand panel") : t("Collapse panel")}
            onClick={() => setCollapsed(workspaceCollapsed ? null : "workspace")}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            {workspaceCollapsed ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronUp className="size-3.5" />
            )}
          </button>
          </div>
        </div>
        {browserAgent ? (
          <ChatBrowserTab
            // One agent's browser: another agent's chat shows its own.
            key={browserAgent.slug}
            active={showsBrowser && !workspaceCollapsed}
            hidden={!showsBrowser || workspaceCollapsed}
            agentSlug={browserAgent.slug}
            threadId={workspaceThreadId ?? null}
          />
        ) : null}
        {showsTerminal && !workspaceCollapsed && terminalAgent ? (
          <ChatTerminalTab
            // A shell belongs to one agent: another agent's chat gets its own.
            key={terminalAgent.slug}
            agentSlug={terminalAgent.slug}
            threadId={workspaceThreadId ?? null}
            restart={terminalRestart}
          />
        ) : null}
        {workspaceCollapsed || showsWideTab ? null : (
          <WorkspaceTreePanel
            key={JSON.stringify([workspaceSlug, selectedAgentSlug, workspaceThreadId, selectedThread?.historyReader])}
            layout={fileLayout}
            onLayoutChange={setFileLayout}
            agentSlug={selectedAgentSlug}
            threadId={workspaceThreadId}
            noThreadScope={selectedThread?.historyReader === true}
            // Shared-with-me thread: scope the file tree to the OWNER's folder.
            // The runtime keys a thread's workspace off the owner's identity
            // (`users/<owner-segment>/workspace/<threadId>/...`), so we scope by
            // the owner — NOT the sharer. They coincide today (sharing is
            // owner-only) but `ownerUserId`/`ownerEmail` are the correct fields
            // and match the file-preview resolver. Own threads pass nothing →
            // own auth.
            // A chat read under "Share chat history" is not a share: it opens
            // what was said, never the person's folder, so it scopes nothing.
            ownerUserId={
              selectedThread && selectedThread.isOwner === false && !selectedThread.historyReader
                ? selectedThread.ownerUserId ?? null
                : null
            }
            ownerEmail={
              selectedThread && selectedThread.isOwner === false && !selectedThread.historyReader
                ? selectedThread.ownerEmail ?? null
                : null
            }
          />
        )}
      </aside>

      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("Resize files panel")}
        aria-valuenow={Math.round(workspaceSplitPercent)}
        aria-valuemin={WORKSPACE_SPLIT_MIN}
        aria-valuemax={WORKSPACE_SPLIT_MAX}
        className="group relative z-10 flex cursor-row-resize touch-none items-center justify-center"
        onPointerDown={startResizeWorkspaceSplit}
        onPointerMove={resizeWorkspaceSplit}
        onPointerUp={stopResizeWorkspaceSplit}
        onPointerCancel={stopResizeWorkspaceSplit}
        onLostPointerCapture={() => abandonWorkspaceSplit()}
        onDoubleClick={() => applyWorkspaceSplit(WORKSPACE_SPLIT_DEFAULT)}
      >
        {/* Double-click the bar resets to the default 50/50 split. One-click
            max/restore lives on each card header below. */}
        <span className="h-0.5 w-10 rounded-full bg-border/80 transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary/50 group-active:bg-primary/50" />
      </div>

      <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border bg-card">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-2 py-1.5">
          <div className="inline-flex items-center gap-0.5 rounded-md bg-muted/40 p-0.5">
            <ChatLeftTabButton
              active={tab === "threads"}
              icon={<ThreadIcon className="size-4" />}
              label={t("Recents")}
              onClick={() => setTab("threads")}
            />
            {disableSchedules ? null : (
              <ChatLeftTabButton
                active={tab === "schedules"}
                icon={<CalendarClock className="size-4" />}
                label={t("Tasks")}
                onClick={() => setTab("schedules")}
              />
            )}
            {shareableThread ? (
              <ChatLeftTabButton
                active={tab === "access"}
                icon={<ShareIcon className="size-4" />}
                label={
                  shareableThread.isShared ? t("Manage sharing") : t("Share")
                }
                onClick={() => setTab("access")}
              />
            ) : null}
            <ChatLeftTabButton
              active={tab === "capabilities"}
              icon={<ToolsIcon className="size-4" />}
              label={t("Capabilities")}
              onClick={() => setTab("capabilities")}
            />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {settingsAgentSlug && !disableAgentSettings ? (
              <button
                type="button"
                aria-label={t("Open agent settings")}
                title={t("Open agent settings")}
                onClick={() =>
                  updateShellUrl(buildAgentDetailUrl(workspaceSlug, settingsAgentSlug))
                }
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                <Settings className="size-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              aria-label={bottomCollapsed ? t("Expand panel") : t("Collapse panel")}
              title={bottomCollapsed ? t("Expand panel") : t("Collapse panel")}
              onClick={() => setCollapsed(bottomCollapsed ? null : "bottom")}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              {bottomCollapsed ? (
                <ChevronUp className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          </div>
        </div>
        {bottomCollapsed ? null : (
          <>
        {tab === "threads" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between gap-1 px-2 py-2">
              {showThreadFilter ? (
                <ChatRailFilter<ThreadScope>
                  label={t("Filter chats")}
                  value={activeThreadScope}
                  options={[
                    { value: "all", label: t("All"), count: threadsByScope.all.length },
                    { value: "yours", label: t("Your chats"), count: threadsByScope.yours.length },
                    { value: "others", label: t("Others' chats"), count: threadsByScope.others.length },
                    ...(!disableThreadPin ? [{ value: "pinned" as const, label: t("Pinned"), count: threadsByScope.pinned.length }] : []),
                  ]}
                  onValueChange={(value) => {
                    setThreadScope(value);
                    scrollThreadsToTop();
                  }}
                />
              ) : (
                <span className="px-2 text-[11px] text-muted-foreground">{t("Recents")}</span>
              )}
              <div className="flex shrink-0 items-center gap-0.5">
                {selectedAgentSlug && activeThreadScope !== "others" && (
                  <MarkAllThreadsReadButton key={selectedAgentSlug} agentSlug={selectedAgentSlug} />
                )}
                <Button
                  ref={threadSearchToggleRef}
                  size="icon-sm"
                  variant="ghost"
                  aria-label={threadSearchOpen ? t("Close search") : t("Search threads by title or ID")}
                  title={threadSearchOpen ? t("Close search") : t("Search threads by title or ID")}
                  aria-expanded={threadSearchOpen}
                  aria-controls={threadSearchOpen ? threadSearchId : undefined}
                  onClick={() => {
                    if (threadSearchOpen) closeThreadSearch();
                    else setThreadSearchOpen(true);
                  }}
                  className="rounded-md text-muted-foreground hover:text-foreground"
                >
                  {threadSearchOpen ? <X className="size-3.5" /> : <Search className="size-3.5" />}
                </Button>
                <Button
                  size="icon-sm"
                  className="ms-1 rounded-md"
                  aria-label={t("New thread")}
                  disabled={!selectedAgentSlug || !canRunSelectedAgent}
                  title={canRunSelectedAgent ? t("New thread") : restrictedReason}
                  onClick={handleCreateThread}
                >
                  <SquarePen className="size-3.5" />
                </Button>
              </div>
            </div>
            {threadSearchOpen && (
              <div className="shrink-0 px-2 pb-2">
                <Input
                  id={threadSearchId}
                  aria-label={t("Search threads by title or ID")}
                  autoFocus
                  value={threadSearch}
                  onChange={(event) => setThreadSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") return;
                    event.preventDefault();
                    event.stopPropagation();
                    closeThreadSearch();
                  }}
                  placeholder={t("Search by title or ID")}
                  className="h-8 rounded-md bg-muted/40 text-[12px] shadow-none focus-visible:bg-background"
                />
              </div>
            )}
            <div ref={threadScrollRootRef} className="min-h-0 flex-1 bg-card">
              {/* Reserve the track and paint only the center of the draggable thumb. */}
              <ScrollArea
                className="h-full pe-2.5 [&_[data-slot=scroll-area-thumb]]:bg-clip-content [&_[data-slot=scroll-area-thumb]]:px-0.5"
              >
                {scopedThreads.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
                    <div className="flex size-10 items-center justify-center rounded-full bg-sidebar-primary/10 text-sidebar-primary">
                      {selectedAgentSlug ? (
                        <ThreadIcon className="size-5" />
                      ) : (
                        <AgentIcon className="size-5" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-medium">
                        {activeThreadScope === "others"
                          ? t("No other chats yet")
                          : activeThreadScope === "pinned"
                            ? t("No pinned chats yet")
                            : selectedAgentSlug
                              ? t("No threads yet")
                              : t("Pick an agent")}
                      </div>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {activeThreadScope === "others"
                          ? otherChatsEmptyDescription
                          : activeThreadScope === "pinned"
                            ? t("Pin a chat from its menu to find it here.")
                            : selectedAgentSlug
                              ? canRunSelectedAgent
                                ? t(
                                    "Start a new thread to begin chatting. Each thread keeps its own memory.",
                                  )
                                : restrictedReason
                              : t("Choose an agent from the left sidebar to see its threads.")}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="pb-2 ps-1.5 pe-0.5">
                    <ChatThreadList
                      codingAgent={drivesCodingCli(selectedAgent)}
                      threads={searchedAgentThreads}
                      selectedConversationId={selectedConversationId}
                      deletingId={deletingId}
                      onSelectConversation={handleSelectThreadFromList}
                      onDeleteThread={onDeleteThread}
                      onTogglePin={onTogglePin}
                      disablePin={disableThreadPin}
                      onRenameThread={onRenameThread}
                      onLeaveThread={onLeaveThread}
                    />
                    {searchedAgentThreads.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                        <Search className="size-4 text-muted-foreground" />
                        <p className="text-xs font-medium">{t("No matching threads")}</p>
                        <p className="max-w-48 text-[11px] leading-relaxed text-muted-foreground">
                          {t("Search by title or thread ID. Copy a thread's ID from its menu.")}
                        </p>
                      </div>
                    ) : null}
                  </div>
                )}
                {sessionsHasMore && (
                  <div className="px-2.5 pb-2 pt-2">
                    {/*
                      Shown only when this agent has threads older than the
                      ones loaded (`useAgentOlderSessions`); each press loads
                      the next 100 of this agent's threads.
                    */}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={sessionsLoadingOlder}
                      onClick={loadOlderSessions}
                      className="h-7 w-full justify-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {sessionsLoadingOlder ? (
                        <Loader2
                          className="size-3 shrink-0 animate-spin"
                          aria-hidden
                        />
                      ) : (
                        <ChevronDown
                          className="size-3 shrink-0"
                          aria-hidden
                        />
                      )}
                      {sessionsLoadingOlder
                        ? t("Loading…")
                        : t("Show older threads")}
                    </Button>
                  </div>
                )}
              </ScrollArea>
            </div>
          </div>
        ) : tab === "schedules" && !disableSchedules ? (
          <ChatSchedulesPanel
            agentSlug={selectedAgentSlug}
            canRunAgent={canRunSelectedAgent}
            onNavigate={onTaskSetup}
          />
        ) : tab === "access" && shareableThread ? (
          <ShareThreadAccessPanel
            conversation={shareableThread}
            onShareCountChange={updateSelectedShareState}
          />
        ) : (
          <ChatCapabilitiesPanel agent={selectedAgent} />
        )}
          </>
        )}
      </aside>
    </div>
  );
}

function ChatLeftTabButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-6 items-center justify-center rounded-[5px] transition-colors",
        active
          ? "bg-background text-foreground shadow-xs ring-1 ring-border/60"
          : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
      )}
    >
      {icon}
    </button>
  );
}

function ChatCapabilitiesPanel({ agent }: { agent: RuntimeAgentRow | null }) {
  const { locale, t } = useLocale();
  const toolItems = React.useMemo(() => {
    if (!agent) return [];
    return [
      ...(agent.mcp_client_ids ?? []).map((id) => ({
        id,
        kind: "MCP",
      })),
      ...(agent.tool_names ?? []).filter((id) => !isRetiredToolId(id)).map((id) => ({
        id,
        kind: "Tool",
      })),
    ];
  }, [agent]);
  const skillItems = React.useMemo(
    () => agent?.skill_names ?? [],
    [agent],
  );

  if (!agent) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <ToolsIcon className="size-5" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-medium">{t("Pick an agent")}</div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t("Select an agent to see its current tools and skills.")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-3 p-3">
        <div className="rounded-lg border bg-background p-3">
          <div className="text-xs font-medium">{agent.name}</div>
          {/* The model is the one line of agent config worth changing without
              leaving the chat — swapping tools or the prompt belongs on the
              agent page, but "run this on a cheaper/stronger model" is a
              mid-conversation decision. Read-only for a borrowed agent, unless
              you're an owner/admin, who may change any agent's model. */}
          <div
            className="mt-1 -ml-1 text-[11px] text-muted-foreground"
            title={agent.model ?? undefined}
          >
            <AgentModelPicker
              agent={{
                slug: agent.slug,
                model: agent.model ?? null,
                canChangeModel: agent.can_edit === true || agent.can_change_model === true,
              }}
              fallback={t("Agent computer agent")}
            />
          </div>
        </div>

        <ChatInstructionsSection agentSlug={agent.slug} fallback={agent.instructions ?? null} />

        <ChatCapabilitySection
          title={t("Tools · {count}", { count: toolItems.length })}
          icon={<ToolsIcon className="size-3.5" />}
          empty={t("No optional tools connected.")}
        >
          {toolItems.map((item) => {
            if (item.kind === "MCP") return (
              <ChatCapabilityPill key={`mcp:${item.id}`} label={formatCapabilityName(item.id)} meta="MCP" />
            );
            const tool = { id: item.id, ...toolDisplayCopy(item.id, locale) };
            return <ToolDetails key={`tool:${item.id}`} tool={tool} trigger={
              <button type="button" aria-label={t("View details for {name}", { name: tool.label })}
                className="max-w-full rounded-md border bg-background px-2 py-1 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {tool.label}
              </button>
            } />;
          })}
        </ChatCapabilitySection>

        <ChatCapabilitySection
          title={t("Skills · {count}", { count: skillItems.length })}
          icon={<SkillsIcon className="size-3.5" />}
          empty={t("No skills attached.")}
        >
          {skillItems.map((id) => (
            <ChatCapabilityPill
              key={id}
              label={formatCapabilityName(id)}
              meta={t("Skill")}
            />
          ))}
        </ChatCapabilitySection>
      </div>
    </ScrollArea>
  );
}

function ChatInstructionsSection({
  agentSlug,
  fallback,
}: {
  agentSlug: string;
  /** The list row's copy, when it has one (a PATCH echo does; slim rows don't). */
  fallback: string | null;
}) {
  const t = useT();
  // The prompt is not in the slim agent list — it rides the per-agent read.
  const { agent: detail } = useAgentDetail(agentSlug);
  const instructions = detail?.instructions ?? fallback ?? "";
  // Collapsed by default so the panel stays compact and Tools / Skills stay
  // visible without scrolling. Click the header to reveal the full prompt.
  // We pre-compute char count from the raw string (not the trimmed one) so
  // the header reflects what's actually stored on the agent.
  const trimmed = instructions.trim();
  const charCount = instructions.length;
  const [expanded, setExpanded] = React.useState(false);
  const hasInstructions = trimmed.length > 0;
  return (
    <section className="rounded-lg border bg-background">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 border-b px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-muted/40"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <FileText className="size-3.5 shrink-0" />
        <span className="shrink-0">
          {hasInstructions
            ? t("Instructions · {count}", { count: formatCharCount(charCount) })
            : t("Instructions")}
        </span>
        <span
          className={cn(
            "ml-auto shrink-0 text-[10px] text-muted-foreground transition-transform",
            expanded && "rotate-90",
          )}
          aria-hidden
        >
          ▸
        </span>
      </button>
      <div className="p-2">
        {!hasInstructions ? (
          <p className="px-1 py-2 text-[11px] text-muted-foreground">
            {t("No instructions set.")}
          </p>
        ) : expanded ? (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
            {trimmed}
          </pre>
        ) : (
          <p className="line-clamp-3 px-1 py-1 text-[11px] leading-relaxed text-muted-foreground">
            {trimmed}
          </p>
        )}
      </div>
    </section>
  );
}

// Renders the instructions length the same way GitHub renders file sizes:
// short numbers verbatim, longer ones as `1.2k` so the header pill stays
// narrow even when the agent has a long system prompt.
function formatCharCount(count: number): string {
  if (count < 1000) return String(count);
  const k = count / 1000;
  return `${k >= 10 ? Math.round(k) : k.toFixed(1)}k`;
}

function ChatCapabilitySection({
  title,
  icon,
  empty,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  empty: string;
  children: React.ReactNode;
}) {
  const items = React.Children.toArray(children);
  return (
    <section className="rounded-lg border bg-background">
      <div className="flex items-center gap-1.5 border-b px-3 py-2 text-xs font-medium">
        {icon}
        {title}
      </div>
      <div className="space-y-1 p-2">
        {items.length > 0 ? (
          items
        ) : (
          <p className="px-1 py-2 text-[11px] text-muted-foreground">{empty}</p>
        )}
      </div>
    </section>
  );
}

async function copyThreadId(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
  } catch (error) {
    console.error("Failed to copy thread id:", error);
  }
}

function normalizeThreadSearch(value: string): string {
  return value.trim().toLowerCase();
}

function matchesThreadSearch(
  conversation: ChatConversation,
  normalizedNeedle: string,
): boolean {
  const id = conversation.id.toLowerCase();
  const compactId = id.replace(/-/g, "");
  const compactNeedle = normalizedNeedle.replace(/-/g, "");
  return (
    conversation.title.toLowerCase().includes(normalizedNeedle) ||
    // Another person's chat is found by who started it, too.
    Boolean(conversation.historyStartedByName?.toLowerCase().includes(normalizedNeedle)) ||
    id.includes(normalizedNeedle) ||
    id.slice(0, 8).includes(normalizedNeedle) ||
    compactId.includes(compactNeedle)
  );
}

function ChatCapabilityPill({ label, meta }: { label: string; meta: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted/70">
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
        {meta}
      </span>
    </div>
  );
}

function ChatThreadList({
  codingAgent,
  threads,
  selectedConversationId,
  deletingId,
  onSelectConversation,
  onDeleteThread,
  onTogglePin,
  disablePin = false,
  onRenameThread,
  onShareThread,
  onLeaveThread,
}: {
  codingAgent: boolean;
  threads: ChatConversation[];
  selectedConversationId?: string;
  deletingId: string | null;
  onSelectConversation: (id: string) => void;
  onDeleteThread: (c: ChatConversation) => void;
  onTogglePin: (c: ChatConversation) => void;
  /** When true, the pin/unpin overflow action is hidden (embed view). */
  disablePin?: boolean;
  onRenameThread?: (c: ChatConversation, nextTitle: string) => void;
  onShareThread?: (c: ChatConversation) => void;
  onLeaveThread?: (c: ChatConversation) => void;
}) {
  const { locale, t } = useLocale();
  const today = useLocalToday();
  const formatDate = React.useMemo(
    () => threadListDateFormatter(locale, today, t),
    [locale, today, t],
  );
  // The Mac app: a dev server a chat's work left running is marked on that chat.
  const servers = useChatServers();
  const rows = React.useMemo(
    () => sortThreadsByRecency(threads).map((conversation) => {
      const date = formatDate(threadActivityDate(conversation));
      const section = date?.section ?? (conversation.persisted ? t("Other") : null);
      return { conversation, date, section };
    }),
    [threads, formatDate, t],
  );
  return (
    <ul className="space-y-px">
      {rows.map(({ conversation, date, section }, index) => {
        // Channel-mirror threads (Lark etc.) have no owner and no share
        // grant — every mutator is server-rejected, so don't offer any.
        const isChannel = Boolean(conversation.channelPlatform);
        // Read-only rows: no share grant to leave, nothing to change.
        const isReadOnly = isChannel || conversation.historyReader === true;
        const isOwner = !isReadOnly && conversation.isOwner !== false;
        return (
          <li key={conversation.id}>
            {section && section !== rows[index - 1]?.section && (
              <h3 className={cn(
                "flex items-center gap-2 px-2.5 pb-1 text-[11px] leading-4 font-semibold text-muted-foreground",
                index === 0 ? "pt-1" : "pt-3",
              )}>
                {section}
                <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
              </h3>
            )}
            <ChatConversationRow
              codingAgent={codingAgent}
              conversation={conversation}
              servers={servers.get(conversation.id.toLowerCase())}
              date={date}
              active={conversation.id === selectedConversationId}
              deleting={deletingId === conversation.id}
              onSelect={() => onSelectConversation(conversation.id)}
              onDelete={isOwner ? () => onDeleteThread(conversation) : undefined}
              onTogglePin={
                isOwner && !disablePin
                  ? () => onTogglePin(conversation)
                  : undefined
              }
              onRename={
                isOwner && onRenameThread
                  ? (nextTitle) => onRenameThread(conversation, nextTitle)
                  : undefined
              }
              onShare={
                isOwner && onShareThread
                  ? () => onShareThread(conversation)
                  : undefined
              }
              onLeave={
                !isReadOnly && !isOwner && onLeaveThread
                  ? () => onLeaveThread(conversation)
                  : undefined
              }
            />
          </li>
        );
      })}
    </ul>
  );
}

export function ChatConversationRow({
  codingAgent = false,
  conversation,
  servers,
  date,
  active,
  deleting = false,
  onSelect,
  onDelete,
  onTogglePin,
  onRename,
  onShare,
  onLeave,
}: {
  codingAgent?: boolean;
  conversation: ChatConversation;
  /** Dev servers this chat's work left running (the Mac app; chat-thread-servers.tsx). */
  servers?: PreviewProgram[];
  date: ThreadListDate | null;
  active: boolean;
  deleting?: boolean;
  onSelect: () => void;
  onDelete?: () => void;
  onTogglePin?: () => void;
  onRename?: (nextTitle: string) => void;
  onShare?: () => void;
  onLeave?: () => void;
}) {
  const t = useT();
  const { streamingConversationIds, cancelStream, waitingSessions, runtimeAgents } = useChatConversations();
  const waitingSlug = waitingSessions?.[conversation.id];
  const selectButtonRef = React.useRef<HTMLButtonElement>(null);
  const [isRenaming, setIsRenaming] = React.useState(false);
  const [renameValue, setRenameValue] = React.useState(conversation.title);
  // Escape unmounts the input, and Chrome fires blur on a removed focused
  // element: without this, that blur would save the name Escape discarded.
  const renameCancelledRef = React.useRef(false);
  const startRename = React.useCallback(() => {
    renameCancelledRef.current = false;
    setRenameValue(conversation.title);
    setIsRenaming(true);
  }, [conversation.title]);
  const commitRename = React.useCallback(() => {
    setIsRenaming(false);
    if (renameCancelledRef.current) return;
    const next = renameValue.trim();
    if (!next || next === conversation.title) return;
    onRename?.(next);
  }, [conversation.title, onRename, renameValue]);
  // Three signal sources for the "thread is active" dot, ORed together:
  //   1. `streamingConversationIds` — in-browser registry of streams the
  //      current tab started. Only this one drives the cancel button
  //      since cancel must target a stream we own.
  //   2. `serverRunStatus` — projected from `background_agent_runs` by
  //      GET /api/chat/sessions. Catches streams started in another tab,
  //      another device, or by an automated trigger (agent ticket).
  //   3. `conversation.messages.some(status === "streaming")` — last
  //      hydrated/optimistic message still marked streaming. Covers the
  //      brief window before a server poll lands and during stream end.
  const isLiveStreaming = streamingConversationIds.has(conversation.id);
  const hasStreamingMessage = React.useMemo(
    () => conversation.messages.some((m) => m.status === "streaming"),
    [conversation.messages],
  );
  const isServerActive =
    conversation.serverRunStatus === "running" ||
    conversation.serverRunStatus === "queued";
  const showStreamingIndicator =
    isLiveStreaming || isServerActive || hasStreamingMessage;
  const activeIndicatorLabel =
    conversation.serverRunStatus === "queued" ? t("Queued…") : t("Streaming…");
  const canCancel = isLiveStreaming;
  const hasMenu = Boolean(
    onDelete || onTogglePin || onRename || onShare || onLeave || conversation.persisted,
  );
  const channelPlatform = conversation.channelPlatform ?? null;
  const historyReader = conversation.historyReader === true;
  const historyPerson = conversation.historyStartedByName?.trim() || t("A member");
  const isViewer = !channelPlatform && !historyReader && conversation.isOwner === false;
  const isSharedOut =
    !channelPlatform && conversation.isOwner !== false && conversation.isShared === true;
  const sharedByLabel =
    conversation.sharedByName?.trim() ||
    conversation.sharedByEmail?.trim() ||
    null;
  const sharedWithYouLabel = sharedByLabel
    ? t("Shared by {name}", { name: sharedByLabel })
    : t("Shared");
  const unreadDot = conversation.unread && !showStreamingIndicator;
  if (isRenaming) {
    return (
      <div className="px-2.5 py-2">
        <Input
          autoFocus
          aria-label={t("Rename thread")}
          value={renameValue}
          maxLength={200}
          onChange={(event) => setRenameValue(event.target.value)}
          onBlur={commitRename}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            if (event.key === "Escape") {
              renameCancelledRef.current = true;
              setIsRenaming(false);
            } else {
              event.currentTarget.blur();
            }
            window.requestAnimationFrame(() => selectButtonRef.current?.focus());
          }}
          className="h-8 text-sm"
        />
      </div>
    );
  }
  const menu =
    hasMenu ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("Thread actions")}
              title={t("Thread actions")}
              disabled={deleting}
              className={cn(
                "rounded-md text-muted-foreground hover:text-foreground",
                !active &&
                  "opacity-0 group-hover/thread:opacity-100 group-focus-within/thread:opacity-100 data-[popup-open]:opacity-100 pointer-coarse:opacity-100",
              )}
            />
          }
        >
          {deleting ? (
            <CircleDashed className="size-3.5 animate-spin" />
          ) : (
            <MoreHorizontal className="size-4" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          {onTogglePin && (
            <DropdownMenuItem onClick={onTogglePin}>
              <PinIcon className="mr-2 size-3.5" />
              {conversation.saved ? t("Unpin") : t("Pin")}
            </DropdownMenuItem>
          )}
          {onRename && (
            <DropdownMenuItem onClick={startRename}>
              <Pencil className="mr-2 size-3.5" />
              {t("Rename")}
            </DropdownMenuItem>
          )}
          {onShare && conversation.persisted && (
            <DropdownMenuItem onClick={onShare}>
              <ShareIcon className="mr-2 size-4" />
              {t("Share")}
            </DropdownMenuItem>
          )}
          {conversation.persisted && (
            <DropdownMenuItem onClick={() => void copyThreadId(conversation.id)}>
              <Copy className="mr-2 size-3.5" />
              {t("Copy thread ID")}
            </DropdownMenuItem>
          )}
          {onLeave && (
            <DropdownMenuItem
              onClick={onLeave}
              className="text-destructive focus:text-destructive"
            >
              <LogOut className="mr-2 size-3.5" />
              {t("Leave thread")}
            </DropdownMenuItem>
          )}
          {onDelete && (
            <DropdownMenuItem
              onClick={onDelete}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="mr-2 size-3.5" />
              {t("Delete")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;
  const timestamp = date ? (
    <time dateTime={date.iso} title={date.fullLabel} className="tabular-nums">{date.label}</time>
  ) : conversation.persisted ? conversation.updatedAt : null;
  const icons: React.ReactNode[] = [];
  const details: React.ReactNode[] = [];
  if (conversation.accessDenied) {
    // A thread the caller was linked to but never granted: say so here too,
    // so the row matches the notice the thread pane shows instead of a composer.
    details.push(
      <span
        key="no-access"
        className="inline-flex shrink-0 items-center gap-1"
        title={t("This conversation isn't shared with you")}
      >
        <Lock className="size-3" aria-hidden="true" />
        {t("No access")}
      </span>,
    );
  } else if (!conversation.persisted) {
    details.push(
      <span key="draft" className="shrink-0">
        {t("draft")}
      </span>,
    );
  }
  if (conversation.saved) {
    icons.push(
      <PinIcon
        key="pinned"
        className="size-3 shrink-0"
        role="img"
        aria-hidden={false}
        aria-label={t("Pinned")}
      />,
    );
  }
  if (channelPlatform) {
    details.push(
      <span
        key="channel"
        className="shrink-0"
        title={t("This conversation happens on {platform}", {
          platform: channelPlatformLabel(channelPlatform),
        })}
      >
        {channelPlatformLabel(channelPlatform)}
      </span>,
    );
  }
  if (conversation.origin !== "native") {
    details.push(
      <span key="origin" className="shrink-0">
        {conversation.origin}
      </span>,
    );
  }
  if (conversation.delegation?.mode === "workflow_delegation") {
    details.push(
      <span
        key="training"
        className="inline-flex shrink-0 items-center gap-1"
        title={
          conversation.delegation.target_agent_slugs.length > 0
            ? t("Training thread · delegating to {slugs}", {
                slugs: conversation.delegation.target_agent_slugs
                  .map((slug) => `@${slug}`)
                  .join(", "),
              })
            : t("Training thread")
        }
      >
        <GraduationCap className="size-3" aria-hidden="true" />
        {t("Training")}
      </span>,
    );
  }
  if (isSharedOut) {
    icons.push(
      <ShareIcon
        key="shared-out"
        className="size-3 shrink-0"
        role="img"
        aria-hidden={false}
        aria-label={t("Shared with agent computer members")}
      />,
    );
  }
  if (historyReader) {
    details.push(
      <span
        key="history"
        className="inline-flex min-w-0 items-center gap-1"
        title={t("{name}'s chat. Read-only.", { name: historyPerson })}
      >
        <Eye className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{historyPerson}</span>
      </span>,
    );
  }
  if (isViewer) {
    details.push(
      <span
        key="shared-with-you"
        className="min-w-0 truncate"
        title={
          sharedByLabel
            ? t("Shared by {name}", { name: sharedByLabel })
            : t("Shared with you")
        }
      >
        {sharedWithYouLabel}
      </span>,
    );
  }
  if (conversation.needsApproval) {
    icons.push(
      <ShieldAlert
        key="approval"
        className="size-3 shrink-0 text-amber-600 dark:text-amber-300"
        role="img"
        aria-hidden={false}
        aria-label={t("approval")}
      />,
    );
  }
  if (showStreamingIndicator) {
    const replyLabel =
      conversation.serverRunStatus === "queued" ? t("Queued") : t("Replying");
    details.push(
      <span
        key="reply"
        className="inline-flex shrink-0 items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300"
        title={activeIndicatorLabel}
      >
        <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
        {replyLabel}
      </span>,
    );
  } else if (waitingSlug && !conversation.needsApproval && !conversation.accessDenied) {
    const agent = runtimeAgents.find((row) => row.slug === waitingSlug);
    details.push(
      <ProcessWaitLabel
        key="process-wait"
        toolNames={agent?.tool_names}
        className="rounded-full bg-sky-500/10 px-1.5 py-px text-sky-700 dark:text-sky-300"
      />,
    );
  }
  if (servers && servers.length > 0 && !conversation.accessDenied) {
    details.push(<ChatThreadServers key="servers" servers={servers} />);
  }
  // The row, not the button in it, carries the selected and hover backgrounds
  // and the selected bar: a coding chat has a line under the button (its
  // folder, repository and PRs, which hold links and so can't sit inside a
  // button), and that line belongs to the same card.
  return (
    <div className={cn(
      "group/thread relative [content-visibility:auto] [contain-intrinsic-size:auto_56px]",
      listRowToneClassName(active),
      active && "before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-[var(--button-primary-end)]",
      deleting && "pointer-events-none opacity-60",
    )}>
      <button
        ref={selectButtonRef}
        type="button"
        disabled={deleting}
        aria-current={active ? "true" : undefined}
        onClick={onSelect}
        className={listCardClassName({
          tone: "plain",
          className: "cursor-pointer gap-0.5 px-2.5 py-1.5 focus-visible:ring-inset",
        })}
      >
        <span
          className={cn(
            listCardTitleClassName(conversation.unread),
            "w-full text-foreground [overflow-wrap:anywhere]",
            !conversation.unread && !active && "font-normal",
          )}
          title={conversation.title}
        >
          {unreadDot && (
            <span
              role="img"
              aria-label={t("Unread reply")}
              title={t("Unread reply")}
              className="me-1.5 inline-block size-1.5 rounded-full bg-unread align-[0.12em]"
            />
          )}
          {conversation.title}
        </span>
        <span className={cn(
          LIST_CARD_META_CLASS,
          "min-h-5 flex-wrap gap-y-0.5",
          (hasMenu || canCancel) && "pe-6",
          hasMenu && canCancel && "pe-12",
        )}>
          {timestamp}
          {icons}
          {timestamp && details.length > 0 && (
            <span aria-hidden="true" className="text-muted-foreground/60">·</span>
          )}
          {details}
        </span>
      </button>
      {codingAgent && !conversation.accessDenied && !conversation.channelPlatform && (
        <CodingThreadDetails key={conversation.id} thread={conversation} />
      )}
      <div className="absolute end-1 bottom-1 flex items-center gap-0.5">
        {canCancel && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("Stop this run")}
            title={t("Stop this run")}
            disabled={deleting}
            onClick={() => cancelStream(conversation.id)}
            className="rounded-md text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
          >
            <Square className="size-2.5 fill-current" aria-hidden="true" />
          </Button>
        )}
        {menu}
      </div>
    </div>
  );
}
