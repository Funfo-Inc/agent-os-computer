"use client";

import {
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Copy,
  Download,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  LayoutGrid,
  Lock,
  MessageSquare,
  Moon,
  MoreHorizontal,
  RefreshCw,
  SquareArrowOutUpRight,
  Trash2,
  TriangleAlert,
  Users,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import * as React from "react";
import toast from "react-hot-toast";
import { Toaster } from "@/components/ui/toaster";

import { ThreadFileGrid, ThreadFileSortMenu } from "./thread-file-grid";
import { loadWorkspaceFiles, type ThreadFileSort } from "./thread-workspace-files";
import { ownerWorkspaceSegments, sanitizeWorkspaceSegment, pathWithinOwnWorkspace } from "@/lib/api/workspace-file-paths";
import { MemoryIcon } from "@/components/icons/emblems";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { isLocalEdition } from "@/lib/local-edition";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  copyWorkspaceFileContents,
  isTextWorkspaceFile,
} from "@/components/workspace-preview/copy-contents";
import { WorkspaceFilePreviewModal } from "@/components/workspace-preview/modal";
import {
  AGENT_OS_WORKSPACE_HIGHLIGHT_EVENT,
  type WorkspaceHighlightEventDetail,
} from "@/components/chat/workspace-file-ref-context";
import {
  projectSearchHitUrl,
  projectUrl,
} from "@/components/projects/project-paths";
import { updateShellUrl } from "@/components/shell/navigation";
import { useWorkspaceApi, useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { AGENT_OS_WORKSPACE_CHANGED_EVENT } from "@/lib/chat/workspace-events";
import { resolveWorkspaceThreadId } from "@/lib/chat/workspace-thread-id";
import { useT } from "@/lib/i18n";
import { supabaseBrowser, withBrowserAuthUser } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";
import type {
  WorkspaceEntry,
  WorkspaceFileSelection,
} from "@/components/shell/types";

/** Walk `path` and yield every ancestor directory path so we can force
 *  them open. e.g. "users/a/workspace/t/outputs/x.csv" →
 *  ["users", "users/a", "users/a/workspace", "users/a/workspace/t",
 *   "users/a/workspace/t/outputs"]. */
function ancestorPaths(path: string): string[] {
  const out: string[] = [];
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  for (let i = 1; i < parts.length; i += 1) {
    out.push(parts.slice(0, i).join("/"));
  }
  return out;
}

/**
 * Dialog showing the agent's resource-scoped working memory (the per-user
 * "task memory" it keeps across threads — e.g. the Zengin specialist's
 * remembered originator/sender details). Read-only; fetched on open, opened
 * from the brain icon in the workspace panel header.
 */
function WorkingMemoryDialog({
  threadId,
  open,
  onClose,
  apiFetch,
  t,
}: {
  threadId: string;
  open: boolean;
  onClose: () => void;
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  t: ReturnType<typeof useT>;
}) {
  // `loaded:false` doubles as the loading gate — the skeleton shows until a
  // fetch settles, never the empty state (see the loading rules from #288).
  const [state, setState] = React.useState<{ loaded: boolean; memory: string | null }>({
    loaded: false,
    memory: null,
  });

  const load = React.useCallback(
    async (signal?: AbortSignal) => {
      setState((current) => ({ ...current, loaded: false }));
      try {
        const res = await apiFetch(
          `/api/chat/sessions/${encodeURIComponent(threadId)}/memory`,
          { signal },
        );
        const data = (await res.json().catch(() => null)) as
          | { workingMemory?: string | null }
          | null;
        if (signal?.aborted) return;
        setState({ loaded: true, memory: res.ok ? (data?.workingMemory ?? null) : null });
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setState({ loaded: true, memory: null });
      }
    },
    [apiFetch, threadId],
  );

  React.useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [open, load]);

  const memoryText = state.memory?.trim() ?? "";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b pb-3">
          <DialogTitle className="flex items-center gap-2 text-sm font-medium">
            <MemoryIcon className="size-4 text-muted-foreground" />
            {t("Memory")}
          </DialogTitle>
          <DialogDescription>
            {t("What this agent remembers about you — kept across conversations.")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {!state.loaded ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : memoryText ? (
            <pre className="whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 font-mono text-xs leading-relaxed text-foreground/90">
              {memoryText}
            </pre>
          ) : (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {t("No memory saved yet for this user.")}
            </p>
          )}
        </div>
        <DialogFooter className="bg-muted/20 px-4 py-3 sm:justify-between">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="gap-1.5 text-muted-foreground"
            disabled={!state.loaded}
            onClick={() => void load()}
          >
            <RefreshCw className={cn("size-3.5", !state.loaded && "animate-spin")} />
            {t("Refresh")}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WorkspaceTreePanel({
  agentSlug,
  threadId,
  ownerUserId,
  ownerEmail,
  showSiblingThreads,
  noThreadScope = false,
  layout = "tree",
  onLayoutChange,
}: {
  agentSlug?: string;
  layout?: "grid" | "tree";
  onLayoutChange?: (layout: "grid" | "tree") => void;
  /** Active chat session id — only this thread folder stays expanded under workspace. */
  threadId?: string;
  /** Keep other sessions' folders visible (collapsed) instead of "+N hidden". */
  showSiblingThreads?: boolean;
  /**
   * For a shared-with-me thread, the OWNER's identifier. The workspace folder
   * is keyed on the owner (`users/<sanitize(email ?? id)>`), so a viewer must
   * scope the tree to the owner's folder, not their own (which is empty here).
   * Left undefined for owner-viewed threads, where the signed-in user is the
   * owner and we scope to their own auth.
   */
  ownerUserId?: string | null;
  ownerEmail?: string | null;
  /**
   * Scope to no thread at all, even with `?thread=` in the URL: another
   * person's chat read under "Share chat history" opens what was said, not
   * a thread folder (or a thread memory) of the reader's own.
   */
  noThreadScope?: boolean;
}) {
  const t = useT();
  const searchParams = useSearchParams();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const effectiveThreadId = React.useMemo(() => {
    if (noThreadScope) return undefined;
    const fromUrl = resolveWorkspaceThreadId(searchParams.get("thread"));
    if (fromUrl) return fromUrl;
    return resolveWorkspaceThreadId(threadId);
  }, [noThreadScope, searchParams, threadId]);
  const [openFile, setOpenFile] = React.useState<WorkspaceFileSelection | null>(null);
  // Pending right-click "Delete" target. While set, the confirmation dialog
  // is open; `deleting` guards the in-flight request and `deleteError`
  // surfaces a failed delete inside the dialog.
  const [deleteTarget, setDeleteTarget] = React.useState<WorkspaceEntry | null>(
    null,
  );
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  // The per-user working-memory dialog, opened from the header brain icon.
  const [memoryOpen, setMemoryOpen] = React.useState(false);
  const [authUserId, setAuthUserId] = React.useState<string | null>(null);
  const [authEmail, setAuthEmail] = React.useState<string | null>(null);
  // Files in this set get a brief highlight ring + auto scroll into view.
  // Cleared by a timer ~1.5s after each event so the visual flash only
  // lasts long enough to draw the eye.
  const [highlightedPath, setHighlightedPath] = React.useState<string | null>(
    null,
  );
  // Directory paths the user (or a highlight event) wants kept open
  // regardless of the per-node local state. We don't try to keep this
  // 1:1 with what's actually expanded — it just *forces* expansion;
  // node-local state still handles user toggles otherwise.
  const [forceExpanded, setForceExpanded] = React.useState<Set<string>>(
    () => new Set(),
  );

  const fetchCtx = useWorkspaceFetchContext();
  const embedViewer = Boolean(fetchCtx?.getAuthHeaders);
  const [authReady, setAuthReady] = React.useState(false);
  React.useEffect(() => {
    if (embedViewer) return;
    const supabase = supabaseBrowser();
    let active = true;

    withBrowserAuthUser((user) => {
      if (!active) return;
      setAuthUserId(user?.id ?? null);
      setAuthEmail(user?.email ?? null);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setAuthUserId(session?.user?.id ?? null);
      setAuthEmail(session?.user?.email ?? null);
      setAuthReady(true);
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [embedViewer]);

  // Inside the embed iframe the shared `supabaseBrowser()` session is absent (or
  // belongs to a logged-in operator on the same origin), so prefer the identity
  // the host handed us through the fetch context — otherwise fall back to the
  // browser auth (the normal app).
  const viewerUserId = embedViewer ? fetchCtx?.viewerUserId ?? null : authUserId;
  const viewerEmail = embedViewer ? fetchCtx?.viewerEmail ?? null : authEmail;

  const ownUserSegments = React.useMemo(
    () => ownerWorkspaceSegments(viewerUserId ?? "", viewerEmail),
    [viewerUserId, viewerEmail],
  );
  const sharedFolder = Boolean(ownerUserId || ownerEmail);
  const scopeUserId = sharedFolder ? ownerUserId ?? null : viewerUserId;
  const scopeUserEmail = sharedFolder ? ownerEmail ?? null : viewerEmail;
  // The grid holds one thread's files. With no chat open (the agent's own
  // page) there is no thread to show, so the card is the folder tree and
  // offers no switch; the person's choice applies again once a chat opens.
  const offersGrid = Boolean(effectiveThreadId);
  const grid = layout === "grid" && offersGrid;
  const [fileSort, setFileSort] = React.useState<ThreadFileSort>("newest");
  const threadRoots = React.useMemo(() => {
    if (!grid || !effectiveThreadId) return null;
    return [...ownerWorkspaceSegments(scopeUserId ?? "", scopeUserEmail)].map(
      (segment) => `users/${segment}/workspace/${effectiveThreadId}`,
    );
  }, [grid, effectiveThreadId, scopeUserId, scopeUserEmail]);
  const canList = Boolean(agentSlug && (!grid || threadRoots?.length));
  const listing = useQuery({
    queryKey: ["workspace-files", workspaceSlug, viewerUserId, viewerEmail, agentSlug, effectiveThreadId, threadRoots],
    enabled: canList,
    queryFn: ({ signal }) => loadWorkspaceFiles(apiFetch, agentSlug!, threadRoots, signal),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const { data, isFetching: loading, refetch } = listing;
  const error = listing.error?.message;
  const refresh = React.useCallback(() => {
    if (canList) void refetch();
  }, [canList, refetch]);

  React.useEffect(() => {
    window.addEventListener(AGENT_OS_WORKSPACE_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(AGENT_OS_WORKSPACE_CHANGED_EVENT, refresh);
  }, [refresh]);

  // Highlight + auto-expand a specific file when something elsewhere
  // (e.g. an assistant message chip click) asks us to reveal it.
  // We refresh the workspace so the agent's just-written file is visible
  // *before* we try to scroll to it.
  React.useEffect(() => {
    const onHighlight = (ev: Event) => {
      const detail = (ev as CustomEvent<WorkspaceHighlightEventDetail>).detail;
      if (!detail?.path || (detail.agentSlug && detail.agentSlug !== agentSlug)) return;
      // Pre-expand every ancestor so the row is rendered when the node
      // mounts and can scroll itself into view.
      setForceExpanded((prev) => {
        const next = new Set(prev);
        for (const p of ancestorPaths(detail.path)) next.add(p);
        return next;
      });
      setHighlightedPath(detail.path);
      if (grid && !data?.entries?.some((file) => file.path === detail.path)) onLayoutChange?.("tree");
      else refresh();
    };
    window.addEventListener(AGENT_OS_WORKSPACE_HIGHLIGHT_EVENT, onHighlight);
    return () => {
      window.removeEventListener(AGENT_OS_WORKSPACE_HIGHLIGHT_EVENT, onHighlight);
    };
  }, [agentSlug, data?.entries, grid, onLayoutChange, refresh]);

  // We deliberately do NOT auto-dismiss `highlightedPath`. When the
  // chip click opens the preview modal, the tree sits behind it and
  // the bright welcome-pulse fires immediately via CSS. When the user
  // dismisses the modal they need the highlight to still be visible
  // for orientation — otherwise we'd train them to lose track of the
  // file they just inspected. The highlight only moves when a new
  // highlight event arrives.

  // Only the caller's own user workspace is deletable — mirrors the
  // server-side authorization in `/api/workspace/file` so we never surface
  // a Delete action that would just 403.
  const canDeleteEntry = React.useCallback(
    (entry: WorkspaceEntry) => pathWithinOwnWorkspace(entry.path, ownUserSegments),
    [ownUserSegments],
  );

  const requestDelete = React.useCallback((entry: WorkspaceEntry) => {
    setDeleteError(null);
    setDeleteTarget(entry);
  }, []);

  // Right-click "Copy contents" on a text-based file — shared behavior with
  // the preview modal / standalone page (see workspace-preview/copy-contents).
  const handleCopyContents = React.useCallback(
    (entry: WorkspaceEntry) => {
      if (!agentSlug) return;
      copyWorkspaceFileContents({ apiFetch, agentSlug, path: entry.path, t });
    },
    [agentSlug, apiFetch, t],
  );

  // Right-click "Download" on a file — the same `mode=download` bytes the
  // preview modal's Download button serves (`Content-Disposition: attachment`,
  // so the browser saves rather than renders). In the app a plain navigation
  // carries the session cookie; inside the embed only a bearer fetch is
  // authenticated, so there we pull the bytes and hand the browser a blob.
  const handleDownload = React.useCallback(
    (entry: WorkspaceEntry) => {
      if (!agentSlug) return;
      const query = `agent=${encodeURIComponent(agentSlug)}&path=${encodeURIComponent(entry.path)}&mode=download`;
      const filename = entry.displayName ?? entry.name;
      if (!fetchCtx?.getAuthHeaders) {
        triggerDownload(workspaceApiPath(workspaceSlug, `/api/workspace/file?${query}`), filename);
        return;
      }
      void (async () => {
        let objectUrl: string | null = null;
        try {
          const res = await apiFetch(`/api/workspace/file?${query}`, { cache: "no-store" });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          objectUrl = URL.createObjectURL(await res.blob());
          triggerDownload(objectUrl, filename);
        } catch (err) {
          toast.error(
            t("Download failed: {error}", {
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        } finally {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
        }
      })();
    },
    [agentSlug, apiFetch, fetchCtx, t, workspaceSlug],
  );

  const handleConfirmDelete = React.useCallback(async () => {
    if (!agentSlug || !deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await apiFetch(
        `/api/workspace/file?agent=${encodeURIComponent(agentSlug)}&path=${encodeURIComponent(deleteTarget.path)}`,
        { method: "DELETE", cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDeleteError(body.error ?? `failed (${res.status})`);
        return;
      }
      // Close the preview if it was showing the file we just removed.
      setOpenFile((current) =>
        current?.path === deleteTarget.path ? null : current,
      );
      setDeleteTarget(null);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(AGENT_OS_WORKSPACE_CHANGED_EVENT));
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  }, [agentSlug, apiFetch, deleteTarget]);

  const ownFolderLabel = t("Your files");
  const thisConversationLabel = t("This conversation");
  const treeLabels = React.useMemo(
    () =>
      isLocalEdition()
        ? {
            ownFolder: ownFolderLabel,
            thisConversation: thisConversationLabel,
            otherConversation: (id: string) => t("Conversation {id}", { id }),
          }
        : undefined,
    [ownFolderLabel, thisConversationLabel, t],
  );
  const visibleNodes = React.useMemo(
    () => grid ? [] :
      annotateWorkspaceTree(data?.entries ?? [], {
        userId: scopeUserId,
        userEmail: scopeUserEmail,
        threadId: effectiveThreadId,
        showSiblingThreads,
        labels: treeLabels,
      }),
    [grid, scopeUserEmail, scopeUserId, data?.entries, effectiveThreadId, showSiblingThreads, treeLabels],
  );
  const Content = grid ? "div" : ScrollArea;
  const view = !agentSlug ? "no-agent"
    : (loading || (grid && effectiveThreadId && !embedViewer && !authReady)) && !data ? "loading"
    : data?.asleep ? "asleep"
    : data?.restricted || (grid && !threadRoots?.length) ? "restricted"
    : error ? "error"
    : grid ? "grid"
    : !loading && visibleNodes.length === 0 ? "empty"
    : "tree";
  const gridFiles = view === "grid" ? data?.entries ?? [] : [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toaster toastOptions={{ duration: 4000 }} />
      <div className="@container flex items-center gap-1 border-b px-2 py-1.5">
        <div className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">
          {grid ? (
            gridFiles.length > 0 && <ThreadFileSortMenu sort={fileSort} onSortChange={setFileSort} />
          ) : agentSlug ? (
            // The `agents/` prefix is runtime-volume layout, not something
            // the operator picked — the slug alone says whose workspace it is.
            <code className="font-mono">{displayAgentHandle(agentSlug)}/</code>
          ) : (
            t("Pick an agent")
          )}
        </div>
        {onLayoutChange && offersGrid && (
          <div role="group" aria-label={t("File view")} className="me-0.5 flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5">
            {(["grid", "tree"] as const).map((mode) => {
              const label = mode === "grid" ? t("Grid") : t("Folder tree");
              const Icon = mode === "grid" ? LayoutGrid : FolderTree;
              return (
                <button key={mode} type="button" aria-label={label} title={label} aria-pressed={layout === mode}
                  onClick={() => onLayoutChange(mode)}
                  className="flex h-5 cursor-pointer items-center gap-1 rounded-[5px] px-1.5 text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-ring aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs">
                  <Icon className="size-3.5" aria-hidden />
                  <span className="hidden @min-[26rem]:inline">{mode === "grid" ? label : t("Tree")}</span>
                </button>
              );
            })}
          </div>
        )}
        {agentSlug && effectiveThreadId ? (
          <Button
            size="sm"
            variant="ghost"
            className="size-6 p-0 text-muted-foreground"
            aria-label={t("Memory")}
            title={t("Memory")}
            onClick={() => setMemoryOpen(true)}
          >
            <MemoryIcon className="size-3.5" />
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className="size-6 p-0 text-muted-foreground"
          aria-label={t("Refresh")}
          title={t("Refresh")}
          disabled={!canList || loading}
          onClick={refresh}
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </Button>
      </div>
      <Content className="min-h-0 flex-1">
        {view === "no-agent" ? (
          <p className="px-4 py-8 text-center text-[11px] text-muted-foreground">
            {t("No agent selected.")}
          </p>
        ) : view === "loading" ? (
          <p className="px-4 py-8 text-center text-[11px] text-muted-foreground">
            {t("Loading...")}
          </p>
        ) : view === "asleep" ? (
          <div className="flex items-start justify-center gap-2 px-4 py-8 text-[11px] text-muted-foreground">
            <Moon className="mt-0.5 size-3.5 shrink-0" />
            <span>{t("Workspace files appear once the agent computer is awake.")}</span>
          </div>
        ) : view === "restricted" ? (
          <div className="flex items-start justify-center gap-2 px-4 py-8 text-[11px] text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            <span>{t("Files aren't available for this agent.")}</span>
          </div>
        ) : view === "error" ? (
          <p className="px-4 py-8 text-center text-[11px] text-rose-600 dark:text-rose-400">
            {error}
          </p>
        ) : view === "grid" ? (
          <ThreadFileGrid
            agentSlug={agentSlug!}
            files={gridFiles}
            highlightedPath={highlightedPath}
            onOpen={setOpenFile}
            sort={fileSort}
          />
        ) : view === "empty" ? (
          <p className="px-4 py-8 text-center text-[11px] text-muted-foreground">
            {t("Empty — your agent hasn't saved anything here yet.")}
          </p>
        ) : (
          <ul key={effectiveThreadId ?? "no-thread"} className="px-1 py-1">
            {visibleNodes.map((node) => (
              <WorkspaceTreeNodeRouter
                key={annotatedNodeKey(node)}
                node={node}
                depth={0}
                threadId={effectiveThreadId}
                onSelectFile={(file) => setOpenFile(file)}
                onCopyContents={handleCopyContents}
                onDownload={handleDownload}
                onRequestDelete={requestDelete}
                canDeleteEntry={canDeleteEntry}
                highlightedPath={highlightedPath}
                forceExpanded={forceExpanded}
              />
            ))}
          </ul>
        )}
      </Content>
      <WorkspaceFilePreviewModal
        open={Boolean(openFile)}
        onClose={() => setOpenFile(null)}
        agentSlug={agentSlug}
        file={openFile}
        threadId={effectiveThreadId}
      />
      {effectiveThreadId ? (
        <WorkingMemoryDialog
          threadId={effectiveThreadId}
          open={memoryOpen}
          onClose={() => setMemoryOpen(false)}
          apiFetch={apiFetch}
          t={t}
        />
      ) : null}
      <WorkspaceDeleteDialog
        target={deleteTarget}
        deleting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
        onClose={() => {
          if (deleting) return;
          setDeleteTarget(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}

function WorkspaceDeleteDialog({
  target,
  deleting,
  error,
  onConfirm,
  onClose,
}: {
  target: WorkspaceEntry | null;
  deleting: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const name = target?.displayName ?? target?.name ?? "";
  const isDirectory = target?.type === "directory";
  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-sm" showCloseButton={!deleting}>
        <DialogHeader>
          <DialogTitle>
            {isDirectory ? t("Delete folder?") : t("Delete file?")}
          </DialogTitle>
          <DialogDescription>
            {isDirectory
              ? t(
                  "This permanently deletes the folder \u201c{name}\u201d and everything inside it. This cannot be undone.",
                  { name },
                )
              : t(
                  "This permanently deletes \u201c{name}\u201d. This cannot be undone.",
                  { name },
                )}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <div className="mx-5 mb-1 flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/[0.07] px-3 py-2 text-xs text-destructive">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span className="break-words">{error}</span>
          </div>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={deleting}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? t("Deleting\u2026") : t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WorkspaceTreeNodeRouter(props: {
  node: AnnotatedNode;
  depth: number;
  threadId?: string;
  onSelectFile: (file: WorkspaceFileSelection) => void;
  onCopyContents: (entry: WorkspaceEntry) => void;
  onDownload: (entry: WorkspaceEntry) => void;
  onRequestDelete: (entry: WorkspaceEntry) => void;
  canDeleteEntry: (entry: WorkspaceEntry) => boolean;
  highlightedPath: string | null;
  forceExpanded: Set<string>;
}) {
  if (props.node.kind === "hidden") {
    return (
      <WorkspaceHiddenSiblingsRow
        hiddenKind={props.node.hiddenKind}
        count={props.node.count}
        depth={props.depth}
      />
    );
  }
  return (
    <WorkspaceTreeNode
      entry={props.node.entry}
      annotatedChildren={props.node.children}
      depth={props.depth}
      threadId={props.threadId}
      onSelectFile={props.onSelectFile}
      onCopyContents={props.onCopyContents}
      onDownload={props.onDownload}
      onRequestDelete={props.onRequestDelete}
      canDeleteEntry={props.canDeleteEntry}
      highlightedPath={props.highlightedPath}
      forceExpanded={props.forceExpanded}
    />
  );
}

function WorkspaceTreeNode({
  entry,
  annotatedChildren,
  depth,
  threadId,
  onSelectFile,
  onCopyContents,
  onDownload,
  onRequestDelete,
  canDeleteEntry,
  highlightedPath,
  forceExpanded,
}: {
  entry: WorkspaceEntry;
  annotatedChildren: AnnotatedNode[];
  depth: number;
  threadId?: string;
  onSelectFile: (file: WorkspaceFileSelection) => void;
  onCopyContents: (entry: WorkspaceEntry) => void;
  onDownload: (entry: WorkspaceEntry) => void;
  onRequestDelete: (entry: WorkspaceEntry) => void;
  canDeleteEntry: (entry: WorkspaceEntry) => boolean;
  highlightedPath: string | null;
  forceExpanded: Set<string>;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const [expanded, setExpanded] = React.useState(() =>
    shouldAutoExpand(entry, threadId),
  );
  // `forceExpanded.has(entry.path)` wins over user toggles so that a
  // highlight event can guarantee the ancestor chain is open. The user
  // can still collapse afterwards (their `expanded=false` survives as
  // soon as `forceExpanded` no longer lists the path).
  const isForceExpanded = forceExpanded.has(entry.path);
  const effectiveExpanded = expanded || isForceExpanded;
  const indent = { paddingLeft: 8 + depth * 10 } as React.CSSProperties;
  const isHighlighted = highlightedPath === entry.path;
  const fileButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const rowName = entry.displayName ?? entry.name;
  const rowPath = entry.displayPath ?? entry.path;
  const copyNameLabel = t("Copy name");
  const copyPathLabel = t("Copy path");
  // "Copy contents" is only meaningful for files whose bytes are text —
  // binary formats (xlsx, pdf, images…) would just garbage the clipboard.
  const canCopyContents = entry.type === "file" && isTextWorkspaceFile(entry);
  const copyContentsLabel = t("Copy contents");
  const downloadLabel = t("Download");
  // Delete is offered only inside the caller's own user workspace (the
  // server enforces the same scope). Shared trees, other members' folders,
  // and the agent root are therefore never deletable from the UI.
  const canDelete = canDeleteEntry(entry);
  const deleteLabel = t("Delete");
  // `projects/<id>` is a symlink to a Project bundle, so entries under it have
  // a real home in the Projects module — offer the jump.
  const openInProjectsLabel = t("Open in Projects");
  const projectLink = projectLinkFor(entry, workspaceSlug);

  // When this is the file the user just clicked-to-preview, scroll
  // ourselves into view *inside the workspace ScrollArea*. We use
  // `block: "nearest"` so the surrounding chat layout never jumps.
  React.useEffect(() => {
    if (!isHighlighted || !fileButtonRef.current) return;
    fileButtonRef.current.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [isHighlighted]);

  if (entry.type === "directory") {
    return (
      <li>
        <div className="group/row flex items-center">
          <ContextMenu>
            <ContextMenuTrigger
              render={
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="group flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-left text-[12px] hover:bg-muted/60"
                  style={indent}
                />
              }
            >
              {effectiveExpanded ? (
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
              )}
              {effectiveExpanded ? (
                <FolderOpen className="size-3.5 shrink-0 text-amber-500" />
              ) : (
                <Folder className="size-3.5 shrink-0 text-amber-500" />
              )}
              <span className="truncate">{rowName}</span>
            </ContextMenuTrigger>
            <WorkspaceTreeContextMenuContent
              name={rowName}
              path={rowPath}
              copyNameLabel={copyNameLabel}
              copyPathLabel={copyPathLabel}
              deleteLabel={deleteLabel}
              onDelete={canDelete ? () => onRequestDelete(entry) : undefined}
              openLabel={openInProjectsLabel}
              onOpen={projectLink ? () => updateShellUrl(projectLink) : undefined}
            />
          </ContextMenu>
          <OpenInProjectsButton href={projectLink} label={openInProjectsLabel} />
        </div>
        {effectiveExpanded && annotatedChildren.length > 0 ? (
          <ul>
            {annotatedChildren.map((child) => (
              <WorkspaceTreeNodeRouter
                key={annotatedNodeKey(child)}
                node={child}
                depth={depth + 1}
                threadId={threadId}
                onSelectFile={onSelectFile}
                onCopyContents={onCopyContents}
                onDownload={onDownload}
                onRequestDelete={onRequestDelete}
                canDeleteEntry={canDeleteEntry}
                highlightedPath={highlightedPath}
                forceExpanded={forceExpanded}
              />
            ))}
          </ul>
        ) : null}
      </li>
    );
  }

  return (
    <li>
      <div className="group/row flex items-center">
        <ContextMenu>
          <ContextMenuTrigger
            render={
              <button
                ref={fileButtonRef}
                type="button"
                onClick={() =>
                  onSelectFile({
                    name: rowName,
                    path: entry.path,
                    displayPath: rowPath,
                  })
                }
                className={cn(
                  "group flex min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-1 text-left text-[12px] hover:bg-muted/60",
                  isHighlighted && "agent-os-workspace-tree-highlight",
                )}
                style={indent}
              />
            }
          >
            <span className="size-3 shrink-0" />
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{rowName}</span>
            {typeof entry.size === "number" ? (
              <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                {formatBytes(entry.size)}
              </span>
            ) : null}
          </ContextMenuTrigger>
          <WorkspaceTreeContextMenuContent
            name={rowName}
            path={rowPath}
            copyNameLabel={copyNameLabel}
            copyPathLabel={copyPathLabel}
            copyContentsLabel={copyContentsLabel}
            onCopyContents={
              canCopyContents ? () => onCopyContents(entry) : undefined
            }
            downloadLabel={downloadLabel}
            onDownload={() => onDownload(entry)}
            deleteLabel={deleteLabel}
            onDelete={canDelete ? () => onRequestDelete(entry) : undefined}
            openLabel={openInProjectsLabel}
            onOpen={projectLink ? () => updateShellUrl(projectLink) : undefined}
          />
        </ContextMenu>
        <OpenInProjectsButton href={projectLink} label={openInProjectsLabel} />
      </div>
    </li>
  );
}

/** Jump from a mounted Project file to the same thing in the Projects module.
 * Deliberately its own control rather than a click handler on the row: the row
 * already means "expand" for a folder and "preview" for a file, and quietly
 * repurposing either would take a behaviour away to add one. */
function OpenInProjectsButton({
  href,
  label,
}: {
  href: string | null;
  label: string;
}): React.ReactElement | null {
  if (!href) return null;
  return (
    <button
      type="button"
      onClick={() => updateShellUrl(href)}
      title={label}
      aria-label={label}
      className="mr-1 shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100"
    >
      <SquareArrowOutUpRight className="size-3" />
    </button>
  );
}

function WorkspaceTreeContextMenuContent({
  name,
  path,
  copyNameLabel,
  copyPathLabel,
  copyContentsLabel,
  onCopyContents,
  downloadLabel,
  onDownload,
  deleteLabel,
  onDelete,
  openLabel,
  onOpen,
}: {
  name: string;
  path: string;
  copyNameLabel: string;
  copyPathLabel: string;
  copyContentsLabel?: string;
  /** Present only for text-based files — binary entries never offer it. */
  onCopyContents?: () => void;
  downloadLabel?: string;
  /** Present for files only — a folder has no bytes to save. */
  onDownload?: () => void;
  deleteLabel: string;
  onDelete?: () => void;
  openLabel?: string;
  /** Present only inside a mounted Project bundle — see `projectLinkFor`. */
  onOpen?: () => void;
}) {
  return (
    <ContextMenuContent className="w-48 rounded-md p-1 shadow-lg">
      <ContextMenuGroup>
        <ContextMenuLabel
          title={name}
          className="truncate px-2 py-1 text-[11px] font-normal"
        >
          {name}
        </ContextMenuLabel>
        <ContextMenuSeparator className="my-0.5" />
        {onOpen && openLabel ? (
          <ContextMenuItem
            className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
            onClick={onOpen}
          >
            <SquareArrowOutUpRight className="size-3.5 text-muted-foreground" />
            {openLabel}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem
          className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
          onClick={() => void copyWorkspaceTreeText(name)}
        >
          <Copy className="size-3.5 text-muted-foreground" />
          {copyNameLabel}
        </ContextMenuItem>
        <ContextMenuItem
          className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
          onClick={() => void copyWorkspaceTreeText(path)}
        >
          <Copy className="size-3.5 text-muted-foreground" />
          {copyPathLabel}
        </ContextMenuItem>
        {onCopyContents ? (
          <ContextMenuItem
            className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
            onClick={onCopyContents}
          >
            <ClipboardCopy className="size-3.5 text-muted-foreground" />
            {copyContentsLabel}
          </ContextMenuItem>
        ) : null}
        {onDownload && downloadLabel ? (
          <ContextMenuItem
            className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
            onClick={onDownload}
          >
            <Download className="size-3.5 text-muted-foreground" />
            {downloadLabel}
          </ContextMenuItem>
        ) : null}
        {onDelete ? (
          <>
            <ContextMenuSeparator className="my-0.5" />
            <ContextMenuItem
              variant="destructive"
              className="cursor-pointer gap-2 px-2 py-1.5 text-xs"
              onClick={onDelete}
            >
              <Trash2 className="size-3.5" />
              {deleteLabel}
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuGroup>
    </ContextMenuContent>
  );
}

/**
 * Save `href` through a transient anchor. The server answers with
 * `Content-Disposition: attachment`, which is what makes the browser save
 * rather than navigate; `download` names the file for the `blob:` case, where
 * no header exists.
 */
function triggerDownload(href: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename || "download";
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

async function copyWorkspaceTreeText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
  } catch (error) {
    console.error("Failed to copy workspace tree value:", error);
  }
}

type WorkspaceTreeScope = {
  userId: string | null;
  userEmail: string | null;
  threadId?: string;
  /**
   * Plain names for the two folders whose real names are an address and an
   * id: the person's own folder and the open conversation's. Given in a local
   * edition, where the address is one the app made up (`owner@agent-os.local`).
   */
  labels?: {
    ownFolder: string;
    thisConversation: string;
    /** Another conversation's folder, named by the start of its id. */
    otherConversation: (shortId: string) => string;
  };
  /**
   * When true, OTHER sessions' folders stay in the tree as ordinary
   * collapsed directories instead of being dropped behind "+N hidden"
   * (the active thread still auto-expands via `shouldAutoExpand`). The
   * agent-detail Logs dialog wants this — browsing across runs is the
   * point there; the chat sidebar keeps the scoped default.
   */
  showSiblingThreads?: boolean;
};

/**
 * Annotated view of the workspace tree used by the panel renderer.
 *
 * The filter intentionally hides workspaces and threads that belong to
 * other users / other chat sessions for scope reasons. Without any
 * affordance, a member browsing the tree has no way of knowing those
 * folders even exist. We surface that here with `kind: "hidden"` rows
 * that take the place of the dropped siblings; the renderer shows them
 * as a muted "+N hidden" line with a tooltip explaining why.
 */
type AnnotatedNode =
  | { kind: "entry"; entry: WorkspaceEntry; children: AnnotatedNode[] }
  | {
      kind: "hidden";
      hiddenKind: "users" | "threads";
      count: number;
      parentPath: string;
    };

function annotatedNodeKey(node: AnnotatedNode): string {
  if (node.kind === "entry") return `entry:${node.entry.path}`;
  return `hidden:${node.hiddenKind}:${node.parentPath}`;
}

function annotateWorkspaceTree(
  entries: WorkspaceEntry[],
  scope: WorkspaceTreeScope,
  parentPath = "",
): AnnotatedNode[] {
  const nodes: AnnotatedNode[] = [];
  let hiddenUsers = 0;
  let hiddenThreads = 0;

  for (const entry of entries) {
    const path = entry.path.replace(/\\/g, "/");

    // Dot-entries are tool internals (`.config/lark`, `.gbp`, …), not agent
    // work product — hide them like any file browser would, with no "+N
    // hidden" affordance (they aren't the user's content to wonder about).
    if (entry.name.startsWith(".")) continue;

    if (isUserDirectory(path) && !isCurrentUserDirectory(entry, scope)) {
      hiddenUsers += 1;
      continue;
    }

    if (
      isThreadDirectory(path) &&
      !isCurrentThreadDirectory(entry, scope) &&
      !scope.showSiblingThreads
    ) {
      hiddenThreads += 1;
      continue;
    }

    const children =
      entry.type === "directory" && entry.children
        ? annotateWorkspaceTree(entry.children, scope, path)
        : [];
    const label = !scope.labels
      ? null
      : isUserDirectory(path)
        ? scope.labels.ownFolder
        : !isThreadDirectory(path)
          ? null
          : scope.threadId?.trim() && isCurrentThreadDirectory(entry, scope)
            ? scope.labels.thisConversation
            : /^[\da-f]{8}-[\da-f-]{27}$/i.test(entry.name)
              ? scope.labels.otherConversation(entry.name.slice(0, 8))
              : null;
    nodes.push({ kind: "entry", entry: label ? { ...entry, displayName: label } : entry, children });
  }

  if (hiddenUsers > 0) {
    nodes.push({
      kind: "hidden",
      hiddenKind: "users",
      count: hiddenUsers,
      parentPath,
    });
  }
  if (hiddenThreads > 0) {
    nodes.push({
      kind: "hidden",
      hiddenKind: "threads",
      count: hiddenThreads,
      parentPath,
    });
  }

  return nodes;
}

function WorkspaceHiddenSiblingsRow({
  hiddenKind,
  count,
  depth,
}: {
  hiddenKind: "users" | "threads";
  count: number;
  depth: number;
}) {
  const t = useT();
  const indent = { paddingLeft: 8 + depth * 10 } as React.CSSProperties;
  // Tooltip carries the human explanation so the row itself can stay
  // compact: just a kind icon, an ellipsis to suggest "more", and a
  // `+N` chip — the universal "N more" pattern.
  const KindIcon = hiddenKind === "users" ? Users : MessageSquare;
  const ariaLabel =
    hiddenKind === "users"
      ? t("{count} other agent computers hidden", { count: String(count) })
      : t("{count} other threads hidden", { count: String(count) });
  const explanation =
    hiddenKind === "users"
      ? t(
          "Only your own workspace is shown here. Other members' folders stay hidden for privacy.",
        )
      : t(
          "Only files from the current thread are shown. Switch threads to see their files.",
        );
  return (
    <li>
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              className="flex w-full cursor-default items-center gap-1.5 rounded-md px-1 py-1 text-left text-[11px] text-muted-foreground/60 select-none"
              style={indent}
              role="note"
              aria-label={`${ariaLabel}. ${explanation}`}
            />
          }
        >
          <span className="size-3 shrink-0" />
          <MoreHorizontal className="size-3 shrink-0" aria-hidden />
          <KindIcon className="size-3 shrink-0 opacity-70" aria-hidden />
          <span className="font-mono text-[10px] tabular-nums">+{count}</span>
        </TooltipTrigger>
        <TooltipContent side="right">{explanation}</TooltipContent>
      </Tooltip>
    </li>
  );
}

function isUserDirectory(path: string): boolean {
  return /^users\/[^/]+$/.test(path);
}

function isThreadDirectory(path: string): boolean {
  return /^users\/[^/]+\/workspace\/[^/]+$/.test(path);
}

function isCurrentThreadDirectory(
  entry: WorkspaceEntry,
  scope: WorkspaceTreeScope,
): boolean {
  const activeThread = scope.threadId?.trim();
  if (!activeThread) return true;
  const path = entry.path.replace(/\\/g, "/");
  if (!isThreadDirectory(path)) return true;
  const segment = path.split("/")[3] ?? "";
  if (segment === activeThread) return true;
  if (segment === sanitizeWorkspaceSegment(activeThread)) return true;
  return false;
}

function isCurrentUserDirectory(
  entry: WorkspaceEntry,
  scope: WorkspaceTreeScope,
): boolean {
  const path = entry.path.replace(/\\/g, "/");
  if (!isUserDirectory(path)) return false;
  const segment = path.split("/")[1] ?? "";
  if (scope.userId && segment === scope.userId) return true;
  if (scope.userEmail) {
    const email = scope.userEmail.trim();
    const sanitized = sanitizeWorkspaceSegment(email);
    if (segment === sanitized) return true;
    const display = entry.displayName ?? entry.name;
    if (display.toLowerCase() === email.toLowerCase()) return true;
  }
  // Before auth resolves, show the full tree so the panel isn't blank.
  if (!scope.userId && !scope.userEmail) return true;
  return false;
}

/**
 * Expand only the path to the active thread: users → current user → workspace
 * → threadId. Everything else (reference, skills, other threads) starts collapsed.
 */
/**
 * Where a tree entry inside a mounted Project bundle lives in the Projects
 * module, or `null` when it has no counterpart there.
 *
 * `projects/<id>` is a symlink to the Project's bundle, so the tree is showing
 * the same content the Projects UI edits — but only Pages exist as files.
 * Tables are rows in a database and never appear here; `projectSearchHitUrl`
 * still routes their virtual `~<tableId>` paths, so the two stay in step if one
 * ever does. Bundle infrastructure (`log.md`, `index.md`) has no page view and
 * deliberately gets no link rather than a dead one.
 */
function projectLinkFor(entry: WorkspaceEntry, workspaceSlug: string): string | null {
  const parts = entry.path.split("/");
  if (parts[0] !== "projects") return null;
  const projectId = parts[1];
  if (!projectId) return null;
  const rest = parts.slice(2);
  if (rest.length === 0) return projectUrl(workspaceSlug, projectId, "overview");
  if (rest[0] !== "pages") return null;
  if (entry.type === "directory") {
    return rest.length === 1 ? projectUrl(workspaceSlug, projectId, "pages") : null;
  }
  return projectSearchHitUrl(workspaceSlug, projectId, rest.join("/"));
}

function shouldAutoExpand(entry: WorkspaceEntry, threadId?: string): boolean {
  if (entry.type !== "directory") return false;
  const path = entry.path.replace(/\\/g, "/");

  if (path === "reference" || path === "skills") return false;
  if (path === "users") return true;
  if (/^users\/[^/]+$/.test(path)) return true;
  if (/^users\/[^/]+\/workspace$/.test(path)) return true;

  const parts = path.split("/");
  if (
    parts.length === 4 &&
    parts[0] === "users" &&
    parts[2] === "workspace" &&
    threadId
  ) {
    return parts[3] === threadId;
  }

  return false;
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
