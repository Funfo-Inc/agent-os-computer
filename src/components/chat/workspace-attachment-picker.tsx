"use client";

import {
  ArrowLeft,
  Check,
  ChevronRight,
  FileText,
  Folder,
  Loader2,
  MoonStar,
  Search,
} from "lucide-react";
import * as React from "react";

import {
  AttachmentPickerSplit,
  AttachmentPreviewButton,
  AttachmentPreviewPane,
  type AttachmentPreviewTarget,
} from "@/components/chat/attachment-picker-preview";
import { formatBytes } from "@/components/chat/workspace-tree";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type { ChatMessageAttachment, RuntimeAgentRow } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * "Attach from an agent's workspace" browser — layer 2 of the composer's
 * attachment popover (see `attachment-source-popover.tsx`).
 *
 * Two tabs, mirroring the Drive browser:
 *   - **Recent** (default): the caller's own files aggregated across every
 *     agent they can run (`/api/workspace/recent`), newest first — no
 *     per-agent digging for the common "grab what I just made elsewhere".
 *   - **Agents**: pick a source agent → browse its workspace tree (the same
 *     `/api/workspace?agent=` listing the workspace panel uses; the server
 *     scopes non-admins to shared trees + their own `users/<me>/` subtree).
 *
 * Each picked file is copied into Drive by `POST /api/workspace/file/attach`
 * and attached like a Drive pick. The agent list shows only agents the
 * caller can RUN (`can_run` — no admin override for other members' private
 * agents); serverless API copies are excluded (no runtime workspace).
 */

type WorkspaceEntry = {
  name: string;
  path: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string | null;
  children?: WorkspaceEntry[];
  displayName?: string;
  displayPath?: string;
};

type WorkspaceListingResponse = {
  entries?: WorkspaceEntry[];
  error?: string;
  asleep?: boolean;
};

type RecentFile = {
  agentSlug: string;
  agentName: string;
  path: string;
  name: string;
  size: number | null;
  modifiedAt: string | null;
};

/** One tickable file, from either tab. Keyed by `${agent}:${path}`. */
type PendingFile = {
  agent: string;
  path: string;
  label: string;
};

const pendingKey = (agent: string, path: string) => `${agent}:${path}`;

