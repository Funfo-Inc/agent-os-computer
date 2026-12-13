"use client";

/**
 * Page history (docs/project-page-history.md): every save to a Page is a
 * version on the agent computer, made by a person or an agent. This panel
 * reads them back two ways:
 *
 * - **Versions** — the timeline. One row per version (a sitting of saves by
 *   one author), opening to what it changed against the version before, with
 *   Restore for writers. Restoring adds a version; nothing is lost.
 * - **Contributors** — the page as it stands, block by block, each marked with
 *   who last changed it, under a tally of how much of the page each person or
 *   agent wrote.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileQuestion, History, Loader2, RotateCcw } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { projectsKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";

import { segmentBody } from "./page-embeds";
import {
  authorKey,
  contributionBlocks,
  FILESYSTEM_ACTOR,
  groupVersionsByDay,
  pageContributors,
  versionChanges,
  type HistoryAuthorKey,
} from "./page-history-model";
import { ActorAvatar, useActorResolver, useDateLabel } from "./project-authorship";
import { isHtmlPagePath } from "@/lib/projects/artifact-anchors";
import { ProjectMarkdown } from "./project-markdown";
import type { DiffSegment } from "./text-diff";
import type { PageBlameResponse, PageHistoryResponse, PageVersion, PageVersionDetail } from "./types";

const PAGE_SIZE = 50;
/** While the panel is open, an agent's edit shows up without a reload. */
const HISTORY_POLL_MS = 30_000;

/** Bar colors for contributors, in tally order. */
const CONTRIBUTOR_COLORS = [
  "bg-sky-500",
  "bg-amber-500",
  "bg-emerald-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-teal-500",
  "bg-orange-500",
  "bg-indigo-500",
];
const EARLIER_COLOR = "bg-muted-foreground/30";

function encodePath(path: string): string {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function historyUrl(projectId: string, path: string, query = ""): string {
  return `/api/projects/${projectId}/history/${encodePath(path)}${query}`;
}

// ── data ─────────────────────────────────────────────────────────────────────

function usePageHistory(projectId: string, path: string, limit: number, enabled: boolean) {
  const fetchJson = useWorkspaceJsonFetcher();
  return useQuery({
    queryKey: [...projectsKeys.history(projectId, path), limit],
    queryFn: ({ signal }) =>
      fetchJson<PageHistoryResponse>(historyUrl(projectId, path, `?limit=${limit}`), { signal }),
    enabled,
    refetchInterval: enabled ? HISTORY_POLL_MS : false,
    placeholderData: (previous) => previous,
  });
}

function usePageVersion(projectId: string, path: string, rev: string) {
  const fetchJson = useWorkspaceJsonFetcher();
  return useQuery({
    queryKey: projectsKeys.historyVersion(projectId, path, rev),
    queryFn: ({ signal }) =>
      fetchJson<PageVersionDetail>(historyUrl(projectId, path, `?rev=${rev}`), { signal }),
    // A version never changes once written.
    staleTime: Infinity,
  });
}

function usePageBlame(projectId: string, path: string, enabled: boolean) {
  const fetchJson = useWorkspaceJsonFetcher();
  return useQuery({
    queryKey: projectsKeys.historyBlame(projectId, path),
    queryFn: ({ signal }) =>
      fetchJson<PageBlameResponse>(historyUrl(projectId, path, "?blame=1"), { signal }),
    enabled,
    refetchInterval: enabled ? HISTORY_POLL_MS : false,
  });
}

class RestoreConflict extends Error {}

function useRestoreVersion(projectId: string, path: string) {
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { rev: string; expectedHash: string | null }) => {
      const res = await apiFetch(historyUrl(projectId, path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rev: input.rev, expected_hash: input.expectedHash }),
      });
      if (res.status === 409) throw new RestoreConflict();
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `restore failed ${res.status}`);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: projectsKeys.page(projectId, path) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.tree(projectId) });
      void queryClient.invalidateQueries({ queryKey: projectsKeys.historyAll(projectId) });
    },
  });
}

// ── who ──────────────────────────────────────────────────────────────────────

type HistoryActor =
  | { kind: "earlier" }
  | { kind: "unknown" }
  | { kind: "member"; actor: NonNullable<ReturnType<ReturnType<typeof useActorResolver>>> };

/** People and agents resolve against the project roster like every byline;
 * the baseline and shell edits get names of their own, since neither is
 * someone. */
