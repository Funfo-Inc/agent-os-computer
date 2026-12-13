"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  Laptop,
  Loader2,
  Plus,
  Search,
  SquareArrowOutUpRight,
} from "lucide-react";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { AgentComputerIcon, InviteMemberIcon } from "@/components/icons/emblems";
import { AgentOsCloudMark } from "@/components/icons/agent-os-cloud-mark";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import {
  useActiveWorkspace,
  type WorkspaceSummary,
} from "@/components/settings/use-active-workspace";
import { CreateComputerDialog } from "@/components/runtime/create-computer-dialog";
import {
  useMacCloudComputers,
  useMacLocalComputers,
  useMacPlace,
  useMacWindows,
} from "@/components/shell/mac-place-switch";
import { macComputerRunState, switcherOrder, workspaceRunState } from "@/components/workspace-run-state";
import { YourMacsGroup, useYourMacs } from "@/components/your-macs";
import {
  SWITCHER_SEARCH_MIN_COUNT,
  filterWorkspaces,
} from "@/components/workspace-switcher-search";
import {
  DEFAULT_MODULE_ID,
  buildModuleUrl,
  updateShellUrl,
} from "@/components/shell/navigation";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { openMacWindow, showMacPlace, type MacPlace } from "@/lib/mac-app";
import { isLocalEdition } from "@/lib/local-edition";
import { NEW_CLOUD_COMPUTER_PATH } from "@/lib/workspace-creation";

/**
 * Sidebar header dropdown that combines the active-workspace badge with
 * the workspace-switching, invite shortcut, settings shortcut, create-
 * workspace, and sign-out actions.
 *
 * Replaces the hard-coded "Agent OS / F" decorative dropdown that used to
 * live inline in the application shell.
 */