export function WorkspaceAttachmentBrowser({
  currentAgentSlug,
  attachContext,
  onSelect,
  onDone,
  onPreviewOpenChange,
}: {
  /** Slug of the agent the chat is with — excluded from the source list. */
  currentAgentSlug?: string | null;
  /** Which surface's Drive folder receives the copies (default chat). */
  attachContext?: "chat" | "feed";
  onSelect: (attachment: ChatMessageAttachment) => void;
  /** Called after a clean attach run so the host popover can close. */
  onDone: () => void;
  /** Lets the host popover widen itself for the side-by-side preview. */
  onPreviewOpenChange?: (open: boolean) => void;
}) {
  const apiFetch = useWorkspaceApi();
  const t = useT();
  const [mode, setMode] = React.useState<"recent" | "agents">("recent");

  // Recent tab.
  const [recent, setRecent] = React.useState<RecentFile[]>([]);
  const [recentLoading, setRecentLoading] = React.useState(true);
  const [recentAsleep, setRecentAsleep] = React.useState(false);

  // Agents tab.
  const [agents, setAgents] = React.useState<RuntimeAgentRow[]>([]);
  const [agentsLoading, setAgentsLoading] = React.useState(true);
  const [agent, setAgent] = React.useState<RuntimeAgentRow | null>(null);
  const [entries, setEntries] = React.useState<WorkspaceEntry[]>([]);
  // Inline tree: which directory paths are expanded (children come from the
  // single tree fetch, so toggling never refetches).
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [treeLoading, setTreeLoading] = React.useState(false);
  const [asleep, setAsleep] = React.useState(false);

  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<Map<string, PendingFile>>(new Map());
  const [attaching, setAttaching] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  // The file being previewed beside the list, if any. Survives switching
  // tabs / agents — closing it is an explicit act.
  const [preview, setPreview] = React.useState<AttachmentPreviewTarget | null>(null);

  React.useEffect(() => {
    onPreviewOpenChange?.(preview !== null);
  }, [onPreviewOpenChange, preview]);

  React.useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      try {
        const url = `/api/workspace/recent${
          currentAgentSlug ? `?exclude=${encodeURIComponent(currentAgentSlug)}` : ""
        }`;
        const res = await apiFetch(url, { cache: "no-store", signal: ctrl.signal });
        const body = (await res.json().catch(() => null)) as {
          files?: RecentFile[];
          asleep?: boolean;
          error?: string;
        } | null;
        if (res.status === 503 && body?.asleep) {
          setRecentAsleep(true);
          return;
        }
        if (!res.ok || body?.error) {
          throw new Error(body?.error ?? `listing failed (${res.status})`);
        }
        setRecent(body?.files ?? []);
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ctrl.signal.aborted) setRecentLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, currentAgentSlug]);

  // Source agents = the roster the user already sees in the UI; the server
  // independently enforces access on every tree/attach call.
  React.useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      try {
        const res = await apiFetch("/api/agents", { cache: "no-store", signal: ctrl.signal });
        if (!res.ok) throw new Error(await res.text());
        const body = (await res.json()) as { agents?: RuntimeAgentRow[] };
        setAgents(
          (body.agents ?? []).filter(
            (row) =>
              row.slug &&
              row.slug !== currentAgentSlug &&
              // Only agents the member can actually run — hides other
              // members' private agents even from owners/admins.
              row.can_run !== false &&
              // Serverless API copies have no runtime workspace to browse.
              row.kind !== "serverless",
          ),
        );
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!ctrl.signal.aborted) setAgentsLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, currentAgentSlug]);

  const loadTree = React.useCallback(
    async (row: RuntimeAgentRow) => {
      setAgent(row);
      setEntries([]);
      setExpanded(new Set());
      setAsleep(false);
      setError(null);
      setTreeLoading(true);
      try {
        const res = await apiFetch(
          `/api/workspace?agent=${encodeURIComponent(row.slug)}`,
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => null)) as WorkspaceListingResponse | null;
        if (res.status === 503 && body?.asleep) {
          setAsleep(true);
          return;
        }
        if (!res.ok || body?.error) {
          throw new Error(body?.error ?? `listing failed (${res.status})`);
        }
        setEntries(body?.entries ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setTreeLoading(false);
      }
    },
    [apiFetch],
  );

  const togglePreview = React.useCallback(
    (input: {
      agentSlug: string;
      path: string;
      name: string;
      displayPath?: string;
      meta?: string | null;
    }) => {
      const key = pendingKey(input.agentSlug, input.path);
      setPreview((prev) =>
        prev?.key === key
          ? null
          : {
              source: "workspace",
              key,
              name: input.name,
              meta: input.meta ?? null,
              agentSlug: input.agentSlug,
              path: input.path,
              displayPath: input.displayPath,
            },
      );
    },
    [],
  );

  const togglePending = React.useCallback((file: PendingFile) => {
    setPending((prev) => {
      const key = pendingKey(file.agent, file.path);
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, file);
      return next;
    });
  }, []);

  const attachSelected = React.useCallback(async () => {
    const selected = Array.from(pending.values());
    if (selected.length === 0) return;
    setAttaching(true);
    setError(null);
    const attachOne = async (file: PendingFile): Promise<ChatMessageAttachment> => {
      const res = await apiFetch("/api/workspace/file/attach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent: file.agent,
          path: file.path,
          ...(attachContext && attachContext !== "chat" ? { context: attachContext } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        attachment?: ChatMessageAttachment;
        error?: string;
      } | null;
      if (!res.ok || !body?.attachment) {
        throw new Error(body?.error ?? `attach failed (${res.status})`);
      }
      // Presentation-only preview URL, same as the Drive picker; the send
      // path re-validates by id.
      try {
        const dl = await apiFetch(
          `/api/drive/objects/${encodeURIComponent(body.attachment.driveObjectId)}/download`,
          { cache: "no-store" },
        );
        if (dl.ok) {
          const dlBody = (await dl.json()) as { url?: string };
          return { ...body.attachment, downloadUrl: dlBody.url };
        }
      } catch {
        // Chip renders without a preview link; the attachment itself is fine.
      }
      return body.attachment;
    };
    const results = await Promise.allSettled(selected.map(attachOne));
    const failures: string[] = [];
    const stillPending = new Map<string, PendingFile>();
    results.forEach((result, index) => {
      const file = selected[index]!;
      if (result.status === "fulfilled") {
        onSelect(result.value);
      } else {
        stillPending.set(pendingKey(file.agent, file.path), file);
        failures.push(file.label);
      }
    });
    setAttaching(false);
    if (failures.length > 0) {
      setPending(stillPending);
      setError(t("Could not attach: {files}", { files: failures.join(", ") }));
      return;
    }
    setPending(new Map());
    onDone();
  }, [apiFetch, attachContext, onDone, onSelect, pending, t]);

  const pendingCount = pending.size;

  // Toggle a directory row. Expanding a folder whose content is a single
  // directory chain (e.g. users → <me> → workspace) opens the whole chain —
  // one click instead of three on the common path to a user's files.
  const toggleDir = React.useCallback((entry: WorkspaceEntry) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(entry.path)) {
        next.delete(entry.path);
        return next;
      }
      next.add(entry.path);
      let cursor = entry;
      while (
        (cursor.children?.length ?? 0) === 1 &&
        cursor.children![0]!.type === "directory"
      ) {
        cursor = cursor.children![0]!;
        next.add(cursor.path);
      }
      return next;
    });
  }, []);

  const filteredRecent = q
    ? recent.filter(
        (file) =>
          file.name.toLowerCase().includes(q) ||
          file.agentName.toLowerCase().includes(q),
      )
    : recent;
  const filteredAgents = q
    ? agents.filter(
        (row) =>
          row.name.toLowerCase().includes(q) || row.slug.toLowerCase().includes(q),
      )
    : agents;
  // With a query while browsing inside an agent, search the WHOLE loaded
  // tree (it's fully client-side) instead of just the current folder.
  const treeMatches = React.useMemo(() => {
    if (!agent || !q) return [];
    const out: WorkspaceEntry[] = [];
    const walk = (list: WorkspaceEntry[]) => {
      for (const entry of list) {
        if (entry.type === "directory") walk(entry.children ?? []);
        else if ((entry.displayName ?? entry.name).toLowerCase().includes(q)) {
          out.push(entry);
        }
      }
    };
    walk(entries);
    return out;
  }, [agent, entries, q]);

  // Inline expandable tree — folders toggle in place (chevron rotates),
  // files are tickable, children indent one level per depth.
  const renderTree = (list: WorkspaceEntry[], depth: number): React.ReactNode =>
    list.map((entry) => {
      const indent = { paddingLeft: `${8 + depth * 16}px` };
      if (entry.type === "directory") {
        const isOpen = expanded.has(entry.path);
        return (
          <React.Fragment key={entry.path}>
            <button
              type="button"
              onClick={() => toggleDir(entry)}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted"
              style={indent}
            >
              <ChevronRight
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground transition-transform",
                  isOpen && "rotate-90",
                )}
              />
              <Folder className="size-4 shrink-0 text-sidebar-primary" />
              <span className="min-w-0 flex-1 truncate font-medium">
                {entry.displayName ?? entry.name}
              </span>
            </button>
            {isOpen ? renderTree(entry.children ?? [], depth + 1) : null}
          </React.Fragment>
        );
      }
      const agentSlug = agent?.slug ?? "";
      const fileKey = pendingKey(agentSlug, entry.path);
      const isPending = pending.has(fileKey);
      const label = entry.displayName ?? entry.name;
      return (
        <div
          key={entry.path}
          className={cn(
            "flex w-full items-center rounded-lg pr-1 transition-colors hover:bg-muted",
            preview?.key === fileKey &&
              "bg-muted ring-1 ring-inset ring-sidebar-primary/40",
            isPending && "bg-sidebar-primary/10",
          )}
        >
          <button
            type="button"
            disabled={attaching}
            onClick={() =>
              togglePending({ agent: agentSlug, path: entry.path, label })
            }
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-sm"
            style={indent}
          >
            <span className="size-3.5 shrink-0" aria-hidden />
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
            {entry.size != null ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {formatBytes(entry.size)}
              </span>
            ) : null}
            {tickMark(isPending)}
          </button>
          <AttachmentPreviewButton
            name={label}
            active={preview?.key === fileKey}
            onClick={() =>
              togglePreview({
                agentSlug,
                path: entry.path,
                name: label,
                displayPath: entry.displayPath,
                meta: entry.displayPath ?? entry.path,
              })
            }
          />
        </div>
      );
    });

  const tickMark = (isPending: boolean) => (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
        isPending
          ? "border-sidebar-primary bg-sidebar-primary text-sidebar-primary-foreground"
          : "border-muted-foreground/40",
      )}
      aria-hidden
    >
      {isPending ? <Check className="size-3.5" /> : null}
    </span>
  );

  // Selecting from the preview header matters when the popover is too narrow
  // to show the list alongside it.
  const previewFile: PendingFile | null =
    preview?.source === "workspace"
      ? { agent: preview.agentSlug, path: preview.path, label: preview.name }
      : null;
  const previewNode = preview ? (
    <AttachmentPreviewPane
      target={preview}
      onClose={() => setPreview(null)}
      action={
        previewFile ? (
          <Button
            type="button"
            size="sm"
            variant={pending.has(preview.key) ? "default" : "outline"}
            disabled={attaching}
            onClick={() => togglePending(previewFile)}
            className="shrink-0 gap-1"
          >
            <Check className="size-3.5" />
            {pending.has(preview.key) ? t("Selected") : t("Select file")}
          </Button>
        ) : null
      }
    />
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AttachmentPickerSplit preview={previewNode}>
        <div className="border-b px-3 py-2">
          <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs">
            <button
              type="button"
              className={cn(
                "rounded-md px-2.5 py-1 transition-colors",
                mode === "recent"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setMode("recent")}
            >
              {t("Recent")}
            </button>
            <button
              type="button"
              className={cn(
                "rounded-md px-2.5 py-1 transition-colors",
                mode === "agents"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => setMode("agents")}
            >
              {t("Agents")}
            </button>
          </div>
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Filter by name…")}
              className="h-8 pl-7 text-sm"
            />
          </div>
          {mode === "agents" && agent ? (
            <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted hover:text-foreground"
                onClick={() => setAgent(null)}
              >
                <ArrowLeft className="size-3" />
                {t("Back")}
              </button>
              <span className="mx-1 truncate font-medium text-foreground">{agent.name}</span>
            </div>
          ) : null}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-2">
            {mode === "recent" ? (
              recentLoading ? (
                <ListSkeleton />
              ) : recentAsleep ? (
                <AsleepNotice t={t} />
              ) : error && recent.length === 0 ? (
                <ErrorNotice message={error} />
              ) : filteredRecent.length === 0 ? (
                <div className="p-6 text-center text-sm text-muted-foreground">
                  {recent.length > 0 ? t("No matching files.") : t("No recent files yet.")}
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredRecent.map((file) => {
                    const key = pendingKey(file.agentSlug, file.path);
                    const isPending = pending.has(key);
                    const meta = `${file.agentName}${
                      file.size != null ? ` · ${formatBytes(file.size)}` : ""
                    }`;
                    return (
                      <div
                        key={key}
                        className={cn(
                          "flex w-full items-center rounded-lg pr-1 transition-colors hover:bg-muted",
                          preview?.key === key &&
                            "bg-muted ring-1 ring-inset ring-sidebar-primary/40",
                          isPending && "bg-sidebar-primary/10",
                        )}
                      >
                        <button
                          type="button"
                          disabled={attaching}
                          onClick={() =>
                            togglePending({
                              agent: file.agentSlug,
                              path: file.path,
                              label: file.name,
                            })
                          }
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm"
                        >
                          <FileText className="size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{file.name}</div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {meta}
                            </div>
                          </div>
                          {tickMark(isPending)}
                        </button>
                        <AttachmentPreviewButton
                          name={file.name}
                          active={preview?.key === key}
                          onClick={() =>
                            togglePreview({
                              agentSlug: file.agentSlug,
                              path: file.path,
                              name: file.name,
                              meta,
                            })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              )
            ) : !agent ? (
              agentsLoading ? (
                <ListSkeleton />
              ) : filteredAgents.length === 0 ? (
                <div className="p-6 text-center text-sm text-muted-foreground">
                  {agents.length > 0 ? t("No matching files.") : t("No other agents available.")}
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredAgents.map((row) => (
                    <button
                      key={row.slug}
                      type="button"
                      onClick={() => void loadTree(row)}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
                    >
                      <AgentAvatar
                        slug={row.slug}
                        name={row.name}
                        className="size-5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{row.name}</div>
                        {row.description ? (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {row.description}
                          </div>
                        ) : null}
                      </div>
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              )
            ) : treeLoading ? (
              <ListSkeleton />
            ) : asleep ? (
              <AsleepNotice t={t} />
            ) : error && entries.length === 0 ? (
              <ErrorNotice message={error} />
            ) : q ? (
              treeMatches.length === 0 ? (
                <div className="p-6 text-center text-sm text-muted-foreground">
                  {t("No matching files.")}
                </div>
              ) : (
                <div className="space-y-1">
                  {treeMatches.map((entry) => {
                    const key = pendingKey(agent.slug, entry.path);
                    const isPending = pending.has(key);
                    const label = entry.displayName ?? entry.name;
                    const meta = `${entry.displayPath ?? entry.path}${
                      entry.size != null ? ` · ${formatBytes(entry.size)}` : ""
                    }`;
                    return (
                      <div
                        key={entry.path}
                        className={cn(
                          "flex w-full items-center rounded-lg pr-1 transition-colors hover:bg-muted",
                          preview?.key === key &&
                            "bg-muted ring-1 ring-inset ring-sidebar-primary/40",
                          isPending && "bg-sidebar-primary/10",
                        )}
                      >
                        <button
                          type="button"
                          disabled={attaching}
                          onClick={() =>
                            togglePending({
                              agent: agent.slug,
                              path: entry.path,
                              label,
                            })
                          }
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm"
                        >
                          <FileText className="size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{label}</div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {meta}
                            </div>
                          </div>
                          {tickMark(isPending)}
                        </button>
                        <AttachmentPreviewButton
                          name={label}
                          active={preview?.key === key}
                          onClick={() =>
                            togglePreview({
                              agentSlug: agent.slug,
                              path: entry.path,
                              name: label,
                              displayPath: entry.displayPath,
                              meta,
                            })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              )
            ) : entries.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {t("No files in this folder.")}
              </div>
            ) : (
              <div className="space-y-0.5">
                {renderTree(entries, 0)}
              </div>
            )}
          </div>
        </ScrollArea>
      </AttachmentPickerSplit>
      {pendingCount > 0 ? (
        <div className="border-t px-3 py-2.5">
          {error ? (
            <p className="mb-2 text-[11px] text-destructive">{error}</p>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              {t("{count} selected", { count: pendingCount })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={attaching}
                onClick={() => setPending(new Map())}
              >
                {t("Clear")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={attaching}
                onClick={() => void attachSelected()}
                className="gap-1.5"
              >
                {attaching ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {`${t("Attach")} (${pendingCount})`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2 p-2">
      {Array.from({ length: 6 }).map((_, index) => (
        <Skeleton key={index} className="h-10 rounded-lg" />
      ))}
    </div>
  );
}

function AsleepNotice({ t }: { t: ReturnType<typeof useT> }) {
  return (
    <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
      <MoonStar className="size-5" />
      {t("This agent's agent computer is asleep. Open its chat to wake it, then try again.")}
    </div>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
      {message}
    </div>
  );
}