function useHistoryActor(projectId: string): (author: HistoryAuthorKey) => HistoryActor {
  const resolve = useActorResolver(projectId);
  return React.useCallback(
    (author) => {
      if (author.kind === "system") return { kind: "earlier" };
      if (author.actor === FILESYSTEM_ACTOR) return { kind: "unknown" };
      const actor = resolve(author.actor, author.kind);
      return actor ? { kind: "member", actor } : { kind: "unknown" };
    },
    [resolve],
  );
}

function HistoryAvatar({ who, className }: { who: HistoryActor; className?: string }) {
  if (who.kind === "member") return <ActorAvatar actor={who.actor} className={className} />;
  const Icon = who.kind === "earlier" ? History : FileQuestion;
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full border bg-muted text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-3" />
    </span>
  );
}

function useActorName(): (who: HistoryActor) => string {
  const t = useT();
  return React.useCallback(
    (who) =>
      who.kind === "member" ? who.actor.name : who.kind === "earlier" ? t("Earlier edits") : t("Unknown"),
    [t],
  );
}

// ── time ─────────────────────────────────────────────────────────────────────

function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** "14:02" or, for a sitting that ran on, "14:02–14:15". */
function sittingTime(version: PageVersion): string {
  const end = clock(version.at);
  const start = clock(version.started_at);
  return start && start !== end ? `${start}–${end}` : end;
}

function exact(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

// ── the sheet ────────────────────────────────────────────────────────────────

/** The toolbar button that opens the panel. */
export function PageHistoryButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const t = useT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button size="icon-sm" variant="outline" aria-label={t("Page history")} aria-haspopup="dialog" disabled={disabled} onClick={onClick}>
            <History className="size-4" />
          </Button>
        }
      />
      <TooltipContent side="bottom">{t("Page history")}</TooltipContent>
    </Tooltip>
  );
}

