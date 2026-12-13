"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownAZ, ArrowDownNarrowWide, ArrowDownWideNarrow, ChevronDown, Files } from "lucide-react";
import * as React from "react";

import { KIND_ICON, KIND_TINT_VAR } from "./file-card-shared";
import { sortThreadFiles, type ThreadFileSort } from "./thread-workspace-files";
import { useLocalToday } from "./use-local-today";
import { loadFileThumbnail } from "./thread-file-thumbnail";
import type { WorkspaceEntry, WorkspaceFileSelection } from "@/components/shell/types";
import { pickRenderer, type RendererKind } from "@/components/workspace-preview/dispatch";
import { formatPreviewBytes } from "@/components/workspace-preview/format";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useInView } from "@/hooks/use-in-view";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/lib/i18n";

const SORTS = {
  newest: { label: "Recently updated", icon: ArrowDownWideNarrow },
  oldest: { label: "Least recently updated", icon: ArrowDownNarrowWide },
  name: { label: "Name (A–Z)", icon: ArrowDownAZ },
} satisfies Record<ThreadFileSort, { label: string; icon: React.ComponentType<{ className?: string }> }>;

/** The order the cards are in, named where a title would be: it sits in the
 * Files card's own bar, so the grid spends no row on it. */
export function ThreadFileSortMenu({ sort, onSortChange }: {
  sort: ThreadFileSort;
  onSortChange: (sort: ThreadFileSort) => void;
}) {
  const t = useT();
  const Icon = SORTS[sort].icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("Sort files")}
        title={t("Sort files")}
        className="flex h-6 max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground"
      >
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="hidden truncate @min-[17rem]:inline">{t(SORTS[sort].label)}</span>
        <ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup value={sort} onValueChange={(next) => onSortChange(next as ThreadFileSort)}>
          {(Object.keys(SORTS) as ThreadFileSort[]).map((key) => (
            <DropdownMenuRadioItem key={key} value={key} closeOnClick className="text-xs">
              {t(SORTS[key].label)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function modifiedTimeFormatter(locale: string, today: Date, t: (key: string) => string) {
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const todayKey = today.toDateString();
  const yesterdayKey = yesterday.toDateString();
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const previousYear = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short" });
  return (iso: string | null) => {
    if (!iso) return null;
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return null;
    const key = date.toDateString();
    let label: string;
    if (key === todayKey || key === yesterdayKey) {
      label = `${t(key === todayKey ? "Today" : "Yesterday")} ${time.format(date)}`;
    } else {
      label = (date.getFullYear() === today.getFullYear() ? day : previousYear).format(date);
    }
    return { iso, label, fullLabel: full.format(date) };
  };
}

/** This thread's files as cards. Selecting one opens it in the same preview
 * dialog as a file in the chat (`onOpen`, which the Files card owns). */
export function ThreadFileGrid({ files, agentSlug, highlightedPath, onOpen, sort }: {
  files: WorkspaceEntry[];
  agentSlug: string;
  highlightedPath: string | null;
  onOpen: (file: WorkspaceFileSelection) => void;
  sort: ThreadFileSort;
}) {
  const { t, locale } = useLocale();
  const today = useLocalToday();
  const formatTime = React.useMemo(() => modifiedTimeFormatter(locale, today, t), [locale, today, t]);
  const orderedFiles = React.useMemo(() => sortThreadFiles(files, sort, locale), [files, sort, locale]);
  if (!files.length) return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 py-8 text-center text-xs text-muted-foreground">
      <span className="flex size-9 items-center justify-center rounded-full bg-muted">
        <Files className="size-4" aria-hidden />
      </span>
      {t("No files generated in this thread yet.")}
    </div>
  );
  return (
    <div className="@container flex h-full min-h-0 flex-col">
      {/* Rows keep the height of their cards (`auto-rows-max`): a card clips
          its contents, so a row left to shrink would be cut short to fit the
          panel instead of the list scrolling. */}
      <ul aria-label={t("Files in this thread")}
        className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 content-start gap-2 overflow-y-auto p-2 @min-[26rem]:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] @min-[26rem]:gap-2.5 @min-[26rem]:p-2.5">
        {orderedFiles.map((file) => (
          <FileCard
            key={file.path}
            file={file}
            agentSlug={agentSlug}
            modified={formatTime(file.modifiedAt)}
            highlighted={highlightedPath === file.path}
            onOpen={() => onOpen({ name: file.displayName ?? file.name, path: file.path, displayPath: file.displayPath ?? file.path })}
          />
        ))}
      </ul>
    </div>
  );
}

function FileCard({ file, agentSlug, highlighted, modified, onOpen }: {
  file: WorkspaceEntry;
  agentSlug: string;
  highlighted: boolean;
  modified: { iso: string; label: string; fullLabel: string } | null;
  onOpen: () => void;
}) {
  const t = useT();
  const ref = React.useRef<HTMLLIElement>(null);
  const visible = useInView(ref);

  React.useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  const name = file.displayName ?? file.name;
  const displayPath = file.displayPath ?? file.path;
  const fileTitle = modified ? `${displayPath}\n${t("Modified {when}", { when: modified.fullLabel })}` : displayPath;
  const kind = pickRenderer(file);
  const Icon = KIND_ICON[kind];
  return (
    <li ref={ref} style={{ "--file-tint": KIND_TINT_VAR[kind] } as React.CSSProperties}
      className={cn(
        "@container relative flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card transition-[border-color,box-shadow] hover:border-foreground/25 hover:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-ring",
        highlighted && "agent-os-workspace-tree-highlight",
      )}>
      {/* Until a miniature is drawn over it (and for kinds that have none),
          the picture is the kind's icon on a wash of its colour. */}
      <div aria-hidden inert className="pointer-events-none relative flex aspect-[16/10] shrink-0 items-center justify-center overflow-hidden border-b bg-[color-mix(in_oklab,var(--file-tint)_7%,var(--card))]">
        <Icon className="size-7 text-[var(--file-tint)] opacity-75" />
        {visible && <Thumbnail key={file.modifiedAt} file={file} kind={kind} agentSlug={agentSlug} />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 px-2 pt-1.5 pb-2">
        <div className="flex min-w-0 items-start gap-1.5">
          <Icon className="mt-px hidden size-3.5 shrink-0 text-[var(--file-tint)] @min-[7.5rem]:block" aria-hidden />
          <span className="line-clamp-2 min-w-0 text-xs/[1.35] font-medium [overflow-wrap:anywhere]">{name}</span>
        </div>
        <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 text-[10px]/4 text-muted-foreground">
          {modified && <time dateTime={modified.iso} className="whitespace-nowrap tabular-nums">{modified.label}</time>}
          {file.size != null && <span className="hidden whitespace-nowrap tabular-nums @min-[7.5rem]:inline">{formatPreviewBytes(file.size)}</span>}
        </div>
      </div>
      <button type="button" title={fileTitle} aria-label={`${t("Open preview")}: ${name}`}
        onClick={onOpen}
        className="absolute inset-0 cursor-pointer rounded-[inherit] focus:outline-none" />
    </li>
  );
}

function Thumbnail({ file, kind, agentSlug }: { file: WorkspaceEntry; kind: RendererKind; agentSlug: string }) {
  const apiFetch = useWorkspaceApi();
  const workspace = useWorkspaceSlug();
  const { data } = useQuery({
    queryKey: ["thread-file-thumbnail", workspace, agentSlug, file.path, file.modifiedAt, file.size],
    queryFn: ({ signal }) => loadFileThumbnail(apiFetch, agentSlug, file, kind, signal),
    staleTime: Infinity,
    gcTime: 30_000,
    retry: false,
  });
  const blob = data && "blob" in data ? data.blob : null;
  const [url, setUrl] = React.useState("");
  React.useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  if (!data) return null;
  if (data.kind === "image" && url) return (
    // eslint-disable-next-line @next/next/no-img-element -- authenticated in-memory preview
    <img src={url} alt="" className="absolute inset-0 size-full bg-muted object-cover" onError={(e) => { e.currentTarget.hidden = true; }} />
  );
  if (data.kind === "pdf" && url) return (
    <iframe title={file.name} tabIndex={-1} src={`${url}#page=1&toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
      className="absolute top-0 left-0 h-[300%] w-[300%] origin-top-left scale-[0.333333] border-0" />
  );
  // A sheet and a text file are drawn as the top of the file itself, in the
  // app's own colours, fading out where the card cuts them off.
  const page = "absolute inset-0 overflow-hidden bg-background text-[8px]/[1.55] text-foreground/75 after:absolute after:inset-x-0 after:bottom-0 after:h-5 after:bg-linear-to-t after:from-background after:to-transparent";
  if (data.kind === "sheet") return (
    <div className={page}>
      <table className="w-full table-fixed border-collapse"><tbody>
        {data.rows.map((row, i) => (
          <tr key={i} className="first:bg-[color-mix(in_oklab,var(--file-tint)_14%,var(--background))] first:font-semibold first:text-foreground">
            {row.map((cell, j) => <td key={j} className="truncate border-r border-b border-border/70 px-1.5 py-[3px] last:border-r-0">{cell}</td>)}
          </tr>
        ))}
      </tbody></table>
    </div>
  );
  if (data.kind === "text") {
    // Code keeps its indentation and its font. Writing reads as writing: a
    // Markdown heading, or a document's opening line, is set as the title.
    const code = kind === "code";
    return (
      <div className={cn(page, "px-2.5 pt-2", code && "font-mono")}>
        {data.lines.map((line, i) => {
          const heading = code ? false : kind === "markdown" ? /^#{1,6}\s/.test(line) : i === 0;
          return (
            <p key={i} className={cn("truncate", code && "whitespace-pre", heading && "mt-1 mb-0.5 text-[9.5px] font-semibold text-foreground first:mt-0")}>
              {kind === "markdown" ? line.replace(/^#{1,6}\s+/, "") : line}
            </p>
          );
        })}
      </div>
    );
  }
  return null;
}
