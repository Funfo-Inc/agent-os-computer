"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Moon,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import * as React from "react";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { Button } from "@/components/ui/button";
import { AgentIcon } from "@/components/icons/emblems";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { formatBytes } from "@/lib/files/format-size";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type {
  BrowserEntry,
  BrowseLocation,
  BrowseRequest,
  BrowseResult,
  FileAgent,
  FileSort,
} from "@/lib/files/browser-types";

export type FileBrowserProps = {
  agents: FileAgent[];
  callerUserId: string | null;
  initialAgentSlug?: string;
  /**
   * With `onOpenAgent`, the agent list lives outside (Drive lists the agents
   * in the shell's nav): the open agent comes from `agentSlug`, every change
   * of agent goes out through `onOpenAgent`, and the browser drops its own
   * column of agents (a phone keeps the picker above the files). Without it,
   * the browser keeps its own column (the dialog).
   */
  agentSlug?: string | null;
  onOpenAgent?: (agentSlug: string | null) => void;
  queryScope: string;
  load: (request: BrowseRequest, signal: AbortSignal) => Promise<BrowseResult>;
  renderPreview: (file: BrowserEntry) => React.ReactNode;
  renderActions: (file: BrowserEntry) => React.ReactNode;
};

const ROOT_LABELS = {
  personal: "Your files",
  legacy: "Older files",
  reference: "Shared reference",
  skills: "Skills",
};

/** "modified" orders by the Modified column, so it reads as "updated", not
 * "newest" (which the Projects menu uses for creation time). */
const SORT_LABELS: Record<FileSort, string> = {
  modified: "Recently updated",
  name: "Name (A–Z)",
  size: "Largest first",
};

export function fileBreadcrumbs(
  path: string,
): Array<{ path: string; name: string; root?: string }> {
  if (!path) return [];
  const parts = path.split("/");
  const personal = parts[0] === "users";
  const rootLength = personal ? 3 : 1;
  const base = parts.slice(0, rootLength).join("/");
  return [
    {
      path: base,
      name: personal
        ? "Your files"
        : parts[0] === "reference"
          ? "Shared reference"
          : "Skills",
      root: base,
    },
    ...parts.slice(rootLength).map((name, i) => ({
      name,
      path: parts.slice(0, rootLength + i + 1).join("/"),
    })),
  ];
}

/** Shared, read-only browser. Production supplies authorized data and the same
 * viewer as chat; the development fixture supplies sample data to this UI. */
