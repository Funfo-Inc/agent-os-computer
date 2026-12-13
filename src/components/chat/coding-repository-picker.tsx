"use client";

import { Check, ChevronDown, Folder, FolderPlus, Loader2, Search, X } from "lucide-react";
import * as React from "react";

import { GitRepositoryIcon } from "@/components/icons/git-repository";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { isMacFolder, macFolderName, type RepositoryCursor, type RepositoryList } from "@/lib/chat/coding-repository";
import { useT } from "@/lib/i18n";
import {
  MAC_CODING_FOLDERS_EVENT,
  askMacCodingFolders,
  macCodingFoldersAvailable,
  readMacCodingFolders,
} from "@/lib/mac-app";
import { refreshRemoteMacFolders, removeRemoteMacFolder, useRemoteMacFolders } from "@/lib/remote-mac-folders";

import { MacFolderBrowser } from "./mac-folder-browser";

type Props = {
  agentSlug: string;
  selected: string | null;
  onSelect: (name: string | null) => void;
};

const row = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent";
const heading = "px-2 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground";

/** Whether this window is a Mac app that keeps folders for coding agents. Never on the server's render. */
function useInMacWindow(): boolean {
  return React.useSyncExternalStore(noChange, macCodingFoldersAvailable, () => false);
}
const noChange = () => () => {};

/**
 * Whether folders on the Mac can be picked here: in the Mac app's window, or
 * in a browser on another device that came in by its remote entrance
 * (src/lib/remote-mac-folders.ts). Never on the server's render.
 */
export function useMacCodingFoldersAvailable(): boolean {
  const inWindow = useInMacWindow();
  const remote = useRemoteMacFolders();
  return inWindow || remote.status === "available";
}

/** The folder a folder is in, to look beside it. */
function around(folder: string | undefined): string | undefined {
  if (!folder) return undefined;
  return folder.slice(0, folder.lastIndexOf("/")) || "/";
}

/** `~` for the person's own folder: the part of a path nobody reads. */
export function shortMacFolder(folder: string): string {
  return folder.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
}

/**
 * The folders the person chose for this agent, as the Mac app's window keeps
 * them, and the way to its Finder dialog. Null until the window has answered.
 * A folder the person takes off the list stops being this chat's choice too.
 */
function useMacFolders({ agentSlug, selected, onSelect, enabled }: Props & { enabled: boolean }) {
  const t = useT();
  const [folders, setFolders] = React.useState<string[] | null>(null);
  // Only the picker that opened the dialog takes what was chosen in it.
  const asked = React.useRef(false);
  const latest = React.useRef({ selected, onSelect });
  React.useEffect(() => { latest.current = { selected, onSelect }; });

  React.useEffect(() => {
    if (!enabled) return;
    const onSaid = (event: Event) => {
      const said = readMacCodingFolders((event as CustomEvent<unknown>).detail);
      if (!said) return;
      const mine = (said.agents[agentSlug] ?? []).filter(isMacFolder);
      setFolders(mine);
      const { selected: now, onSelect: select } = latest.current;
      const chosen = asked.current && said.chosen?.agent === agentSlug ? said.chosen.folder : null;
      asked.current = false;
      if (chosen && mine.includes(chosen)) select(chosen);
      else if (isMacFolder(now) && !mine.includes(now)) select(null);
    };
    window.addEventListener(MAC_CODING_FOLDERS_EVENT, onSaid);
    askMacCodingFolders({ do: "read" });
    return () => window.removeEventListener(MAC_CODING_FOLDERS_EVENT, onSaid);
  }, [agentSlug, enabled]);

  const choose = () => {
    asked.current = true;
    askMacCodingFolders({
      do: "choose",
      agent: agentSlug,
      message: t("Choose the folder of one project. The agent's coding tool runs on this Mac and changes the files in it directly."),
      prompt: t("Choose"),
      tooWideTitle: t("Choose a project folder"),
      tooWideText: t("An agent working in this folder could reach every file you have. Choose the folder of one project."),
    });
  };
  const remove = (path: string) => askMacCodingFolders({ do: "remove", agent: agentSlug, path });
  return { folders, choose, remove };
}