export function WorkspaceSwitcher({
  isCollapsed = false,
  variant = "sidebar",
}: {
  isCollapsed?: boolean;
  variant?: "sidebar" | "header";
}) {
  const t = useT();
  const router = useRouter();
  const workspaceSlug = useWorkspaceSlug();
  const { active, workspaces, loading, error, refresh, canCreateWorkspace } = useActiveWorkspace();
  // Live sleep state exists only for the workspace you're in (one shared poll
  // of /api/runtime/status). Every other row falls back to the DB flag the
  // idle sweep maintains — see workspaceRunState.
  const liveRunState = useRuntimeSleeping();

  const [switching, setSwitching] = React.useState<string | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const place = useMacPlace();
  const fromMac = place === "mac";
  const cloudList = useMacCloudComputers(fromMac && menuOpen);
  // The other way round: the cloud's menu names this Mac's computers.
  const macList = useMacLocalComputers(place === "cloud" && menuOpen);
  const macWindows = useMacWindows();
  // In a browser on the cloud: the person's Macs that can be used from here.
  const yourMacs = useYourMacs(!place && !isLocalEdition() && menuOpen);
  const searchRef = React.useRef<HTMLInputElement>(null);

  // Refresh on a window event so other surfaces (settings, accept page)
  // can broadcast their own membership changes without prop-drilling a
  // store through here.
  React.useEffect(() => {
    const onChange = () => void refresh();
    window.addEventListener("agent-os:workspaces-changed", onChange);
    window.addEventListener("agent-os:runtime-created", onChange);
    return () => {
      window.removeEventListener("agent-os:workspaces-changed", onChange);
      window.removeEventListener("agent-os:runtime-created", onChange);
    };
  }, [refresh]);

  // Switching lands on the new workspace's HQ, never on the path you were
  // reading. Carrying the suffix across (what this used to do) only works for
  // the handful of routes that are pure module segments — everything deeper is
  // scoped to the workspace you just left: a project id, an agent slug, a feed
  // group, a ticket. Those ids don't exist in the workspace you switched to, so
  // the old behaviour reliably landed people on a not-found for a page they had
  // never opened.
  const onSwitch = (workspace: { id: string; slug: string }) => {
    if (active?.id === workspace.id || workspaceSlug === workspace.slug) return;
    setSwitching(workspace.id);
    router.push(buildModuleUrl(workspace.slug, DEFAULT_MODULE_ID));
  };

  const prefetchWorkspacePath = React.useCallback(
    (path: string) => {
      if (!workspaceSlug) return;
      router.prefetch(`/${workspaceSlug}${path}`);
    },
    [router, workspaceSlug],
  );

  // The list scrolls on its own so Create / Settings / Invite stay in view
  // however many agent computers someone belongs to. It mounts on every open,
  // so this runs once per open: bring the one you're in into view when it sits
  // below the fold (the list sorts by run state and age, not current-first).
  const scrollCurrentIntoView = React.useCallback((list: HTMLDivElement | null) => {
    if (!list) return;
    requestAnimationFrame(() => {
      const current = list.querySelector<HTMLElement>("[data-current]");
      if (!current) return;
      const bottom = current.offsetTop + current.offsetHeight;
      if (bottom > list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    });
  }, []);

  const runStateOf = (w: WorkspaceSummary) =>
    workspaceRunState({
      status: w.status,
      sleeping: w.sleeping,
      live: w.id === active?.id ? liveRunState : null,
    });
  // The local row stays in its own group. Only computers belonging to the
  // displayed edition can use its live poll, active checkmark and router.
  const list = fromMac ? (cloudList?.state === "ready" ? cloudList.computers : []) : workspaces;
  const listRunState = fromMac ? workspaceRunState : runStateOf;
  const orderedWorkspaces = switcherOrder(list, listRunState);
  const showSearch = list.length >= SWITCHER_SEARCH_MIN_COUNT;
  const visibleWorkspaces = showSearch ? filterWorkspaces(orderedWorkspaces, query) : orderedWorkspaces;
  /** An agent computer's first page, on the copy with this origin. */
  const addressOf = (origin: string, computer: WorkspaceSummary) =>
    `${origin}/${encodeURIComponent(computer.slug)}${buildModuleUrl(DEFAULT_MODULE_ID)}`;
  const selectListedComputer = (computer: WorkspaceSummary) => {
    if (!fromMac) return onSwitch(computer);
    if (cloudList?.state === "ready") {
      // The window handles cross-place navigation, including its recording guard.
      window.location.assign(addressOf(cloudList.origin, computer));
    }
  };
  // One of this Mac's computers, picked in the cloud's menu. With one
  // computer there, as nearly always, the window returns to the page it
  // left on this Mac; with more, it opens the one that was picked.
  const selectMacComputer = (computer: WorkspaceSummary) => {
    if (macList?.state === "ready" && macList.computers.length > 1) {
      window.location.assign(addressOf(macList.origin, computer));
    } else {
      showMacPlace("mac");
    }
  };
  // Each row's second action in a Mac app that opens more than one window:
  // the computer in a window of its own, beside this one. The address is
  // worked out at the click: the rows are also made on the server, where
  // there is no `window` to ask for this page's origin.
  const besideThisWindow = (to: MacPlace, address: () => string | undefined) =>
    macWindows
      ? () => {
          openMacWindow(to, address());
          setMenuOpen(false);
        }
      : undefined;

  const isInitialLoading = loading && !active;
  const activeName = active?.name ?? t("No agent computer");
  const localEdition = isLocalEdition();
  const canCreateCloud = fromMac
    ? cloudList?.state === "ready" && cloudList.canCreateWorkspace === true
    : !localEdition && canCreateWorkspace && !error;
  const localCreateItem = localEdition && !loading && !error && !workspaces.length && (
    <DropdownMenuItem onClick={() => setCreateOpen(true)}>
      <Plus aria-hidden className="size-4" />
      {t("Create agent computer")}
    </DropdownMenuItem>
  );

  return (
    <>
      <DropdownMenu
        open={menuOpen}
        // The list (and each row's sleeping flag) is otherwise a page-load
        // snapshot; re-read it on open so the dots reflect the sweep's latest
        // tick rather than whenever the shell mounted.
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (!open) return;
          setQuery("");
          void refresh();
        }}
      >
        <div className={cn(
          "flex w-full min-w-0 items-center px-1 group-data-[collapsible=icon]:justify-center",
          variant === "sidebar" && "px-0",
        )}>
          <DropdownMenuTrigger
            aria-label={`${t("Agent computers")}: ${activeName}`}
            render={
              <Button
                variant="ghost"
                className={cn(
                  "flex h-8 w-full min-w-0 items-center justify-start gap-1.5 px-2! py-0! hover:bg-sidebar-accent",
                  variant === "header" && "h-11 text-left",
                  variant === "sidebar" && "h-9 w-fit max-w-full gap-2 ps-1! pe-1.5! focus-visible:ring-inset",
                )}
              />
            }
          >
            {variant === "sidebar" && (
              <BrandMark px={26} className="size-[26px] shrink-0" />
            )}
            {!isCollapsed && (
              <>
                {isInitialLoading ? (
                  <Skeleton className="h-5 w-24 rounded-md" />
                ) : (
                  <span className="min-w-0">
                    {variant === "header" ? (
                      <span className="block truncate text-[10px] font-normal leading-tight text-muted-foreground">
                        {t("Agent computer")}
                      </span>
                    ) : null}
                    <span className="block truncate font-semibold">{activeName}</span>
                  </span>
                )}
                {isInitialLoading ? (
                  <Skeleton className="ml-auto size-3 shrink-0 rounded-sm" />
                ) : (
                  <ChevronDown className="ml-auto size-3 shrink-0 text-muted-foreground" />
                )}
              </>
            )}
          </DropdownMenuTrigger>
        </div>

        <DropdownMenuContent
          className="min-w-72 max-w-[calc(100vw-1rem)] rounded-lg max-md:[&_[data-slot=dropdown-menu-item]]:min-h-11"
          side="bottom"
          align="center"
          onKeyDown={(event) => {
            // Typing while a row has focus (the pointer moved focus onto it)
            // goes to the search box instead of the menu's first-letter jump.
            // Focusing it during keydown makes the browser insert the
            // character there.
            const search = searchRef.current;
            if (!search || event.target === search) return;
            if (event.key.length !== 1 || event.key === " ") return;
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            event.preventBaseUIHandler();
            search.focus();
          }}
        >
          {place && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuLabel className={sectionLabel}>
                  <Laptop className="size-3.5" />
                  {t("This Mac")}
                </DropdownMenuLabel>
                {fromMac ? (
                  workspaces.length ? workspaces.map((w) => (
                    <ComputerMenuItem
                      key={w.id}
                      computer={w}
                      state={runStateOf(w)}
                      current={w.id === active?.id}
                      switching={switching === w.id}
                      onSelect={() => onSwitch(w)}
                      onNewWindow={besideThisWindow("mac", () => addressOf(window.location.origin, w))}
                    />
                  )) : <MenuHint>{loading ? t("Loading…") : t("No agent computer")}</MenuHint>
                ) : !macList ? (
                  <MenuHint>{t("Loading…")}</MenuHint>
                ) : macList.state !== "unsupported" && macList.computers.length ? (
                  // This Mac's computers by name, as the window read them.
                  macList.computers.map((w) => (
                    <ComputerMenuItem
                      key={w.id}
                      computer={w}
                      state={macComputerRunState(macList.state, w)}
                      current={false}
                      switching={false}
                      onSelect={() => selectMacComputer(w)}
                      onNewWindow={besideThisWindow("mac", () =>
                        macList.state === "ready" ? addressOf(macList.origin, w) : undefined,
                      )}
                    />
                  ))
                ) : (
                  // No names: an older Mac app, or a Mac with no computer yet.
                  <DropdownMenuItem onClick={() => showMacPlace("mac")}>
                    {t("Open This Mac")}
                  </DropdownMenuItem>
                )}
                {localCreateItem}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            <DropdownMenuLabel className={sectionLabel}>
              {place ? <><AgentOsCloudMark className="size-3.5" />Agent OS Cloud</> : t("Agent computers")}
            </DropdownMenuLabel>
            {showSearch ? (
              <div className="relative px-1 pb-1">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-3.5 top-[calc(50%-0.125rem)] size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <SwitcherSearchField
                  open={menuOpen}
                  inputRef={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter takes the top match, as clicking it would.
                    if (event.key === "Enter") {
                      event.preventDefault();
                      const first = visibleWorkspaces[0];
                      if (!first) return;
                      selectListedComputer(first);
                      setMenuOpen(false);
                      return;
                    }
                    // ArrowDown always lands on the top match. The menu's own
                    // arrow handling would step on from whichever row the
                    // pointer last highlighted, which filtering may have
                    // moved or removed. Focusing a row re-syncs the menu.
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      event.stopPropagation();
                      event.currentTarget
                        .closest("[data-slot=dropdown-menu-content]")
                        ?.querySelector<HTMLElement>(
                          "[data-computer-list] [data-slot=dropdown-menu-item]:not([data-disabled])",
                        )
                        ?.focus();
                      return;
                    }
                    // Escape / Tab close the menu; every other key edits the
                    // text, so keep it from the menu's first-letter jump and its
                    // Home / End / ArrowUp handling.
                    if (event.key !== "Escape" && event.key !== "Tab") {
                      event.stopPropagation();
                    }
                  }}
                  placeholder={place ? t("Search cloud computers") : t("Search")}
                  aria-label={place ? t("Search cloud computers") : t("Search agent computers")}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            ) : null}
            <div data-computer-list ref={scrollCurrentIntoView} className="relative max-h-[min(24rem,45vh)] overflow-y-auto">
              {fromMac && !cloudList && <MenuHint>{t("Loading…")}</MenuHint>}
              {(cloudList?.state === "unavailable" || (place === "cloud" && error && !list.length)) && (
                <MenuHint>{t("Couldn’t load cloud computers.")}</MenuHint>
              )}
              {list.length === 0 && (fromMac ? cloudList?.state === "ready" : !loading && !(place && error)) && (
                <MenuHint>{place ? t("No cloud agent computers yet.") : t("You aren't in any agent computers yet.")}</MenuHint>
              )}
              {list.length > 0 && visibleWorkspaces.length === 0 && <MenuHint>{t("No matches.")}</MenuHint>}
              {visibleWorkspaces.map((w) => (
                <ComputerMenuItem
                  key={w.id}
                  computer={w}
                  state={listRunState(w)}
                  current={!fromMac && w.id === active?.id}
                  switching={!fromMac && switching === w.id}
                  onSelect={() => selectListedComputer(w)}
                  onNewWindow={besideThisWindow("cloud", () =>
                    addressOf(fromMac && cloudList?.state === "ready" ? cloudList.origin : window.location.origin, w),
                  )}
                />
              ))}
              {fromMac && list.length === 0 && !canCreateCloud && (
                <DropdownMenuItem onClick={() => showMacPlace("cloud")}>
                  {cloudList?.state === "signed-out" ? t("Sign in to Agent OS Cloud") : t("Open Agent OS Cloud")}
                </DropdownMenuItem>
              )}
            </div>
            {canCreateCloud && (
              <DropdownMenuItem
                onClick={() => {
                  if (fromMac && cloudList?.state === "ready") {
                    window.location.assign(cloudList.origin + NEW_CLOUD_COMPUTER_PATH);
                  } else {
                    setCreateOpen(true);
                  }
                }}
                className="mt-1 gap-2"
              >
                <Plus aria-hidden className="size-4" />
                {t("Create cloud computer")}
              </DropdownMenuItem>
            )}
            {!place && localCreateItem}
          </DropdownMenuGroup>

          <YourMacsGroup macs={yourMacs} sectionLabel={sectionLabel} />

          {/* Settings and invites belong to an agent computer. Someone who
              hasn't joined one yet (the onboarding shell) has no slug, and
              `/${""}/settings/general` is the protocol-relative
              `//settings/general`, which pushState rejects as cross-origin. */}
          {workspaceSlug ? (
            <>
              <DropdownMenuSeparator />

              <DropdownMenuItem
                onFocus={() => prefetchWorkspacePath("/settings/general")}
                onMouseEnter={() => prefetchWorkspacePath("/settings/general")}
                onClick={() => updateShellUrl(`/${workspaceSlug}/settings/general`)}
                className="flex items-center gap-2"
              >
                <AgentComputerIcon className="size-4" />
                <span className="truncate">
                  {place && active ? t("Settings for {name}", { name: active.name }) : t("Agent computer settings")}
                </span>
              </DropdownMenuItem>
              {localEdition ? null : (
                <DropdownMenuItem
                  onFocus={() => prefetchWorkspacePath("/settings/members")}
                  onMouseEnter={() => prefetchWorkspacePath("/settings/members")}
                  onClick={() => updateShellUrl(`/${workspaceSlug}/settings/members`)}
                  className="flex items-center gap-2"
                >
                  <InviteMemberIcon className="size-4" />
                  {t("Invite teammates")}
                </DropdownMenuItem>
              )}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateComputerDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}

const sectionLabel = "flex items-center gap-2 px-2 py-1.5 text-xs font-semibold text-foreground";

function MenuHint({ children }: { children: React.ReactNode }) {
  return <div role="status" className="px-2 py-1.5 text-xs text-muted-foreground">{children}</div>;
}

function ComputerMenuItem({ computer, state, current, switching, onSelect, onNewWindow }: {
  computer: WorkspaceSummary;
  state: ReturnType<typeof workspaceRunState>;
  current: boolean;
  switching: boolean;
  onSelect: () => void;
  /** Opens the computer in a window of its own (the Mac app only). */
  onNewWindow?: () => void;
}) {
  const t = useT();
  return (
    <DropdownMenuItem
      // ⌘-click opens it beside this window, as a link does in a browser.
      onClick={(event) => (onNewWindow && event.metaKey ? onNewWindow() : onSelect())}
      disabled={switching}
      aria-current={current || undefined}
      data-current={current ? "" : undefined}
      className="flex items-center gap-2"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{computer.name}</div>
        <div className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
          <span className="truncate">{computer.slug}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex shrink-0 items-center gap-1">
            <span aria-hidden className={cn("size-1.5 rounded-full", state.dot)} />
            {t(state.labelKey)}
          </span>
        </div>
      </div>
      {onNewWindow ? (
        // A second action inside the row: shown while the row is
        // highlighted, and kept from the row's own click (the menu selects
        // on mouse up as well).
        <button
          type="button"
          aria-label={t("Open in a new window")}
          title={t("Open in a new window")}
          onMouseUp={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onNewWindow();
          }}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover/dropdown-menu-item:opacity-100 group-focus/dropdown-menu-item:opacity-100"
        >
          <SquareArrowOutUpRight className="size-3.5" />
        </button>
      ) : null}
      {switching ? (
        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
      ) : current ? (
        <Check className="size-3.5 text-emerald-500" />
      ) : null}
    </DropdownMenuItem>
  );
}

