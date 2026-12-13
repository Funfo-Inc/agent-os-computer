"use client";

import { ArrowLeft, ArrowRight, Globe, Hand, Loader2, Lock, RotateCw, Undo2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import {
  BrowserTakeoverClient,
  normalizeAddressInput,
  type TakeoverPageInfo,
  type TakeoverStatus,
} from "@/lib/browser/takeover-client";
import { useT } from "@/lib/i18n";

import { LiveBrowserSurface, type LiveBrowserSurfaceHandle } from "./live-browser-surface";

/**
 * The live view of an agent's browser that a person drives by hand — the
 * "Take control" half of `browser_request_takeover` (the card that opens this
 * lives in components/chat/browser-takeover-card.tsx).
 *
 * Opening the dialog opens the session (opening IS the "take control"
 * gesture): it mints a token, connects to the agent computer's takeover
 * socket, and paints the JPEG frames the runtime streams into an <img>. Every
 * click, wheel and keystroke on the view goes back up the same socket and is
 * applied to the agent's real page — so what the person signs into is what the
 * agent finds signed in. The picture and the hands on it are
 * `LiveBrowserSurface`, which the Mac app's Browser tab shows too.
 *
 * "Hand back to agent" is the only way out that tells the agent anything: the
 * dialog reports it to the card, which sends the hand-back message as the
 * user's next turn. Closing the dialog any other way just ends the session.
 */
export function BrowserTakeoverDialog({
  agentSlug,
  reason,
  startUrl,
  open,
  onOpenChange,
  onHandedBack,
}: {
  agentSlug: string;
  /** The agent's one-liner on what needs finishing; shown under the title. */
  reason: string | null;
  /** The page the agent asked about — opened only if its browser starts blank. */
  startUrl?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The person pressed "Hand back": where the browser was left. */
  onHandedBack: (page: TakeoverPageInfo) => void;
}) {
  const t = useT();
  // While live, only an explicit gesture closes the dialog — a stray click
  // outside must not drop someone mid-sign-in.
  const [live, setLive] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal={live}>
      {/* A column, not the default grid: the page surface takes whatever height
          is left over, so "Hand back" is always on screen instead of below the
          fold.

          The height is DEFINITE (`h-`, not the dialog's default `max-h-`)
          because everything below depends on it. `flex-1` only shares out free
          space, and a dialog sized by its own content has none — so the surface
          would take its height from the frame image inside it, which is the
          one thing that must not decide the layout: the image then keeps its
          own aspect ratio, overflows the surface, loses the bottom of the page
          off the clip, and stops being letterboxed, which silently mis-scaled
          every click. A real height makes the column deterministic and lets the
          image fit inside the surface instead of the other way round. Capped so
          it stays a dialog on a tall monitor rather than growing to fill it. */}
      <DialogContent className="flex h-[min(calc(100svh-1.5rem),950px)] max-w-[min(96vw,1180px)] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <Hand className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
            {t("Take control of the agent's browser")}
          </DialogTitle>
          <DialogDescription>
            {reason ??
              t("Finish the step the agent can't do on its own, then hand the browser back.")}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open: mounting connects, unmounting tears the
            socket down and releases the agent's browser. */}
        {open ? (
          <TakeoverSession
            agentSlug={agentSlug}
            startUrl={startUrl}
            onLiveChange={setLive}
            onHandedBack={(page) => {
              onHandedBack(page);
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Runtime activity stamp cadence — well inside the shortest idle window. */
const KEEPALIVE_MS = 120_000;

type Session = { client: BrowserTakeoverClient | null };

function TakeoverSession({
  agentSlug,
  startUrl,
  onLiveChange,
  onHandedBack,
}: {
  agentSlug: string;
  startUrl?: string | null;
  onLiveChange: (live: boolean) => void;
  onHandedBack: (page: TakeoverPageInfo) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [status, setStatus] = React.useState<TakeoverStatus>("connecting");
  const [page, setPage] = React.useState<TakeoverPageInfo>({ url: "", title: "" });
  // The address bar's contents, which track the page EXCEPT while someone is
  // typing into them.
  const [address, setAddress] = React.useState("");
  const editingRef = React.useRef(false);
  const addressRef = React.useRef<HTMLInputElement | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [endedReason, setEndedReason] = React.useState<string | null>(null);
  const [hasFrame, setHasFrame] = React.useState(false);
  const surface = React.useRef<LiveBrowserSurfaceHandle | null>(null);
  // Compared by identity after every await: if it changed, the dialog closed
  // mid-connect and whatever the late continuation acquired must be released.
  const activeRef = React.useRef<Session | null>(null);
  const handedBackRef = React.useRef(false);

  const start = React.useCallback(async () => {
    setError(null);
    setEndedReason(null);
    setHasFrame(false);
    setAddress("");
    setStatus("connecting");
    const session: Session = { client: null };
    activeRef.current = session;
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentSlug)}/browser/takeover-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const body = (await res.json().catch(() => null)) as
        | { wsUrl?: string; token?: string; error?: string }
        | null;
      if (!res.ok || !body?.wsUrl || !body.token) {
        throw new Error(body?.error ?? `could not open the browser (${res.status})`);
      }
      if (activeRef.current !== session) return;
      const client = new BrowserTakeoverClient({
        onStatus: setStatus,
        // The viewport is read live off the client when a pointer event maps a
        // coordinate; nothing in the layout depends on it, so no state here.
        onPage: (info) => {
          setPage(info);
          if (!editingRef.current) setAddress(info.url);
        },
        onFrame: (url) => {
          surface.current?.paint(url);
          setHasFrame(true);
        },
        onError: (message) => setError(message),
        onEnded: (reason) => setEndedReason(reason),
      });
      session.client = client;
      await client.connect({ wsUrl: body.wsUrl, token: body.token, startUrl });
      if (activeRef.current !== session) client.close();
      else surface.current?.focus();
    } catch (err) {
      if (activeRef.current !== session) return;
      setError(err instanceof Error ? err.message : String(err));
      setStatus("ended");
    }
  }, [agentSlug, apiFetch, startUrl]);

  const stop = React.useCallback(() => {
    const session = activeRef.current;
    activeRef.current = null;
    session?.client?.close();
  }, []);

  React.useEffect(() => {
    void start();
    return () => stop();
  }, [start, stop]);

  React.useEffect(() => {
    onLiveChange(status === "live");
  }, [status, onLiveChange]);

  // Keep the agent computer's idle clock moving: no run is active while a
  // person types, and the sweep must not scale it to zero under their hands.
  React.useEffect(() => {
    if (status !== "live") return;
    const id = setInterval(() => {
      void apiFetch(`/api/agents/${encodeURIComponent(agentSlug)}/browser/takeover-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intent: "keepalive" }),
      }).catch(() => undefined);
    }, KEEPALIVE_MS);
    return () => clearInterval(id);
  }, [status, agentSlug, apiFetch]);

  const client = React.useCallback(() => activeRef.current?.client ?? null, []);

  const live = status === "live";
  const connecting = status === "connecting";
  const endedText =
    endedReason === "timeout"
      ? t("The session reached its time limit.")
      : endedReason === "page-closed"
        ? t("The page was closed.")
        : t("The connection to the browser ended.");

  const navigate = (action: "back" | "forward" | "reload") => {
    client()?.navigate(action);
    // Keep the keys going to the page: the toolbar button just took focus.
    surface.current?.focus();
  };

  const onAddressKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // This box is a real text field — none of it belongs to the page, and
    // Escape here means "undo my edit", not "close the dialog".
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const target = normalizeAddressInput(address);
      if (target) client()?.goto(target);
      addressRef.current?.blur();
      surface.current?.focus();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setAddress(page.url);
      addressRef.current?.blur();
      surface.current?.focus();
      return;
    }
    event.stopPropagation();
  };

  return (
    <>
      {/* min-h-0 lets this column shrink inside the capped dialog, which is
          what allows the frame below to give back its height instead of
          pushing the footer off screen. */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-5 pb-3">
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          {connecting ? (
            <>
              <Loader2 className="size-3 shrink-0 animate-spin" />
              <span>{t("Opening the agent's browser…")}</span>
            </>
          ) : live ? (
            <>
              <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
              <span className="min-w-0 truncate">
                {t("You're at the controls — finish the step, then hand the browser back.")}
              </span>
            </>
          ) : (
            <span>{endedText}</span>
          )}
        </div>

        {/* A browser window: chrome on top, the live page below. The frame is
            not decoration — the toolbar is the only way back out of a page
            the agent walked into, since the page itself may offer none. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card shadow-sm">
          <div className="flex shrink-0 items-center gap-1.5 border-b bg-muted/60 px-2 py-1.5">
            <span aria-hidden="true" className="flex shrink-0 items-center gap-1 pr-1">
              <span className="size-2 rounded-full bg-rose-400/70" />
              <span className="size-2 rounded-full bg-amber-400/70" />
              <span className="size-2 rounded-full bg-emerald-400/70" />
            </span>
            <ToolbarButton label={t("Back")} disabled={!live} onClick={() => navigate("back")}>
              <ArrowLeft className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label={t("Forward")} disabled={!live} onClick={() => navigate("forward")}>
              <ArrowRight className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton label={t("Reload")} disabled={!live} onClick={() => navigate("reload")}>
              <RotateCw className="size-3.5" />
            </ToolbarButton>
            <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-background/80 px-2.5 py-1 focus-within:ring-1 focus-within:ring-sky-500/40">
              {page.url.startsWith("https://") ? (
                <Lock className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Globe className="size-3 shrink-0 text-muted-foreground" />
              )}
              <input
                ref={addressRef}
                value={address}
                disabled={!live}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                aria-label={t("Address")}
                placeholder={t("Enter a URL or search")}
                title={page.url || undefined}
                className="min-w-0 flex-1 bg-transparent font-mono text-[10.5px] text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-default"
                onChange={(event) => setAddress(event.target.value)}
                // While the box has focus the person owns its contents: an
                // incoming page update must not overwrite a half-typed URL.
                onFocus={(event) => {
                  editingRef.current = true;
                  event.target.select();
                }}
                onBlur={() => {
                  editingRef.current = false;
                  setAddress(page.url);
                }}
                onKeyDown={onAddressKeyDown}
              />
            </div>
          </div>

          <LiveBrowserSurface ref={surface} client={client} live={live} interactive hasFrame={hasFrame}>
            {!hasFrame ? (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-white/70">
                {connecting ? <Loader2 className="size-5 animate-spin" /> : live ? t("Waiting for the page to paint…") : null}
              </div>
            ) : null}
          </LiveBrowserSurface>
        </div>

        <p className="shrink-0 text-[11px] leading-4 text-muted-foreground">
          {t("What you type and click here goes straight into the agent's browser — never into this chat. Click the page first to type into it.")}
        </p>
        {/* A passkey prompt here can never finish: the person's passkeys live
            on their own devices, this browser runs on the agent computer, and
            the browser's own passkey window isn't part of the streamed page —
            so the site just spins. Say so before they wait on it. */}
        <p className="shrink-0 text-[11px] leading-4 text-muted-foreground">
          {t("Passkeys on your phone or computer can't be used in this browser. If the page asks for one, choose another way to sign in.")}
        </p>
        {error ? (
          <p className="shrink-0 text-[11px] leading-4 text-amber-600 dark:text-amber-500">{error}</p>
        ) : null}
      </div>

      <DialogFooter className="shrink-0">
        {live ? (
          <Button
            size="sm"
            onClick={() => {
              if (handedBackRef.current) return;
              handedBackRef.current = true;
              const c = client();
              const where = c?.page ?? page;
              c?.handBack();
              onHandedBack(where);
            }}
          >
            <Undo2 className="mr-1 size-3.5" />
            {t("Hand back to agent")}
          </Button>
        ) : (
          <>
            <DialogClose render={<Button size="sm" variant="ghost" />}>{t("Close")}</DialogClose>
            {!connecting ? (
              <Button size="sm" onClick={() => void start()}>
                <Hand className="mr-1 size-3.5" />
                {t("Try again")}
              </Button>
            ) : null}
          </>
        )}
      </DialogFooter>
    </>
  );
}


/** One browser-chrome control: icon-only, labelled for the screen reader. */
function ToolbarButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      // `onMouseDown` preventDefault keeps focus on the keyboard sink, so a
      // reload doesn't quietly stop the next keystroke reaching the page.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}