export function PageHistorySheet({
  projectId,
  path,
  open,
  onOpenChange,
  canWrite,
  currentHash,
}: {
  projectId: string;
  path: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Writers can restore a version. */
  canWrite: boolean;
  /** The page's current hash — a restore is refused if the page moved on. */
  currentHash: string | null;
}) {
  const t = useT();
  const [tab, setTab] = React.useState<"versions" | "contributors">("versions");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="gap-3 border-b">
          <div className="flex flex-col gap-0.5">
            <SheetTitle>{t("Page history")}</SheetTitle>
            <SheetDescription>{t("Every save to this page, and who made it.")}</SheetDescription>
          </div>
          <div role="tablist" aria-label={t("Page history")} className="flex w-fit gap-1 rounded-lg bg-muted p-0.5">
            {(
              [
                ["versions", t("Versions")],
                ["contributors", t("Contributors")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  tab === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {open && tab === "versions" && (
            <VersionsTab projectId={projectId} path={path} canWrite={canWrite} currentHash={currentHash} />
          )}
          {open && tab === "contributors" && <ContributorsTab projectId={projectId} path={path} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Unsupported() {
  const t = useT();
  return (
    <p className="p-4 text-sm text-muted-foreground">
      {t("Page history needs a newer agent computer. Update it in Settings → Overview.")}
    </p>
  );
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-start gap-2 p-4 text-sm text-muted-foreground">
      <p>{t("Could not load the page history.")}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        {t("Retry")}
      </Button>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  );
}

// ── versions ─────────────────────────────────────────────────────────────────

function VersionsTab({
  projectId,
  path,
  canWrite,
  currentHash,
}: {
  projectId: string;
  path: string;
  canWrite: boolean;
  currentHash: string | null;
}) {
  const t = useT();
  const [limit, setLimit] = React.useState(PAGE_SIZE);
  const [openRev, setOpenRev] = React.useState<string | null>(null);
  const query = usePageHistory(projectId, path, limit, true);
  const dayLabel = useDateLabel();
  const toWho = useHistoryActor(projectId);
  const nameOf = useActorName();
  const verbLabel = useVerbLabel();

  if (query.isLoading) return <ListSkeleton />;
  if (query.error && !query.data) return <LoadFailed onRetry={() => void query.refetch()} />;
  const data = query.data;
  if (!data) return null;
  if (data.unsupported) return <Unsupported />;
  if (data.versions.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{t("No versions recorded for this page yet.")}</p>;
  }

  const latest = data.versions[0]?.rev;
  const byRev = new Map(data.versions.map((v) => [v.rev, v]));
  return (
    <div className="flex flex-col pb-6">
      {groupVersionsByDay(data.versions).map((group) => (
        <section key={group.day} className="flex flex-col">
          <h3 className="sticky top-0 z-10 bg-popover/95 px-4 pt-4 pb-1.5 text-xs font-medium text-muted-foreground backdrop-blur">
            {dayLabel(group.versions[0]?.at)}
          </h3>
          <ol className="flex flex-col">
            {group.versions.map((version) => {
              const who = toWho({ actor: version.actor, kind: version.actor_kind });
              return (
                <VersionRow
                  key={version.rev}
                  projectId={projectId}
                  path={path}
                  version={version}
                  who={who}
                  name={nameOf(who)}
                  verb={verbLabel(version, version.restored_from ? byRev.get(version.restored_from) : undefined)}
                  isLatest={version.rev === latest}
                  open={openRev === version.rev}
                  onToggle={() => setOpenRev((rev) => (rev === version.rev ? null : version.rev))}
                  canRestore={canWrite && version.rev !== latest && version.verb !== "delete"}
                  currentHash={currentHash}
                />
              );
            })}
          </ol>
        </section>
      ))}
      {data.versions.length >= limit && (
        <Button
          size="sm"
          variant="ghost"
          className="mx-4 mt-3 self-start"
          disabled={query.isFetching}
          onClick={() => setLimit((n) => n + PAGE_SIZE)}
        >
          {query.isFetching ? t("Loading…") : t("Show older versions")}
        </Button>
      )}
    </div>
  );
}

function useVerbLabel(): (version: PageVersion, restoredFrom?: PageVersion) => string {
  const t = useT();
  const dayLabel = useDateLabel();
  return React.useCallback(
    (version, restoredFrom) => {
      switch (version.verb) {
        case "create":
          return t("Created the page");
        case "delete":
          return t("Deleted the page");
        case "restore":
          return restoredFrom
            ? t("Restored the version from {date}", {
                date: `${dayLabel(restoredFrom.at) ?? ""} ${clock(restoredFrom.at)}`.trim(),
              })
            : t("Restored an earlier version");
        case "adopt":
          return t("Edited the file directly");
        case "baseline":
          return t("History starts here");
        default:
          return t("Edited");
      }
    },
    [t, dayLabel],
  );
}

function VersionRow({
  projectId,
  path,
  version,
  who,
  name,
  verb,
  isLatest,
  open,
  onToggle,
  canRestore,
  currentHash,
}: {
  projectId: string;
  path: string;
  version: PageVersion;
  who: HistoryActor;
  name: string;
  verb: string;
  isLatest: boolean;
  open: boolean;
  onToggle: () => void;
  canRestore: boolean;
  currentHash: string | null;
}) {
  const t = useT();
  const showCounts = version.verb !== "baseline" && (version.additions > 0 || version.deletions > 0);
  return (
    <li className={cn("border-l-2 border-transparent", open && "border-primary bg-muted/40")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        title={[exact(version.started_at), exact(version.at)].filter((v, i, all) => v && all.indexOf(v) === i).join(" – ")}
        className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-muted/60"
      >
        <HistoryAvatar who={who} className="mt-0.5" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium">{name}</span>
            {isLatest && (
              <span className="shrink-0 rounded bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">
                {t("Current")}
              </span>
            )}
          </span>
          <span className="truncate text-xs text-muted-foreground">{verb}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs text-muted-foreground">
          <span className="tabular-nums">{sittingTime(version)}</span>
          {showCounts && (
            <span className="font-mono text-[11px] tabular-nums">
              {version.additions > 0 && <span className="text-emerald-600 dark:text-emerald-400">+{version.additions}</span>}
              {version.additions > 0 && version.deletions > 0 && " "}
              {version.deletions > 0 && <span className="text-red-600 dark:text-red-400">−{version.deletions}</span>}
            </span>
          )}
        </span>
      </button>
      {open && (
        <VersionDetail
          projectId={projectId}
          path={path}
          version={version}
          canRestore={canRestore}
          currentHash={currentHash}
        />
      )}
    </li>
  );
}

function VersionDetail({
  projectId,
  path,
  version,
  canRestore,
  currentHash,
}: {
  projectId: string;
  path: string;
  version: PageVersion;
  canRestore: boolean;
  currentHash: string | null;
}) {
  const t = useT();
  const dayLabel = useDateLabel();
  const query = usePageVersion(projectId, path, version.rev);
  const restore = useRestoreVersion(projectId, path);
  const changes = React.useMemo(() => (query.data ? versionChanges(query.data) : null), [query.data]);

  if (query.isLoading) {
    return (
      <div className="px-4 pb-3 pl-12">
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (query.error || !changes) return <LoadFailed onRetry={() => void query.refetch()} />;

  const when = `${dayLabel(version.at) ?? ""} ${clock(version.at)}`.trim();
  const onRestore = () => {
    restore.mutate(
      { rev: version.rev, expectedHash: currentHash },
      {
        onSuccess: () => toast.success(t("Restored the version from {date}", { date: when })),
        onError: (error) =>
          toast.error(
            error instanceof RestoreConflict
              ? t("This page changed. Review the latest version, then try again.")
              : t("Could not restore this version. Try again."),
          ),
      },
    );
  };

  return (
    <div className="flex flex-col gap-2 px-4 pb-4 pl-12">
      {version.verb === "baseline" && (
        <p className="text-xs text-muted-foreground">
          {t("This is the page as it was when its history started. Earlier changes weren't recorded.")}
        </p>
      )}
      {changes.properties.length > 0 && (
        <dl className="flex flex-col gap-1 rounded-md border bg-background/80 px-2.5 py-2 text-xs">
          {changes.properties.map((change) => (
            <div key={change.key} className="flex min-w-0 gap-2">
              <dt className="w-20 shrink-0 truncate text-muted-foreground">{change.key}</dt>
              <dd className="min-w-0 flex-1 break-words">
                {change.before !== null && (
                  <span className="text-red-700 line-through decoration-red-700/40 dark:text-red-400">{change.before}</span>
                )}
                {change.before !== null && change.after !== null && <span className="text-muted-foreground"> → </span>}
                {change.after !== null && <span className="text-emerald-700 dark:text-emerald-400">{change.after}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {changes.body ? (
        <DiffView segments={changes.body} />
      ) : (
        changes.properties.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("No changes to the page's text.")}</p>
        )
      )}
      {canRestore && (
        <Button
          size="sm"
          variant="outline"
          className="mt-1 self-start"
          disabled={restore.isPending}
          onClick={onRestore}
        >
          {restore.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
          {restore.isPending ? t("Restoring…") : t("Restore this version")}
        </Button>
      )}
    </div>
  );
}

/** Same reading as the editor's conflict review: − before, + after. */
function DiffView({ segments }: { segments: DiffSegment[] }) {
  const t = useT();
  return (
    <div className="max-h-96 overflow-auto rounded-md border bg-background/80 py-1 font-mono text-xs leading-5">
      {segments.map((segment, i) =>
        segment.kind === "skip" ? (
          <div key={i} className="select-none px-2 text-center text-muted-foreground/70">
            {t("⋯ {count} unchanged lines", { count: segment.count })}
          </div>
        ) : (
          segment.lines.map((line, j) => (
            <div
              key={`${i}:${j}`}
              className={cn(
                "whitespace-pre-wrap break-words px-2",
                line.type === "add" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                line.type === "del" && "bg-red-500/15 text-red-700 dark:text-red-400",
              )}
            >
              {line.type === "add" ? "+ " : line.type === "del" ? "− " : "  "}
              {line.text || " "}
            </div>
          ))
        ),
      )}
    </div>
  );
}

// ── contributors ─────────────────────────────────────────────────────────────

function ContributorsTab({ projectId, path }: { projectId: string; path: string }) {
  const t = useT();
  const query = usePageBlame(projectId, path, true);
  const toWho = useHistoryActor(projectId);
  const nameOf = useActorName();
  const dayLabel = useDateLabel();
  const [focus, setFocus] = React.useState<string | null>(null);

  const blame = query.data;
  const contributors = React.useMemo(() => (blame ? pageContributors(blame) : []), [blame]);
  const blocks = React.useMemo(() => (blame ? contributionBlocks(blame) : []), [blame]);
  const colorOf = React.useMemo(() => {
    const map = new Map<string, string>();
    let next = 0;
    for (const contributor of contributors) {
      map.set(
        authorKey(contributor),
        contributor.kind === "system"
          ? EARLIER_COLOR
          : (CONTRIBUTOR_COLORS[next++ % CONTRIBUTOR_COLORS.length] ?? EARLIER_COLOR),
      );
    }
    return (author: HistoryAuthorKey) => map.get(authorKey(author)) ?? EARLIER_COLOR;
  }, [contributors]);

  if (query.isLoading) return <ListSkeleton />;
  if (query.error && !blame) return <LoadFailed onRetry={() => void query.refetch()} />;
  if (!blame) return null;
  if (blame.unsupported) return <Unsupported />;
  if (blocks.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{t("This page has no content yet.")}</p>;
  }

  return (
    <div className="flex flex-col gap-4 p-4 pb-8">
      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{t("Who wrote this page")}</h3>
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
          {contributors.map((contributor) => (
            <span
              key={authorKey(contributor)}
              className={cn(colorOf(contributor), "h-full transition-opacity", focus && focus !== authorKey(contributor) && "opacity-30")}
              style={{ width: `${contributor.share * 100}%` }}
            />
          ))}
        </div>
        <ul className="flex flex-col">
          {contributors.map((contributor) => {
            const key = authorKey(contributor);
            const who = toWho(contributor);
            const focused = focus === key;
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-pressed={focused}
                  onClick={() => setFocus((current) => (current === key ? null : key))}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left hover:bg-muted/60",
                    focused && "bg-muted",
                  )}
                >
                  <span className={cn("size-2 shrink-0 rounded-full", colorOf(contributor))} />
                  <HistoryAvatar who={who} />
                  <span className="min-w-0 flex-1 truncate text-sm">{nameOf(who)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {contributor.lines === 1 ? t("1 line") : t("{count} lines", { count: contributor.lines })} ·{" "}
                    {Math.round(contributor.share * 100)}%
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">
          {t("Each part of the page shows who last changed it. Select a name to highlight their parts.")}
        </p>
      </section>

      <section className="flex flex-col gap-1 border-t pt-4">
        {blocks.map((block, i) => {
          const keys = block.authors.map((author) => authorKey(author));
          const dimmed = focus !== null && !keys.includes(focus);
          const primary = block.authors[0];
          const title = block.authors
            .map((author) => `${nameOf(toWho(author))} · ${`${dayLabel(author.at) ?? ""} ${clock(author.at)}`.trim()}`)
            .join("\n");
          return (
            <div
              key={i}
              title={title}
              className={cn("group flex gap-3 rounded-md py-1 pr-1 transition-opacity", dimmed && "opacity-35")}
            >
              <span
                aria-hidden
                className={cn("w-1 shrink-0 rounded-full", primary ? colorOf(primary) : EARLIER_COLOR)}
              />
              <div className="flex w-10 shrink-0 -space-x-1.5 pt-0.5">
                {block.authors.slice(0, 3).map((author) => (
                  <HistoryAvatar key={authorKey(author)} who={toWho(author)} className="ring-2 ring-popover" />
                ))}
              </div>
              {/* One Markdown block per row, so the renderer's page padding and
                  block margins only add air between rows that already have it. */}
              <div className="prose-sm min-w-0 max-w-none flex-1 text-sm [&>div>div]:p-0 [&_blockquote]:my-0 [&_h1]:my-0 [&_h2]:my-0 [&_h2]:text-lg [&_h3]:my-0 [&_h4]:my-0 [&_ol]:my-0 [&_p]:my-0 [&_pre]:my-0 [&_ul]:my-0">
                {isHtmlPagePath(path) ? <pre className="whitespace-pre-wrap break-all">{block.text}</pre>
                  : <BlockContent projectId={projectId} text={block.text} />}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}

/** A block's Markdown, with embeds shown as a label rather than mounted — the
 * point here is who wrote the line, not the live app or table behind it. */
function BlockContent({ projectId, text }: { projectId: string; text: string }) {
  const t = useT();
  return (
    <>
      {segmentBody(text).map((segment, i) =>
        segment.kind === "markdown" ? (
          <ProjectMarkdown key={i} projectId={projectId} text={segment.text} />
        ) : (
          <span
            key={i}
            className="my-1 inline-flex items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1 text-xs text-muted-foreground"
          >
            {segment.kind === "html" ? t("Dashboard") : segment.kind === "video" ? t("Video") : t("Table")}
            {segment.label && <span className="text-foreground">{segment.label}</span>}
          </span>
        ),
      )}
    </>
  );
}
