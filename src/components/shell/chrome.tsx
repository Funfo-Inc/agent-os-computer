"use client";

import * as React from "react";
import { AlertTriangle, Gauge, Search } from "lucide-react";

import { isLocalEdition } from "@/lib/local-edition";
import { AccountIcon, LogOutIcon } from "@/components/icons/emblems";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useWorkspacePath } from "@/lib/api/workspace-fetch";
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
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { supabaseBrowser, withBrowserAuthUser } from "@/lib/supabase/browser";
import { useT } from "@/lib/i18n";
import { MAC_DRAG } from "@/components/shell/shell-frame";
import { cn } from "@/lib/utils";
import { updateShellUrl } from "@/components/shell/navigation";
import { MeetingRecordingPill } from "@/components/chat/meeting-recorder/meeting-recorder-ui";
import { ThemeMenuSub } from "@/components/theme/theme-picker";

function getInitials(name: string) {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "U"
  );
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

interface NavUserProps {
  className?: string;
  compact?: boolean;
}

/** Initials on the Send button's teal-to-blue gradient. */
const accountInitialsClass = "font-medium [background:var(--button-primary-background)] text-(color:--button-primary-foreground)";

export function NavUser({ className, compact = false }: NavUserProps) {
  const t = useT();
  const toWorkspacePath = useWorkspacePath();
  const { isMobile } = useSidebar();
  const [authResolved, setAuthResolved] = React.useState(false);
  const [authEmail, setAuthEmail] = React.useState<string | null>(null);
  const [authName, setAuthName] = React.useState<string | null>(null);
  const [authAvatarUrl, setAuthAvatarUrl] = React.useState<string | null>(null);

  const refreshAuthProfile = React.useCallback(() => {
    withBrowserAuthUser((authUser) => {
      const meta = (authUser?.user_metadata ?? {}) as Record<string, unknown>;
      setAuthEmail(authUser?.email ?? null);
      setAuthName(
        stringValue(meta.username) ??
          stringValue(meta.full_name) ??
          stringValue(meta.name),
      );
      setAuthAvatarUrl(stringValue(meta.avatar_url));
      setAuthResolved(true);
    });
  }, []);

  React.useEffect(() => {
    const supabase = supabaseBrowser();
    let active = true;
    refreshAuthProfile();
    const onProfileUpdated = () => {
      if (active) refreshAuthProfile();
    };
    window.addEventListener("agent-os:profile-updated", onProfileUpdated);
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const meta = (session?.user?.user_metadata ?? {}) as Record<string, unknown>;
      setAuthEmail(session?.user?.email ?? null);
      setAuthName(
        stringValue(meta.username) ??
          stringValue(meta.full_name) ??
          stringValue(meta.name),
      );
      setAuthAvatarUrl(stringValue(meta.avatar_url));
      setAuthResolved(true);
    });
    return () => {
      active = false;
      window.removeEventListener("agent-os:profile-updated", onProfileUpdated);
      sub.subscription.unsubscribe();
    };
  }, [refreshAuthProfile]);

  // The prerender and the first client paint have no session yet. Show a
  // placeholder for that window, never a stand-in identity: a hardcoded name
  // and photo here greeted every member as someone else until the session
  // read landed. With no profile name set, the name is the email's local part.
  // A local edition's owner address is made up for sign-in (`owner@agent-os.local`):
  // never show it, nor a name cut from it.
  const localEdition = isLocalEdition();
  const displayName = authName ?? (localEdition ? null : authEmail?.split("@")[0]) ?? t("User");
  const initials = getInitials(displayName);
  // Never hand the <img> an empty string: React warns about it. Only render
  // the image when the session carries an avatar_url.
  const avatarSrc = authAvatarUrl;

  function submitSignOut() {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/auth/sign-out";
    document.body.appendChild(form);
    form.submit();
  }

  return (
    <SidebarMenu className={cn("min-w-0 w-full", className)}>
      <SidebarMenuItem className="min-w-0 w-full">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={authResolved ? `${t("Account")}: ${displayName}` : t("Account")}
            render={
              compact ? (
                <Button variant="ghost" className="size-11 shrink-0 rounded-full p-2" />
              ) : (
                <SidebarMenuButton
                  size="default"
                  title={authResolved ? displayName : t("Account")}
                  className="mx-auto size-9 min-w-0 justify-center rounded-full p-0! data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                />
              )
            }
          >
            {authResolved ? (
              <>
                <Avatar className="h-7 w-7">
                  {avatarSrc ? <AvatarImage src={avatarSrc} alt={displayName} /> : null}
                  <AvatarFallback className={cn(accountInitialsClass, "text-xs")}>
                    {initials}
                  </AvatarFallback>
                </Avatar>
              </>
            ) : (
              <Skeleton className="size-7 shrink-0 rounded-full" />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="min-w-56 max-w-[calc(100vw-1rem)] rounded-lg max-md:[&_[data-slot=dropdown-menu-item]]:min-h-11"
            side={compact || isMobile ? "bottom" : "right"}
            align={compact ? "end" : "start"}
            sideOffset={4}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                  <Avatar className="h-8 w-8">
                    {avatarSrc ? <AvatarImage src={avatarSrc} alt={displayName} /> : null}
                    <AvatarFallback className={accountInitialsClass}>
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{displayName}</span>
                    {authEmail && !localEdition ? (
                      <span className="truncate text-xs text-muted-foreground">
                        {authEmail}
                      </span>
                    ) : null}
                  </div>
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation();
                  updateShellUrl(toWorkspacePath("/settings/account"));
                }}
              >
                <AccountIcon className="mr-2 size-4" />
                {t("Account")}
              </DropdownMenuItem>
              <ThemeMenuSub />
            </DropdownMenuGroup>
            {/* A local edition signs its one owner straight back in, so there
                is nothing to log out of. */}
            {localEdition ? null : (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={(event) => {
                    event.stopPropagation();
                    submitSignOut();
                  }}
                >
                  <LogOutIcon className="mr-2 size-4" />
                  {t("Log out")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** Account and computer controls stay available when the phone crumb row hides. */
export function MobileShellHeader({
  actionsRef,
  onSearch,
}: {
  actionsRef?: React.Ref<HTMLDivElement>;
  /** Opens the ⌘K palette: on a phone there is no ⌘K and no header search box. */
  onSearch?: () => void;
}) {
  const t = useT();
  return (
    <header {...MAC_DRAG} className="z-40 shrink-0 bg-background pt-[env(safe-area-inset-top)] md:hidden">
      <div className="flex h-14 min-w-0 items-center gap-2 px-2">
        <div className="min-w-0 flex-1">
          <WorkspaceSwitcher variant="header" />
        </div>
        <MeetingRecordingPill />
        {onSearch && (
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label={t("Search")}
            title={t("Search")}
            onClick={onSearch}
          >
            <Search className="size-5" />
          </Button>
        )}
        <div ref={actionsRef} className="flex shrink-0 items-center empty:hidden" />
        <NavUser compact className="w-auto shrink-0" />
      </div>
    </header>
  );
}


const SIDEBAR_MIN_WIDTH = 288;
const SIDEBAR_MAX_WIDTH = 380;

export function SidebarResizeHandle({
  onResize,
}: {
  onResize: (width: number) => void;
}) {
  const isDragging = React.useRef(false);
  const { state } = useSidebar();

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      isDragging.current = true;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);

      const handlePointerMove = (ev: PointerEvent) => {
        if (!isDragging.current) return;
        const newWidth = Math.min(
          SIDEBAR_MAX_WIDTH,
          Math.max(SIDEBAR_MIN_WIDTH, ev.clientX),
        );
        onResize(newWidth);
      };

      const handlePointerUp = () => {
        isDragging.current = false;
        document.removeEventListener("pointermove", handlePointerMove);
        document.removeEventListener("pointerup", handlePointerUp);
      };

      document.addEventListener("pointermove", handlePointerMove);
      document.addEventListener("pointerup", handlePointerUp);
    },
    [onResize],
  );

  // A closed sidebar has no edge to drag: the grip used to stay where the
  // edge had been, a short line in the middle of the page.
  if (state === "collapsed") return null;

  return (
    <div
      onPointerDown={handlePointerDown}
      className="group fixed inset-y-0 z-20 hidden w-3 -translate-x-1/2 cursor-col-resize select-none items-center justify-center md:flex"
      style={{ left: "var(--sidebar-width)" }}
    >
      <div className="h-10 w-0.5 rounded-full bg-border/80 transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary/50 group-active:bg-primary/50 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100" />
    </div>
  );
}

export function CostGuardBanner({
  burn,
  cap,
}: {
  burn: number;
  cap: number;
}) {
  const pct = Math.round((burn / cap) * 100);
  if (pct < 95) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 border-b bg-rose-500/10 px-4 py-2 text-xs text-rose-700 dark:text-rose-300"
    >
      <Gauge className="size-4" />
      <span className="font-medium">
        Burn ${burn.toFixed(2)}/hr ({pct}% of ${cap.toFixed(2)} cap)
      </span>
      <span className="text-[11px] opacity-80">
        HEARTBEAT circuit breaker will suspend agents at 100%.
      </span>
      <Button size="sm" variant="ghost" className="ml-auto h-7 px-2">
        Adjust cap
      </Button>
    </div>
  );
}

export function SecurityBanner({
  incident,
}: {
  incident: { severity: "warn" | "critical"; message: string; action?: string } | null;
}) {
  if (!incident) return null;
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 border-b px-4 py-2 text-xs",
        incident.severity === "critical"
          ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
          : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
      )}
    >
      <AlertTriangle className="size-4" />
      <span className="font-medium">{incident.message}</span>
      {incident.action && (
        <Button size="sm" variant="ghost" className="ml-auto h-7 px-2">
          {incident.action}
        </Button>
      )}
    </div>
  );
}
