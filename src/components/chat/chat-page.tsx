"use client";

import { Loader2, PanelRight, Trash2 } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";

import {
  AddAsTestContext,
  TestEditor,
  type ConversationTestDraft,
} from "@/components/agents/evals/test-editor";
import { buildAgentDetailUrl, updateShellUrl } from "@/components/shell/navigation";
import { useChatConversations } from "@/components/chat/context";
import { ChatAgentHub } from "@/components/chat/chat-agent-hub";
import { ChatConversationDetail } from "@/components/chat/chat-conversation-detail";
import { ChatPanelSkeleton } from "@/components/chat/chat-composer-ui";
import { useAgentDetail } from "@/components/agents/use-agent-detail";
import { ChatLeftPanel } from "@/components/chat/chat-left-panel";
import { WorkspaceFileRefProvider } from "@/components/chat/workspace-file-ref-context";
import { ChatMapPage } from "@/components/chat/chat-map-page";
import { SharedChatReadView } from "@/components/chat/shared-chat-read-view";
import { useSharedAgentChats } from "@/components/chat/use-shared-agent-chats";
import { ProjectChats } from "@/components/projects/project-chats";
import { FeedPage } from "@/components/feed/feed-page";
import { newThreadId } from "@/components/chat/chat-start-helpers";
import { useToggleThreadPin } from "@/components/chat/use-toggle-thread-pin";
import { TaskBoardPage, TaskDetailPage } from "@/components/tasks/task-board-page";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { resolveWorkspaceThreadId } from "@/lib/chat/workspace-thread-id";
import type {
  ChatConversation,
  ChatSubview,
} from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useT } from "@/lib/i18n";
import { readStoredSize, writeStoredSize } from "@/lib/stored-size";
import { cn } from "@/lib/utils";

/** How wide the side panel opens when its Files card has a Browser or Terminal tab. */
const WIDE_PANEL_WIDTH = 560;
/** The narrowest the side panel may be dragged, and its width until it is. */
const SIDE_PANEL_MIN_WIDTH = 240;
/** The side panel's width as last left, kept in this browser so a reload opens it there. */
const SIDE_PANEL_WIDTH_KEY = "agent-os-chat-side-panel-width";
/** The width last dragged to while the Files card had a Browser or Terminal tab. */
const SIDE_PANEL_WIDE_WIDTH_KEY = "agent-os-chat-side-panel-wide-width";

/** How wide the side panel may be dragged, for every agent: up to three fifths of the window, the chat keeps the rest. */
function sidePanelMaxWidth(): number {
  const floor = 520;
  if (typeof window === "undefined") return floor;
  return Math.max(floor, Math.round(window.innerWidth * 0.6));
}

/**
 * How wide a Files card with a Browser or Terminal tab opens the panel at
 * least: the width last dragged to beside such a card, or a width a page can
 * be read at until then. So one narrowed by hand stays narrowed, a reload too.
 */
function wideCardMinWidth(): number {
  const max = sidePanelMaxWidth();
  return readStoredSize(SIDE_PANEL_WIDE_WIDTH_KEY, SIDE_PANEL_MIN_WIDTH, max) ?? Math.min(WIDE_PANEL_WIDTH, max);
}