/**
 * The same, in a browser on another device that came in by the Mac app's
 * remote entrance: the list is the page's (src/lib/remote-mac-folders.ts),
 * and choosing opens the page's own folder browser instead of the Finder.
 */
function useRemoteFolders({ agentSlug, selected, onSelect, enabled }: Props & { enabled: boolean }) {
  const remote = useRemoteMacFolders();
  const on = enabled && remote.status === "available";
  const folders = React.useMemo(() => (on ? remote.agents[agentSlug] ?? [] : null), [on, remote.agents, agentSlug]);
  const latest = React.useRef({ selected, onSelect });
  React.useEffect(() => { latest.current = { selected, onSelect }; });
  React.useEffect(() => {
    const { selected: now, onSelect: select } = latest.current;
    if (folders && isMacFolder(now) && !folders.includes(now)) select(null);
  }, [folders]);
  const remove = (path: string) => void removeRemoteMacFolder(agentSlug, path);
  // Beside the folder chosen last, where the next project most often is.
  const start = around(folders?.[0] ?? Object.values(remote.agents).flat()[0]);
  return { on, folders, remove, start };
}

/**
 * What a coding agent works on for this message: a repository from the
 * agent's GitHub (`github`), or in the Mac app a folder on the Mac
 * (docs/mac-coding-folder.md). One of the two is always offered.
 */
export function CodingRepositoryPicker(props: Props & { disabled?: boolean; github: boolean }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [browsing, setBrowsing] = React.useState(false);
  const inWindow = useInMacWindow();
  const windowFolders = useMacFolders({ ...props, enabled: inWindow });
  const remote = useRemoteFolders({ ...props, enabled: !inWindow });
  const onMac = inWindow || remote.on;
  const mac = inWindow
    ? windowFolders
    : { folders: remote.folders, remove: remote.remove, choose: () => setBrowsing(true) };
  const folder = isMacFolder(props.selected) ? props.selected : null;
  const empty = onMac ? (props.github ? t("Select folder or repository") : t("Select folder")) : t("Select repository");
  const label = folder ? macFolderName(folder) : props.selected ?? empty;
  const select = (name: string | null) => { props.onSelect(name); setOpen(false); };
  // From another device, a folder chosen at the Mac meanwhile shows when the menu opens.
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next && remote.on) void refreshRemoteMacFolders();
  };
  return (<>
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={
        <Button type="button" size="sm" variant="ghost" disabled={props.disabled}
          title={props.selected ?? empty}
          aria-label={folder ? t("Folder: {name}", { name: folder })
            : props.selected ? t("Repository: {name}", { name: props.selected }) : empty}
          className="h-8 min-w-0 max-w-full gap-1.5 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:h-11" />
      }>
        {folder || (onMac && !props.selected)
          ? <Folder aria-hidden="true" className="size-4 shrink-0" />
          : <GitRepositoryIcon className="size-4 shrink-0" />}
        <span className="truncate">{label}</span>
        <ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-1.5rem)] gap-0 p-1.5">
        {open && <>
          {onMac && props.selected && <button type="button" className={row} onClick={() => select(null)}>
            {folder ? t("Clear folder") : t("Clear repository")}
          </button>}
          {onMac && <>
            {props.github && <p className={heading}>{t("On this Mac")}</p>}
            <div className="max-h-[min(12rem,30dvh)] overflow-y-auto">
              {(mac.folders ?? []).map((path) => <div key={path} className="group/folder relative">
                <button type="button" className={row + " pe-8"} aria-pressed={path === folder} title={path}
                  onClick={() => select(path)}>
                  <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{macFolderName(path)}</span>
                    <span className="block truncate text-[11px] leading-4 text-muted-foreground">{shortMacFolder(path)}</span>
                  </span>
                  {path === folder && <Check aria-hidden="true" className="size-4 shrink-0" />}
                </button>
                {path !== folder && <button type="button" onClick={() => mac.remove(path)}
                  title={t("Remove from the list")}
                  aria-label={t("Remove {name} from the list", { name: macFolderName(path) })}
                  className="absolute end-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover/folder:opacity-100 [@media(pointer:coarse)]:opacity-100">
                  <X aria-hidden="true" className="size-3.5" />
                </button>}
              </div>)}
            </div>
            {/* The Finder dialog is the window's own sheet, and the browser a dialog: the menu would only sit under it. */}
            <button type="button" className={row} onClick={() => { mac.choose(); setOpen(false); }}>
              <FolderPlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              {t("Choose a folder on this Mac…")}
            </button>
            {props.github && <p className={heading + " mt-1 border-t pt-2.5"}>{t("From GitHub")}</p>}
          </>}
          {props.github && <RepositoryMenu agentSlug={props.agentSlug} clearable={!onMac}
            selected={folder ? null : props.selected} onSelect={select} />}
        </>}
      </PopoverContent>
    </Popover>
    {remote.on && <MacFolderBrowser open={browsing} onOpenChange={setBrowsing} agentSlug={props.agentSlug}
      start={remote.start} onChosen={(chosen) => { props.onSelect(chosen); setBrowsing(false); }} />}
  </>);
}