/**
 * The switcher's search box. A component of its own so the focus below runs
 * in a layout effect inside the menu popup, ahead of the menu's focus
 * manager: that leaves focus alone when it is already inside the popup, and
 * otherwise moves it onto the popup a frame later. `autoFocus` alone misses a
 * reopen during the close animation, which reuses the mounted popup.
 */
function SwitcherSearchField({
  open,
  inputRef,
  className,
  ...props
}: React.ComponentProps<"input"> & {
  open: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  React.useLayoutEffect(() => {
    if (!open) return;
    // Only for a mouse or trackpad: on a phone it would raise the keyboard
    // over the list you opened to tap.
    if (!window.matchMedia("(pointer: fine)").matches) return;
    inputRef.current?.focus();
  }, [open, inputRef]);

  return (
    <input
      ref={inputRef}
      // Out of the tab order so the menu's focus manager never picks it on
      // its own: on phones only a tap should open the keyboard.
      tabIndex={-1}
      // ui/input's look on a plain <input>. Importing ui/input into this
      // file made every Base UI id in the sidebar differ between the server
      // render and hydration, a mismatch on each page load (seen in dev;
      // the cause isn't pinned down, since shell-sidebar imports it too).
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent py-1 pr-2.5 pl-8 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30",
        className,
      )}
      {...props}
    />
  );
}