export function ChatPage({
  subview,
  selectedConversationId,
  selectedAgentSlug: selectedAgentSlugParam,
  onSelectConversation,
  onThreadStarted,
  showConversationSwitcher,
  mobileHeaderActions,
  desktopHeaderActions,
  taskTicketId,
  feedChannelId,
  onSelectFeedChannel,
  disableAgentSettings,
  disableThreadSharing,
  disableThreadPin,
  disableSchedules,
}: {
  subview: ChatSubview;
  selectedConversationId: string | null;
  selectedAgentSlug: string | null;
  onSelectConversation: (id: string | null) => void;
  /**
   * When the agent hub starts a new thread, called with its id INSTEAD of the
   * shell-URL navigation. The embed passes this to keep the transition inside
   * the iframe (client-side selection). Omitted in the app → URL nav.
   */
  onThreadStarted?: (threadId: string) => void;
  showConversationSwitcher: boolean;
  /** Shell-owned slot; embeds keep their drawer trigger inside the chat. */
  mobileHeaderActions?: HTMLElement | null;
  /** Beside Search in the shell header when the inline agent panel cannot fit. */
  desktopHeaderActions?: HTMLElement | null;
  taskTicketId?: string | null;
  /** `/hq/groups/<id>` — the open feed group when `subview` is "feed". */
  feedChannelId?: string | null;
  onSelectFeedChannel?: (channelId: string) => void;
  /**
   * Hide the agent-settings gear in the thread panel. The gear navigates the
   * shell (`updateShellUrl(buildAgentDetailUrl(...))`), which has no meaning —
   * and would break routing — inside the iframe embed.
   */
  disableAgentSettings?: boolean;
  /**
   * Hide the thread-sharing tab (アクセス) in the thread panel. Its member
   * search lists workspace members by name/email — inside the embed that
   * would leak member addresses to external viewers.
   */
  disableThreadSharing?: boolean;
  /**
   * Hide the pin/unpin action in the thread overflow menu. Pinning is a
   * personal-organization affordance for the full workspace app; the embed
   * (a single fresh thread per visit) has nothing to organize, so it passes
   * this true to keep the menu focused.
   */
  disableThreadPin?: boolean;
  /**
   * Hide the Schedules tab in the thread panel — its rows open the Tasks
   * board and edit workspace Tasks, which the iframe embed has no route to.
   */
  disableSchedules?: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const {
    conversations,
    runtimeAgents,
    runtimeAgentsLoading,
    runtimeReadySlugs,
    setConversations,
  } = useChatConversations();
  const runtimeReadySlugSet = React.useMemo(
    () => new Set(runtimeReadySlugs),
    [runtimeReadySlugs],
  );
  // Defaults to the minimum the resize handler clamps to, so the chat pane
  // gets the most room until the user widens the rail. The ref is the same
  // width, for handlers that run between renders.
  const [sidePanelWidth, setSidePanelWidthState] = React.useState(SIDE_PANEL_MIN_WIDTH);
  const sidePanelWidthRef = React.useRef(SIDE_PANEL_MIN_WIDTH);
  const setSidePanelWidth = React.useCallback((width: number) => {
    sidePanelWidthRef.current = width;
    setSidePanelWidthState(width);
  }, []);
  const wideCardRef = React.useRef(false);
  // The panel's Files card has a Browser or Terminal tab: a page or a shell
  // needs more room than a file tree, so the panel opens at a width a page
  // can be read at (`wideCardMinWidth`). Whichever of the card's tabs shows,
  // Files too: switching tabs keeps the width. Every agent's panel may be
  // dragged as wide, and moving to an agent without those tabs keeps the
  // width it has, a reload too.
  const onWideCard = React.useCallback((wide: boolean) => {
    wideCardRef.current = wide;
    if (!wide) return;
    const width = Math.max(sidePanelWidthRef.current, wideCardMinWidth());
    if (width === sidePanelWidthRef.current) return;
    setSidePanelWidth(width);
    writeStoredSize(SIDE_PANEL_WIDTH_KEY, width);
  }, [setSidePanelWidth]);
  // A reload opens the panel as wide as it was left. Before paint, so it
  // does not open narrow and then jump; and before the card's own effect
  // reports a Browser tab, which then widens from this width, not the default.
  React.useLayoutEffect(() => {
    const stored = readStoredSize(SIDE_PANEL_WIDTH_KEY, SIDE_PANEL_MIN_WIDTH, sidePanelMaxWidth());
    if (stored === null) return;
    setSidePanelWidth(wideCardRef.current ? Math.max(stored, wideCardMinWidth()) : stored);
  }, [setSidePanelWidth]);
  const draggingPanelRef = React.useRef(false);
  const dms = React.useMemo(
    () => conversations.filter((c) => c.kind === "dm"),
    [conversations],
  );
  const groups = React.useMemo(
    () => conversations.filter((c) => c.kind === "group"),
    [conversations],
  );
  const activeList = React.useMemo(
    () => (subview === "group" ? groups : subview === "dm" ? dms : []),
    [dms, groups, subview],
  );

  const selected = React.useMemo(() => {
    if (selectedConversationId) {
      // The conversation's `id` IS the chat_sessions.id, so matching by id
      // is unambiguous. No more dual-id (id vs runtimeSessionId) check
      // because the local-thread → session-id handoff is gone.
      return activeList.find((c) => c.id === selectedConversationId) ?? null;
    }
    if (selectedAgentSlugParam) {
      return (
        activeList.find(
          (conversation) =>
            conversation.runtimeAgentSlug === selectedAgentSlugParam &&
            conversation.id === `cv_agent_${selectedAgentSlugParam}`,
        ) ??
        activeList.find((conversation) => conversation.runtimeAgentSlug === selectedAgentSlugParam) ??
        null
      );
    }
    // Nothing selected: land on an agent placeholder, never on whatever thread
    // happens to sit on top. New threads are prepended, so `activeList[0]` is
    // the last thread started in this tab, and the URL-sync effect below would
    // push it into the address bar as if the user had picked it.
    return (
      activeList.find((conversation) => conversation.id.startsWith("cv_agent_")) ??
      activeList[0] ??
      conversations[0] ??
      null
    );
  }, [conversations, activeList, selectedAgentSlugParam, selectedConversationId]);
  const selectedAgentSlug =
    selected?.threadAgentSlug ??
    selected?.runtimeAgentSlug ??
    selectedAgentSlugParam;
  const selectedAgent = React.useMemo(
    () =>
      selectedAgentSlug
        ? runtimeAgents.find((agent) => agent.slug === selectedAgentSlug) ?? null
        : null,
    [runtimeAgents, selectedAgentSlug],
  );
  // The list row is slim; the profile card rides the agent's own read.
  const { agent: selectedAgentDetail } = useAgentDetail(selectedAgentSlug);
  // The agent's owner, with "Share chat history" on, also sees the chats
  // other people have with it in Recents (read-only `historyReader` rows).
  useSharedAgentChats(selectedAgent, setConversations);
  // CopilotKit only registers agents whose slug is in `runtimeReadySlugs`
  // (published rows that have been mirrored to Supabase + currently
  // healthy in the runtime). `runtimeAgents` may additionally include
  // drafts / archived editor rows that the runtime won't accept, so we
  // have to compare against the ready set, not the editor list.
  //
  // We also have to be careful about the race window during initial
  // load: if we render <CopilotKit agent="mei"> before /api/agents has
  // returned, CopilotKit's own /info fetch may resolve first and throw
  // `useAgent: Agent '<slug>' not found after runtime sync`. So:
  //   - "ready"   → safe to mount CopilotKit
  //   - "missing" → loaded and definitely not in the runtime → fallback
  //   - "pending" → still loading and we don't yet know → render a loader
  const selectedSlug = selected?.runtimeAgentSlug ?? null;
  const selectedRuntimeAgentReady = Boolean(
    selectedSlug && runtimeReadySlugSet.has(selectedSlug),
  );
  const selectedRuntimeAgentMissing = Boolean(
    selectedSlug &&
      !runtimeAgentsLoading &&
      !runtimeReadySlugSet.has(selectedSlug),
  );
  const selectedRuntimeAgentPending = Boolean(
    selectedSlug && !selectedRuntimeAgentReady && !selectedRuntimeAgentMissing,
  );
  const fallbackRuntimeAgent = React.useMemo(() => {
    const isReady = (slug: string | null | undefined) =>
      slug ? runtimeReadySlugSet.has(slug) : false;
    if (isReady(selectedAgentSlugParam)) {
      return runtimeAgents.find((agent) => agent.slug === selectedAgentSlugParam) ?? null;
    }
    return runtimeAgents.find((agent) => isReady(agent.slug)) ?? null;
  }, [runtimeAgents, runtimeReadySlugSet, selectedAgentSlugParam]);
  React.useEffect(() => {
    if (!selectedRuntimeAgentMissing || !selected || !fallbackRuntimeAgent) return;
    // The selected row points to an agent slug that no longer exists in the
    // Copilot runtime (for example after switching/deleting cloned agents).
    // CopilotKit throws during mount in that state, so move selection to a
    // live agent placeholder instead of rendering the stale thread.
    onSelectConversation(`cv_agent_${fallbackRuntimeAgent.slug}`);
  }, [
    fallbackRuntimeAgent,
    onSelectConversation,
    selected,
    selectedRuntimeAgentMissing,
  ]);
  React.useEffect(() => {
    if (!selectedConversationId) return;
    // Synthetic `cv_agent_<slug>` rows are agent placeholders, not threads.
    if (selectedConversationId.startsWith("cv_agent_")) return;
    // Legacy bookmarks land here with the old `cv_thread_<slug>_<uuid>`
    // shape. We can't persist a session under that id (chat_sessions.id is
    // a UUID column), so mint a fresh one and rewrite the URL via the
    // shell's selection callback. The effect re-runs with the new id and
    // falls through to the materialize-placeholder branch below.
    if (selectedConversationId.startsWith("cv_thread_")) {
      onSelectConversation(newThreadId());
      return;
    }
    const slug = selectedAgentSlugParam;
    if (!slug) return;
    setConversations((prev) => {
      if (prev.some((conversation) => conversation.id === selectedConversationId)) {
        return prev;
      }
      // The URL points at a thread id we don't have a row for — deep link,
      // back-nav into a dropped local thread, or a fresh Start-chat URL
      // racing the setConversations commit. Materialize a local placeholder
      // off the selected agent so the detail panel mounts. If this id is
      // actually a persisted session, useChatSessions will overwrite this
      // row in place via mergePersistedChatSessions.
      const base =
        prev.find(
          (conversation) =>
            conversation.runtimeAgentSlug === slug &&
            conversation.id === `cv_agent_${slug}`,
        ) ?? prev.find((conversation) => conversation.runtimeAgentSlug === slug);
      if (!base) return prev;
      const threadNumber =
        prev.filter(
          (conversation) =>
            (conversation.threadAgentSlug ?? conversation.runtimeAgentSlug) === slug &&
            conversation.id !== `cv_agent_${slug}`,
        ).length + 1;
      const thread: ChatConversation = {
        ...base,
        id: selectedConversationId,
        title: threadNumber === 1 ? "New chat" : `New chat ${threadNumber}`,
        preview: "No messages yet.",
        updatedAt: "now",
        unread: false,
        mention: false,
        needsApproval: false,
        saved: false,
        messages: [],
        persisted: false,
        // Nothing in this row came from the server — it was reconstructed
        // from the URL alone. The hydration hook probes these (and only
        // these) against the session API, which is what tells a pasted link
        // the caller can't open apart from a thread they simply haven't
        // sent into yet.
        fromDeepLink: true,
        runtimeAgentSlug: slug,
        threadAgentSlug: slug,
        // Locally-minted threads always belong to the current user
        // until they're persisted; the merge layer will overwrite this
        // with the server value once the first send creates a session
        // row that someone else might have already shared with us.
        isOwner: true,
        isShared: false,
      };
      return [thread, ...prev];
    });
  }, [
    onSelectConversation,
    selectedAgentSlugParam,
    selectedConversationId,
    setConversations,
  ]);
  // Real, session-backed threads only. The synthetic `cv_agent_<slug>` row
  // (the agent's "default" placeholder) is intentionally excluded here so the
  // rail only lists actual chat sessions. The base row still lives in the
  // global Direct messages sidebar as the per-agent entry point.
  const selectedAgentThreads = React.useMemo(
    () =>
      selectedAgentSlug
        ? conversations.filter(
            (conversation) =>
              (conversation.threadAgentSlug ?? conversation.runtimeAgentSlug) === selectedAgentSlug &&
              conversation.id !== `cv_agent_${selectedAgentSlug}`,
          )
        : [],
    [conversations, selectedAgentSlug],
  );

  const workspaceThreadId = React.useMemo(() => {
    // Another person's chat read under "Share chat history" opens what was
    // said, not the files they keep in that chat's folder.
    if (selected?.historyReader) return undefined;
    const fromUrl = resolveWorkspaceThreadId(selectedConversationId);
    if (fromUrl) return fromUrl;
    return resolveWorkspaceThreadId(selected?.id);
  }, [selected?.historyReader, selected?.id, selectedConversationId]);

  const createThreadForSelectedAgent = React.useCallback(() => {
    if (!selectedAgentSlug) return;
    // Viewer can't run this agent (e.g. private, owned by someone else): the
    // server rejects the first send, so don't mint a doomed local thread. The
    // panel disables its button; this covers every other invocation path.
    if (selectedAgent && selectedAgent.can_run === false) return;
    const base =
      conversations.find(
        (conversation) =>
          conversation.runtimeAgentSlug === selectedAgentSlug &&
          conversation.id === `cv_agent_${selectedAgentSlug}`,
      ) ??
      conversations.find((conversation) => conversation.runtimeAgentSlug === selectedAgentSlug);
    if (!base) return;
    const id = newThreadId();
    const threadNumber =
      conversations.filter(
        (conversation) =>
          (conversation.threadAgentSlug ?? conversation.runtimeAgentSlug) === selectedAgentSlug &&
          conversation.id !== `cv_agent_${selectedAgentSlug}`,
      ).length + 1;
    const thread: ChatConversation = {
      ...base,
      id,
      title: threadNumber === 1 ? "New chat" : `New chat ${threadNumber}`,
      preview: "No messages yet.",
      updatedAt: "now",
      unread: false,
      mention: false,
      needsApproval: false,
      saved: false,
      messages: [],
      persisted: false,
      fromDeepLink: false,
      runtimeAgentSlug: selectedAgentSlug,
      threadAgentSlug: selectedAgentSlug,
      isOwner: true,
      isShared: false,
    };
    setConversations((prev) => [thread, ...prev]);
    onSelectConversation(thread.id);
  }, [conversations, onSelectConversation, selectedAgent, selectedAgentSlug, setConversations]);

  // Flipped to true by ChatConversationDetail after the first successful
  // POST /api/chat for this thread. Until then the row is local-only:
  // useChatMessageHydration skips it, the delete handler doesn't fire a
  // DELETE, and toggling the pin keeps the flag local.
  const markConversationPersisted = React.useCallback(
    (id: string) => {
      setConversations((prev) =>
        prev.map((conversation) =>
          conversation.id === id && !conversation.persisted
            ? { ...conversation, persisted: true }
            : conversation,
        ),
      );
    },
    [setConversations],
  );

  // Track which thread the user is currently deleting so we can disable the
  // row + show a spinner. We don't keep individual booleans per id — there's
  // never more than one delete in flight from this UI surface.
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [threadToDelete, setThreadToDelete] = React.useState<ChatConversation | null>(null);
  const searchParams = useSearchParams();
  const [testDraft, setTestDraft] = React.useState<(ConversationTestDraft & { agentSlug: string }) | null>(null);
  const addAsTest = !disableAgentSettings && selectedAgent?.can_edit === true && selectedAgentSlug && selected && !selected.id.startsWith("cv_agent_")
    ? (draft: Omit<ConversationTestDraft, "threadId">) => setTestDraft({ ...draft, threadId: selected.id, agentSlug: selectedAgentSlug })
    : null;
  const tasksPanelRequested = !disableSchedules && searchParams?.get("panel") === "tasks";
  const inlinePanelRef = React.useRef<HTMLDivElement>(null);
  const [inlinePanelVisible, setInlinePanelVisible] = React.useState(false);
  const [threadPanelOpen, setThreadPanelOpen] = React.useState(false);
  React.useEffect(() => {
    const panel = inlinePanelRef.current;
    if (!panel) return;
    // Header portals sit outside the chat's container query. Observe the actual
    // rail so their visibility follows it, including sidebar resizing and zoom.
    const syncPanelVisibility = () => {
      const visible = panel.getClientRects().length > 0;
      setInlinePanelVisible(visible);
      if (visible) setThreadPanelOpen(false);
    };
    syncPanelVisibility();
    const observer = new ResizeObserver(syncPanelVisibility);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [subview, showConversationSwitcher]);
  React.useEffect(() => {
    // A visible rail already shows tasks; don't activate a modal backdrop too.
    if (tasksPanelRequested && inlinePanelRef.current) {
      setThreadPanelOpen(inlinePanelRef.current.getClientRects().length === 0);
    }
  }, [tasksPanelRequested, selectedAgentSlug]);
  // Optimistic pin toggle with rollback; shared with the sidebar Pinned list.
  const togglePin = useToggleThreadPin();
  // User-driven rename from the sidebar thread menu. Mirrors `togglePin`:
  // optimistically flip local state, fire PATCH, roll back on failure.
  // Local-only threads (no session row yet) update the title in memory
  // only — and note that the first send still derives `chat_sessions.title`
  // from the user message slice, so renaming before the first send is
  // best-effort.
  const renameThread = React.useCallback(
    async (conversation: ChatConversation, nextTitle: string) => {
      // Rename is owner-only (server-side PATCH returns 403 for
      // viewers); the sidebar already hides the menu item, but bail
      // out cheaply here too.
      if (conversation.isOwner === false) return;
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      if (trimmed === conversation.title) return;
      const previousTitle = conversation.title;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversation.id ? { ...c, title: trimmed } : c,
        ),
      );
      if (!conversation.persisted) return;
      try {
        const res = await apiFetch(
          `/api/chat/sessions/${encodeURIComponent(conversation.id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: trimmed }),
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `rename failed: ${res.status}`);
        }
      } catch (err) {
        console.error("[chat] rename thread failed", err);
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversation.id ? { ...c, title: previousTitle } : c,
          ),
        );
        globalThis.alert?.(
          `Couldn't rename thread: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [apiFetch, setConversations],
  );
  const deleteThread = React.useCallback(
    async (conversation: ChatConversation) => {
      if (!conversation.runtimeAgentSlug) {
        setThreadToDelete(null);
        return;
      }
      // Delete is owner-only. Viewers can use the share dialog (or the
      // "Leave thread" affordance) to drop access without touching the
      // owner's session row.
      if (conversation.isOwner === false) {
        setThreadToDelete(null);
        return;
      }
      // Local-only thread (never sent into) — just drop it from state. No
      // runtime row to clean up because no session was ever created.
      const isLocalOnly = !conversation.persisted;
      const wasSelected = selectedConversationId === conversation.id;
      const fallback =
        conversations.find(
          (c) =>
            c.id !== conversation.id &&
            (c.threadAgentSlug ?? c.runtimeAgentSlug) === conversation.runtimeAgentSlug &&
            c.id !== `cv_agent_${conversation.runtimeAgentSlug}`,
        ) ?? null;
      const fallbackId = fallback?.id ?? null;
      setDeletingId(conversation.id);
      try {
        if (!isLocalOnly) {
          const res = await apiFetch(
            `/api/chat/sessions/${encodeURIComponent(conversation.id)}`,
            { method: "DELETE" },
          );
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(text || `delete failed: ${res.status}`);
          }
        }
        setConversations((prev) => prev.filter((c) => c.id !== conversation.id));
        if (wasSelected) onSelectConversation(fallbackId);
        setThreadToDelete(null);
      } catch (err) {
        console.error("[chat] delete thread failed", err);
        globalThis.alert?.(
          `Couldn't delete thread: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setDeletingId(null);
      }
    },
    [apiFetch, conversations, onSelectConversation, selectedConversationId, setConversations],
  );

  // Viewer-side counterpart to `deleteThread`: revokes the caller's
  // own grant from `chat_session_shares` so the thread drops off
  // their sidebar without affecting other members or the owner's
  // session row. The server's `/shares/me` alias resolves to the
  // calling user so we don't have to thread the user id through the UI.
  const leaveThread = React.useCallback(
    async (conversation: ChatConversation) => {
      // Nobody shared a chat read under "Share chat history": no grant to leave.
      if (conversation.isOwner !== false || conversation.historyReader) return;
      const wasSelected = selectedConversationId === conversation.id;
      const fallback =
        conversations.find(
          (c) =>
            c.id !== conversation.id &&
            (c.threadAgentSlug ?? c.runtimeAgentSlug) === conversation.runtimeAgentSlug &&
            c.id !== `cv_agent_${conversation.runtimeAgentSlug}`,
        ) ?? null;
      const fallbackId = fallback?.id ?? null;
      setDeletingId(conversation.id);
      try {
        const res = await apiFetch(
          `/api/chat/sessions/${encodeURIComponent(conversation.id)}/shares/me`,
          { method: "DELETE" },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(text || `leave failed: ${res.status}`);
        }
        setConversations((prev) => prev.filter((c) => c.id !== conversation.id));
        if (wasSelected) onSelectConversation(fallbackId);
        setThreadToDelete(null);
      } catch (err) {
        console.error("[chat] leave thread failed", err);
        globalThis.alert?.(
          `Couldn't leave thread: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        setDeletingId(null);
      }
    },
    [apiFetch, conversations, onSelectConversation, selectedConversationId, setConversations],
  );

  React.useEffect(() => {
    if (subview === "new-chat" || subview === "tasks" || subview === "feed" || subview === "project-chats") return;
    if (!selected) return;
    // Never auto-push a synthetic agent-card (`cv_agent_<slug>`) selection into
    // the URL. An agent landing is already expressed as `?agent=<slug>`, and
    // pushing the card as a `?thread=` triggers the cv_agent normalization that
    // strips it back to `?agent=`. When no thread is explicitly selected,
    // `selected` falls back to the first agent card — and during a
    // start-chat → thread navigation, the shell's selection state lags the URL
    // by a render, so this effect would otherwise fire in that gap and clobber
    // the real thread the URL was just pointed at.
    if (selectedConversationId === null && selected.id.startsWith("cv_agent_")) {
      return;
    }
    if (selectedConversationId !== selected.id) {
      onSelectConversation(selected.id);
    }
    // Only sync when the derived selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, subview]);

  if (subview === "project-chats") return <ProjectChats />;

  if (subview === "new-chat") {
    return <ChatMapPage />;
  }

  if (subview === "feed") {
    return (
      <FeedPage
        channelId={feedChannelId ?? null}
        onSelectChannel={(nextChannelId) => onSelectFeedChannel?.(nextChannelId)}
      />
    );
  }

  if (subview === "tasks") {
    if (taskTicketId) {
      return <TaskDetailPage ticketId={taskTicketId} />;
    }
    return <TaskBoardPage />;
  }

  const startResizeSidePanel = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    draggingPanelRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const resizeSidePanel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingPanelRef.current) return;
    // No button held: the drag ended where this divider never heard of it
    // (let go outside the window, the capture lost). Stop here, or the panel
    // follows the mouse as it merely passes over the divider.
    if (event.buttons === 0) return stopResizeSidePanel(event);
    const next = Math.round(window.innerWidth - event.clientX - 24);
    setSidePanelWidth(Math.min(sidePanelMaxWidth(), Math.max(SIDE_PANEL_MIN_WIDTH, next)));
  };

  // Let go: keep the width for the next visit, and, beside a Browser or
  // Terminal tab, as the width such a card opens at.
  const saveDraggedSidePanelWidth = () => {
    const width = sidePanelWidthRef.current;
    writeStoredSize(SIDE_PANEL_WIDTH_KEY, width);
    if (wideCardRef.current) writeStoredSize(SIDE_PANEL_WIDE_WIDTH_KEY, width);
  };

  const stopResizeSidePanel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingPanelRef.current) saveDraggedSidePanelWidth();
    draggingPanelRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const showsAgentHub =
    Boolean(selected?.id.startsWith("cv_agent_")) &&
    !selectedRuntimeAgentMissing &&
    !selectedRuntimeAgentPending;

  return (
    <AddAsTestContext.Provider value={addAsTest}>
    <WorkspaceFileRefProvider
      agentSlug={selectedAgentSlug ?? undefined}
      threadId={workspaceThreadId ?? undefined}
      ownerEmail={selected?.ownerEmail ?? undefined}
    >
    {/* Phones drop the pane's padding so a thread runs edge to edge. The agent
        hub draws its own bordered card, so it keeps the inset there — flush, it
        would sit against the header and the screen edges. */}
    <div className={cn(
      "@container/agent relative flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden p-2 max-md:gap-0 @2xl:p-1.5",
      !showsAgentHub && "max-md:p-0",
    )}>
      {showConversationSwitcher ? (
        <Sheet open={threadPanelOpen} onOpenChange={setThreadPanelOpen}>
          {mobileHeaderActions && !inlinePanelVisible && createPortal(
            <SheetTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0"
                  aria-label={t("Open thread panel")}
                  title={t("Open thread panel")}
                />
              }
            >
              <PanelRight className="size-5" />
            </SheetTrigger>,
            mobileHeaderActions,
          )}
          {desktopHeaderActions && !inlinePanelVisible && createPortal(
            <SheetTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("Open thread panel")}
                  title={t("Open thread panel")}
                />
              }
            >
              <PanelRight className="size-4" />
            </SheetTrigger>,
            desktopHeaderActions,
          )}
          {(!mobileHeaderActions || !desktopHeaderActions) && (
            <div className={cn(
              "flex shrink-0 justify-end @2xl:hidden",
              mobileHeaderActions && "max-md:hidden",
              desktopHeaderActions && "md:hidden",
            )}>
              {/* Embeds have no shell header; reserve a row instead of covering content. */}
              <SheetTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("Open thread panel")}
                    title={t("Open thread panel")}
                  />
                }
              >
                <PanelRight className="size-4" />
              </SheetTrigger>
            </div>
          )}
          <SheetContent side="right" className="w-[min(86vw,340px)] gap-0 p-0">
            <SheetHeader className="border-b px-3 py-3">
              <SheetTitle className="text-sm">{t("Agent panel")}</SheetTitle>
              <SheetDescription className="text-xs">
                {t("Files, recent threads, tasks, and capabilities for this agent.")}
              </SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-hidden p-3">
              <ChatLeftPanel
                selectedAgentSlug={selectedAgentSlug ?? undefined}
                selectedAgent={selectedAgent}
                selectedAgentThreads={selectedAgentThreads}
                selectedConversationId={
                  selectedConversationId ?? selected?.id ?? undefined
                }
                workspaceThreadId={workspaceThreadId}
                deletingId={deletingId}
                onSelectConversation={(id) => {
                  onSelectConversation(id);
                  setThreadPanelOpen(false);
                }}
                onCreateThread={() => {
                  createThreadForSelectedAgent();
                  setThreadPanelOpen(false);
                }}
                onTaskSetup={() => setThreadPanelOpen(false)}
                onDeleteThread={setThreadToDelete}
                onTogglePin={togglePin}
                onRenameThread={renameThread}
                onLeaveThread={leaveThread}
                disableAgentSettings={disableAgentSettings}
                disableThreadSharing={disableThreadSharing}
                disableThreadPin={disableThreadPin}
                disableSchedules={disableSchedules}
                floating
              />
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
      <div
        className={cn(
          "grid h-full min-h-0 flex-1 gap-3 overflow-hidden",
          showConversationSwitcher && "@2xl:grid-cols-[minmax(0,1fr)_var(--chat-side-panel-width)]",
        )}
        style={
          showConversationSwitcher
            ? ({ "--chat-side-panel-width": `${sidePanelWidth}px` } as React.CSSProperties)
            : undefined
        }
      >
        <section className={cn(
          "flex h-full min-h-0 flex-col overflow-hidden",
          // The agent hub lays out its own cards (hero, composer) — wrapping
          // them in the panel's card chrome made card-inside-card nesting, so
          // the hub renders directly on the page background. Conversations
          // keep the bordered panel.
          showsAgentHub
            ? undefined
            : "rounded-lg border bg-card max-md:rounded-none max-md:border-0",
        )}>
          {selectedRuntimeAgentMissing ? (
            <div className="flex min-h-[360px] flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {t("This thread belongs to an agent that is no longer available. Select another agent to continue.")}
            </div>
          ) : selectedRuntimeAgentPending ? (
            // We have a selected runtime agent slug but `/api/agents` hasn't
            // returned yet, so we don't know whether the Copilot runtime
            // can mount it. Render a placeholder instead of risking a
            // CopilotKit `useAgent` crash on the unverified slug.
            <ChatPanelSkeleton />
          ) : selected ? (
            selected.id.startsWith("cv_agent_") ? (
              <ChatAgentHub
                key={selected.id}
                agent={selected}
                runtimeAgent={selectedAgent}
                onThreadStarted={onThreadStarted}
                disableAgentSettings={disableAgentSettings}
                disableSchedules={disableSchedules}
              />
            ) : selected.historyReader ? (
              <SharedChatReadView
                key={selected.id}
                conversation={selected}
                agentName={selectedAgent?.name ?? selected.agents[0] ?? selectedAgentSlug ?? ""}
              />
            ) : (
              // An agent needing a per-agent connection (Google, freee, Lark,
              // …) surfaces its status as chips inside the composer row — the
              // thread view derives them from its own conversation row (see
              // AgentConnectionChips in ChatConversationDetail).
              <ChatConversationDetail
                key={selected.id}
                conversation={selected}
                onMarkPersisted={markConversationPersisted}
                disableSchedules={disableSchedules}
                agentProfile={
                  // The profile card is not in the slim agent list — it rides
                  // the per-agent detail read (see useAgentDetail).
                  selectedAgentDetail?.profile_html?.trim()
                    ? {
                        html: selectedAgentDetail.profile_html,
                        name: selectedAgentDetail.name ?? selectedAgent?.name ?? selectedAgentSlug ?? "",
                        // Identity, so the card renders in the agent's own
                        // accent (see AgentProfileFrame).
                        slug: selectedAgentDetail.slug ?? selectedAgentSlug ?? null,
                        templateId: selectedAgentDetail.template_id ?? selectedAgent?.template_id ?? null,
                      }
                    : null
                }
              />
            )
          ) : (
            <div className="flex min-h-[360px] flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {t("Pick a conversation to get started.")}
            </div>
          )}
        </section>
        {showConversationSwitcher && (
          <div ref={inlinePanelRef} className="relative hidden h-full min-h-0 @2xl:block">
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Resize files panel")}
              className="group absolute -left-3 top-0 z-10 hidden h-full w-3 cursor-col-resize touch-none items-center justify-center @2xl:flex"
              onPointerDown={startResizeSidePanel}
              onPointerMove={resizeSidePanel}
              onPointerUp={stopResizeSidePanel}
              onPointerCancel={stopResizeSidePanel}
              onLostPointerCapture={() => {
                if (draggingPanelRef.current) saveDraggedSidePanelWidth();
                draggingPanelRef.current = false;
              }}
            >
              <span className="h-10 w-0.5 rounded-full bg-border/80 transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary/50 group-active:bg-primary/50" />
            </div>
            <ChatLeftPanel
              onWideCard={onWideCard}
              selectedAgentSlug={selectedAgentSlug ?? undefined}
              selectedAgent={selectedAgent}
              selectedAgentThreads={selectedAgentThreads}
              selectedConversationId={
                selectedConversationId ?? selected?.id ?? undefined
              }
              workspaceThreadId={workspaceThreadId}
              deletingId={deletingId}
              onSelectConversation={onSelectConversation}
              onCreateThread={createThreadForSelectedAgent}
              onDeleteThread={setThreadToDelete}
              onTogglePin={togglePin}
              onRenameThread={renameThread}
              onLeaveThread={leaveThread}
              disableAgentSettings={disableAgentSettings}
              disableThreadSharing={disableThreadSharing}
              disableThreadPin={disableThreadPin}
              disableSchedules={disableSchedules}
            />
          </div>
        )}
      </div>
      <Dialog
        open={threadToDelete !== null}
        onOpenChange={(open) => {
          if (!open && deletingId === null) setThreadToDelete(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {threadToDelete
                ? t('Delete "{name}"?', { name: threadToDelete.title })
                : t("Delete")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "This will permanently delete this thread and its messages. This can't be undone.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={deletingId !== null}
              onClick={() => setThreadToDelete(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!threadToDelete || deletingId !== null}
              onClick={() => {
                if (!threadToDelete) return;
                void deleteThread(threadToDelete);
              }}
            >
              {deletingId !== null ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {deletingId !== null ? t("Deleting…") : t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
      {testDraft && (
        <TestEditor key={`${testDraft.agentSlug}:${testDraft.threadId}`}
          agentSlug={testDraft.agentSlug} source={testDraft}
          onClose={() => setTestDraft(null)}
          onSaved={() => {
            setTestDraft(null);
            updateShellUrl(`${buildAgentDetailUrl(workspaceSlug, testDraft.agentSlug)}?tab=tests`);
          }} />
      )}
    </WorkspaceFileRefProvider>
    </AddAsTestContext.Provider>
  );
}