function RepositoryMenu({ agentSlug, selected, onSelect, clearable }: Props & { clearable: boolean }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [query, setQuery] = React.useState("");
  const [cursor, setCursor] = React.useState<RepositoryCursor>({ page: 1, installationPage: 1 });
  const [next, setNext] = React.useState<RepositoryCursor | null>(null);
  const [names, setNames] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(true);
  const [error, setError] = React.useState("");
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      setBusy(true);
      setError("");
      try {
        const params = new URLSearchParams({ page: String(cursor.page), installationPage: String(cursor.installationPage) });
        const response = await apiFetch(`/api/agents/${encodeURIComponent(agentSlug)}/github-repositories?${params}`, {
          cache: "no-store", signal: ctrl.signal,
        });
        const data = await response.json();
        if (ctrl.signal.aborted) return;
        if (!response.ok) {
          setError(data.error || "unavailable");
          return;
        }
        const list: RepositoryList = data;
        setNames((prev) => [...new Set([...prev, ...list.repositories])]);
        setNext(list.next);
      } catch {
        if (!ctrl.signal.aborted) setError("unavailable");
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => ctrl.abort();
  }, [agentSlug, apiFetch, cursor, attempt]);

  // Search the rest of the account too. Closing the menu aborts the current
  // request, and clearing the search switches back to paging by hand.
  const search = query.trim().toLowerCase();
  React.useEffect(() => {
    if (search && next && !busy && !error) setCursor(next);
  }, [busy, error, next, search]);
  const matches = names.filter((name) => name.toLowerCase().includes(search));
  return <>
    <label className="mb-1 flex items-center gap-2 border-b px-2 py-2 text-muted-foreground">
      <Search aria-hidden="true" className="size-4" />
      <input type="search" aria-label={t("Search repositories")} placeholder={t("Search repositories")}
        className="w-full bg-transparent text-sm text-foreground outline-none" value={query}
        onChange={(event) => setQuery(event.target.value)} />
    </label>
    {clearable && selected && <button type="button" className={row} onClick={() => onSelect(null)}>{t("Clear repository")}</button>}
    <div className="max-h-[min(16rem,40dvh)] overflow-y-auto">
      {matches.map((name) => <button type="button" key={name} className={row}
        aria-pressed={name === selected} onClick={() => onSelect(name)}>
        <span className="min-w-0 flex-1 break-all">{name}</span>
        {name === selected && <Check aria-hidden="true" className="size-4 shrink-0" />}
      </button>)}
    </div>
    {busy && <p role="status" className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
      <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />{t("Loading repositories…")}
    </p>}
    {!busy && error && <div role="status" className="space-y-1 px-2 py-2 text-xs text-muted-foreground">
      <p>{error === "disconnected" ? t("Connect GitHub to this agent to choose a repository.")
        : error === "update_mac" ? t("Update the Mac app to list repositories.")
        : t("Couldn’t load repositories.")}</p>
      <Button type="button" size="sm" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>{t("Retry")}</Button>
    </div>}
    {!busy && !error && !next && matches.length === 0 && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
      {search ? t("No matching repositories.") : t("No repositories available to this account.")}
    </p>}
    {!busy && !error && next && !search && <button type="button" className={row} onClick={() => setCursor(next)}>
      {t("Load more repositories")}
    </button>}
  </>;
}