export function FileBrowser({
  agents,
  callerUserId,
  initialAgentSlug,
  agentSlug = null,
  onOpenAgent,
  queryScope,
  load,
  renderPreview,
  renderActions,
}: FileBrowserProps) {
  const t = useT();
  const { locale } = useLocale();
  const listsAgentsOutside = onOpenAgent !== undefined;
  const startAgent = listsAgentsOutside ? agentSlug : (initialAgentSlug ?? null);
  const [location, setLocation] = React.useState<BrowseLocation>(
    startAgent ? { agent: startAgent, path: "" } : null,
  );
  const [history, setHistory] = React.useState<BrowseLocation[]>([]);
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<FileSort>("modified");
  const [offset, setOffset] = React.useState(0);
  const [selection, setSelection] = React.useState<string | null>(null);
  const [showPreview, setShowPreview] = React.useState(true);
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setOffset(0);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  const request = React.useMemo(
    () => ({ location, query, sort, offset }),
    [location, query, sort, offset],
  );
  const listing = useQuery({
    queryKey: ["agent-files", queryScope, request],
    queryFn: ({ signal }) => load(request, signal),
    enabled: agents.length > 0,
    staleTime: 15_000,
    gcTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const entries = listing.data?.entries ?? [];
  const selected =
    entries.find(
      (e) => e.type === "file" && `${e.agentSlug}:${e.path}` === selection,
    ) ?? null;
  const agent = agents.find((a) => a.slug === location?.agent);
  const bySlug = new Map(agents.map((a) => [a.slug, a]));
  const owned = agents.filter((a) => a.ownerUserId === callerUserId);
  const shared = agents.filter((a) => a.ownerUserId !== callerUserId);
  const error = listing.error as (Error & { asleep?: boolean }) | null;
  const crumbs = fileBreadcrumbs(location?.path ?? "");
  const folderName = (name: string) =>
    listing.data?.folderNames?.[name] ??
    (/^[\da-f]{8}-[\da-f-]{27}$/i.test(name)
      ? t("Conversation {id}", { id: name.slice(0, 8) })
      : name);
  const label = (entry: BrowserEntry) =>
    entry.rootLabel ? t(ROOT_LABELS[entry.rootLabel]) : folderName(entry.name);
  function navigate(next: BrowseLocation, back = false) {
    if (!back) setHistory((items) => [...items, location]);
    setLocation(next);
    setOffset(0);
    setSelection(null);
    setSearch("");
    setQuery("");
    // Another agent (Back, the "Files" crumb): the address follows, so the
    // nav highlights it. Its echo below finds the browser already there.
    if (onOpenAgent && (next?.agent ?? null) !== agentSlug) {
      onOpenAgent(next?.agent ?? null);
    }
  }
  // An agent picked in the nav (or the address changed by the browser's own
  // back button) opens at its top folder. Only a change of `agentSlug` counts:
  // while the address catches up with `navigate`, the old value must not pull
  // the browser back.
  const seenAgentSlug = React.useRef(agentSlug);
  React.useEffect(() => {
    if (!listsAgentsOutside || seenAgentSlug.current === agentSlug) return;
    seenAgentSlug.current = agentSlug;
    if ((location?.agent ?? null) !== agentSlug) {
      navigate(agentSlug ? { agent: agentSlug, path: "" } : null);
    }
    // `navigate` and `location` are read for this change only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentSlug, listsAgentsOutside]);
  const allLabel = t(listsAgentsOutside ? "All agents" : "Recent files");
  function up() {
    if (!location) return;
    navigate(
      crumbs.length > 1
        ? { agent: location.agent, path: crumbs[crumbs.length - 2]!.path }
        : location.path
          ? { agent: location.agent, path: "" }
          : null,
    );
  }
  const date = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(locale, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(value))
      : "—";
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2.5 sm:px-4">
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={!history.length}
          aria-label={t("Back")}
          title={t("Back")}
          onClick={() => {
            const previous = history[history.length - 1]!;
            setHistory((items) => items.slice(0, -1));
            navigate(previous, true);
          }}
        >
          <ArrowLeft className="size-4" />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={!location}
          aria-label={t("Parent folder")}
          title={t("Parent folder")}
          onClick={up}
        >
          <ArrowUp className="size-4" />
        </Button>
        <div className="relative order-first w-full flex-[1_0_100%] sm:order-none sm:w-auto sm:min-w-36 sm:flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-8 text-base md:text-xs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(
              location ? "Search this folder" : "Search files across agents",
            )}
            aria-label={t("Search files")}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="outline" aria-label={t("Sort files")} />}
            className="ml-auto gap-1.5 text-xs sm:ml-0"
          >
            <ArrowDownUp className="size-3.5 text-muted-foreground" />
            <span className="max-w-32 truncate">{t(SORT_LABELS[sort])}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(next) => {
                setSort(next as FileSort);
                setOffset(0);
              }}
            >
              {(Object.keys(SORT_LABELS) as FileSort[]).map((key) => (
                <DropdownMenuRadioItem key={key} value={key} closeOnClick>
                  {t(SORT_LABELS[key])}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => void listing.refetch()}
          disabled={listing.isFetching || !agents.length}
          title={t("Refresh")}
          aria-label={t("Refresh")}
        >
          <RefreshCw
            className={cn("size-4", listing.isFetching && "animate-spin")}
          />
        </Button>
      </div>
      {/* A phone has no room for the list beside the files. Drive lists the
          agents in its menu too, but the menu is a drawer there. */}
      <div className="shrink-0 border-b px-3 py-2 md:hidden">
        <PhoneAgentPicker
          value={location?.agent ?? null}
          allLabel={allLabel}
          allIcon={listsAgentsOutside ? "agents" : "recent"}
          owned={owned}
          shared={shared}
          onChange={(slug) =>
            navigate(slug ? { agent: slug, path: "" } : null)
          }
        />
      </div>
      <div className="flex min-h-0 flex-1">
        {!listsAgentsOutside && (
          <nav
            aria-label={t("File locations")}
            className="hidden w-48 shrink-0 overflow-y-auto border-r bg-muted/20 p-2 md:block"
          >
            <button
              type="button"
              onClick={() => navigate(null)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-muted",
                !location && "bg-muted font-medium",
              )}
            >
              <Clock3 className="size-4" />
              {t("Recent files")}
            </button>
            {[
              { name: "My agents", items: owned },
              { name: "Shared agents", items: shared },
            ].map(
              (group) =>
                group.items.length > 0 && (
                  <div key={group.name} className="mt-5">
                    <p className="mb-1 px-2 text-[10px] font-medium text-muted-foreground">
                      {t(group.name)}
                    </p>
                    {group.items.map((a) => (
                      <button
                        key={a.slug}
                        type="button"
                        title={a.name}
                        onClick={() => navigate({ agent: a.slug, path: "" })}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-muted",
                          a.slug === location?.agent && "bg-muted font-medium",
                        )}
                      >
                        <span className="size-5 shrink-0">
                          <AgentAvatar slug={a.slug} name={a.name} px={20} />
                        </span>
                        <span className="truncate">{a.name}</span>
                      </button>
                    ))}
                  </div>
                ),
            )}
          </nav>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <nav
            aria-label={t("Folder path")}
            className="flex min-h-10 shrink-0 items-center gap-1 overflow-x-auto border-b px-3 text-xs text-muted-foreground"
          >
            <button
              type="button"
              className="shrink-0 rounded px-1 py-1 hover:bg-muted"
              onClick={() => navigate(null)}
            >
              {t("Files")}
            </button>
            {agent && (
              <>
                <ChevronRight className="size-3 shrink-0" />
                <button
                  type="button"
                  className="max-w-48 shrink-0 truncate rounded px-1 py-1 hover:bg-muted"
                  onClick={() => navigate({ agent: agent.slug, path: "" })}
                >
                  {agent.name}
                </button>
              </>
            )}
            {!location && (
              <>
                <ChevronRight className="size-3 shrink-0" />
                <span className="shrink-0">{allLabel}</span>
              </>
            )}
            {crumbs.map((c) => (
              <React.Fragment key={c.path}>
                <ChevronRight className="size-3 shrink-0" />
                <button
                  type="button"
                  className="max-w-52 shrink-0 truncate rounded px-1 py-1 hover:bg-muted"
                  title={c.root ? t(c.name) : folderName(c.name)}
                  onClick={() =>
                    navigate({ agent: location!.agent, path: c.path })
                  }
                >
                  {c.root ? t(c.name) : folderName(c.name)}
                </button>
              </React.Fragment>
            ))}
          </nav>
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <div
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col",
                selected && showPreview && "max-lg:flex-[0_1_50%]",
              )}
            >
              <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_64px] gap-3 border-b px-4 py-2 text-[10px] text-muted-foreground xl:grid-cols-[minmax(0,1fr)_64px_100px]">
                <span>{t("Name")}</span>
                <span className="text-right">{t("Size")}</span>
                <span className="hidden text-right xl:block">
                  {t("Modified")}
                </span>
              </div>
              <div
                className="min-h-0 flex-1 overflow-y-auto p-1.5"
                aria-busy={listing.isFetching}
              >
                {!agents.length ? (
                  <BrowserEmpty
                    icon={<FolderOpen className="size-7" />}
                    text={t("No accessible agents")}
                  />
                ) : listing.isPending ? (
                  <BrowserEmpty
                    icon={<Loader2 className="size-6 animate-spin" />}
                    text={t("Loading files…")}
                  />
                ) : error ? (
                  <div role="status">
                    <BrowserEmpty
                      icon={
                        error.asleep ? (
                          <Moon className="size-7" />
                        ) : (
                          <FolderOpen className="size-7" />
                        )
                      }
                      text={t(
                        error.asleep
                          ? "Files appear once the agent computer is awake."
                          : "Could not load files. Try again when the agent computer is ready.",
                      )}
                    />
                    {!error.asleep && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mx-auto flex"
                        onClick={() => void listing.refetch()}
                      >
                        {t("Retry")}
                      </Button>
                    )}
                  </div>
                ) : !entries.length ? (
                  <BrowserEmpty
                    icon={<FolderOpen className="size-7" />}
                    text={t(query ? "No matching files" : "No files yet")}
                  />
                ) : (
                  entries.map((entry) => {
                    const key = `${entry.agentSlug}:${entry.path}`;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={
                          entry.type === "file" ? selection === key : undefined
                        }
                        title={label(entry)}
                        onClick={() => {
                          if (entry.type === "directory")
                            navigate({
                              agent: entry.agentSlug,
                              path: entry.path,
                            });
                          else {
                            setSelection(key);
                            setShowPreview(true);
                          }
                        }}
                        className={cn(
                          "grid w-full grid-cols-[minmax(0,1fr)_64px] items-center gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors hover:bg-muted/70 xl:grid-cols-[minmax(0,1fr)_64px_100px]",
                          selection === key && "bg-muted",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          {entry.type === "directory" ? (
                            <Folder className="size-5 shrink-0 text-amber-500" />
                          ) : (
                            <FileText className="size-5 shrink-0 text-muted-foreground" />
                          )}
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-medium">
                              {label(entry)}
                            </span>
                            <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                              {!location
                                ? bySlug.get(entry.agentSlug)?.name
                                : entry.type === "directory"
                                  ? t("Folder")
                                  : entry.name.split(".").pop()?.toUpperCase()}
                              {!location &&
                                ` · ${t(entry.area === "personal" ? "Your files" : "Shared reference")}`}
                            </span>
                          </span>
                        </span>
                        <span className="text-right text-[11px] tabular-nums text-muted-foreground">
                          {entry.size === null ? "—" : formatBytes(entry.size)}
                        </span>
                        <span className="hidden text-right text-[10px] text-muted-foreground xl:block">
                          {date(entry.modifiedAt)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            {selected && showPreview && (
              <aside
                aria-label={t("File preview")}
                className="flex min-h-0 min-w-0 flex-1 flex-col border-t bg-muted/10 lg:w-[42%] lg:flex-none lg:border-t-0 lg:border-l"
              >
                <div className="flex shrink-0 items-center gap-2 border-b p-3">
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-xs font-medium"
                      title={selected.name}
                    >
                      {selected.name}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                      {bySlug.get(selected.agentSlug)?.name} ·{" "}
                      {formatBytes(selected.size ?? 0)}
                    </p>
                  </div>
                  {renderActions(selected)}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("Close preview")}
                    title={t("Close preview")}
                    onClick={() => setShowPreview(false)}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  {renderPreview(selected)}
                </div>
              </aside>
            )}
          </div>
          <div
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-[10px] text-muted-foreground"
            aria-live="polite"
          >
            <span>
              {listing.data
                ? t(
                    listing.data.total === 1 ? "{count} item" : "{count} items",
                    { count: listing.data.total },
                  )
                : t("Only files you can access")}
            </span>
            {listing.data?.partial && (
              <span>
                {t("Some files are omitted. Open an agent folder to see more.")}
              </span>
            )}
            <div className="flex gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px]"
                disabled={offset === 0 || listing.isFetching}
                onClick={() => {
                  setOffset(Math.max(0, offset - 100));
                  setSelection(null);
                }}
              >
                {t("Previous")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px]"
                disabled={
                  listing.data?.nextOffset == null || listing.isFetching
                }
                onClick={() => {
                  setOffset(listing.data!.nextOffset!);
                  setSelection(null);
                }}
              >
                {t("Next")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BrowserEmpty({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-xs text-muted-foreground">
      {icon}
      <p className="max-w-xs">{text}</p>
    </div>
  );
}

/**
 * The agent picker above the files on a phone, where there is no room for the
 * column of agents. The app's own dropdown, not the browser's select: it
 * follows the theme, and each agent carries its avatar as it does in the
 * column. Agents someone else owns follow under "Shared agents" only when the
 * person also has their own, as Drive's menu does.
 */
function PhoneAgentPicker({
  value,
  allLabel,
  allIcon,
  owned,
  shared,
  onChange,
}: {
  /** The open agent's slug; `null` for the "all" row. */
  value: string | null;
  allLabel: string;
  /** Drive's "All agents" wears the agents mark; the dialog's "Recent files" a clock. */
  allIcon: "agents" | "recent";
  owned: FileAgent[];
  shared: FileAgent[];
  onChange: (agentSlug: string | null) => void;
}) {
  const t = useT();
  const current = value
    ? [...owned, ...shared].find((a) => a.slug === value)
    : undefined;
  const AllIcon = allIcon === "agents" ? AgentIcon : Clock3;
  const groups = [
    { name: "My agents", items: owned },
    { name: "Shared agents", items: shared },
  ].filter((group) => group.items.length > 0);
  const titled = groups.length > 1;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            aria-label={t("Choose an agent")}
            className="h-9 w-full justify-between gap-2 px-2.5 font-normal"
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          {value ? (
            <span aria-hidden className="size-5 shrink-0">
              <AgentAvatar slug={value} name={current?.name ?? value} px={20} />
            </span>
          ) : (
            <AllIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate text-sm">
            {value ? (current?.name ?? value) : allLabel}
          </span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(22rem,var(--available-height))]"
      >
        <DropdownMenuRadioGroup
          value={value ?? ""}
          onValueChange={(next) => onChange(next ? String(next) : null)}
        >
          <DropdownMenuRadioItem value="" closeOnClick className="gap-2 py-2">
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center">
              <AllIcon className="size-4 text-muted-foreground" />
            </span>
            <span className="truncate">{allLabel}</span>
          </DropdownMenuRadioItem>
          {groups.map((group) => (
            <DropdownMenuGroup key={group.name}>
              {titled ? (
                <DropdownMenuLabel className="mt-1">{t(group.name)}</DropdownMenuLabel>
              ) : null}
              {group.items.map((a) => (
                <DropdownMenuRadioItem
                  key={a.slug}
                  value={a.slug}
                  closeOnClick
                  className="gap-2 py-2"
                >
                  <span aria-hidden className="size-5 shrink-0">
                    <AgentAvatar slug={a.slug} name={a.name} px={20} />
                  </span>
                  <span className="truncate">{a.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
