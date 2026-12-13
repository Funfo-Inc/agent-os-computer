"use client";

import { ArrowLeft, ArrowRight, ExternalLink, Globe, Hand, Loader2, Moon, RotateCw } from "lucide-react";
import * as React from "react";

import { BrowserTakeoverDialog } from "@/components/browser/browser-takeover-dialog";
import { LiveBrowserSurface, type LiveBrowserSurfaceHandle } from "@/components/browser/live-browser-surface";
import { Button } from "@/components/ui/button";
import { normalizeAddressInput } from "@/lib/browser/takeover-client";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { AgentBrowser } from "./use-agent-browser";

/**
 * The toolbar of the agent's browser: Back, Forward, Reload and the address,
 * the person's to use whenever the browser is showing, while the agent goes
 * on working in it. With no browser open, an address typed here opens one.
 * The last button is the way to a real page: it opens the address the agent
 * is at in the person's own browser.
 */
export function AgentBrowserControls({
  agent,
  surface,
  outside,
  servers = null,
}: {
  agent: AgentBrowser;
  surface: React.RefObject<LiveBrowserSurfaceHandle | null>;
  /** The address of the agent's page on the person's own computer; null when there is none to open. */
  outside: string | null;
  /** Shown after the address: the servers running now (chat-running-servers.tsx). */
  servers?: React.ReactNode;
}) {
  const t = useT();
  /** What is being typed in the address field; null while it shows the page's own address. */
  const [typing, setTyping] = React.useState<string | null>(null);
  const showing = agent.hands && agent.phase === "live";
  /**
   * An address can be typed: into the page that is open, or to open the
   * browser on. On a sleeping agent computer too: it is woken for it.
   */
  const addressable = (agent.hands && (agent.phase === "live" || agent.phase === "closed")) || agent.phase === "asleep";
  const button = "size-7 shrink-0 text-muted-foreground";

  const navigate = (action: "back" | "forward" | "reload") => {
    agent.client()?.navigate(action);
    // Keep the keys going to the page: the button just took the focus.
    surface.current?.focus();
  };

  return (
    <>
      <Button variant="ghost" size="icon" className={button} disabled={!showing} aria-label={t("Back")} title={t("Back")} onClick={() => navigate("back")}>
        <ArrowLeft className="size-3.5" />
      </Button>
      <Button variant="ghost" size="icon" className={button} disabled={!showing} aria-label={t("Forward")} title={t("Forward")} onClick={() => navigate("forward")}>
        <ArrowRight className="size-3.5" />
      </Button>
      <Button variant="ghost" size="icon" className={button} disabled={!showing} aria-label={t("Reload")} title={t("Reload")} onClick={() => navigate("reload")}>
        <RotateCw className="size-3.5" />
      </Button>
      <form
        className="mx-1 min-w-0 flex-1"
        onSubmit={(event) => {
          event.preventDefault();
          const target = normalizeAddressInput(typing ?? agent.page.url);
          if (target && addressable) agent.go(target);
          setTyping(null);
          surface.current?.focus();
        }}
      >
        <input
          value={typing ?? agent.page.url}
          readOnly={!addressable}
          onChange={(event) => setTyping(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={() => setTyping(null)}
          placeholder={addressable ? t("Enter a URL or search") : ""}
          aria-label={t("Address")}
          title={agent.page.title || agent.page.url || undefined}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className={cn(
            "h-7 w-full rounded-md border bg-background px-2 text-xs outline-none focus-visible:border-ring",
            addressable ? "" : "text-muted-foreground",
          )}
        />
      </form>
      {servers}
      <Button
        variant="ghost"
        size="icon"
        className={button}
        disabled={!outside}
        aria-label={t("Open this page in your own browser")}
        title={t("Open this page in your own browser")}
        // A window of its own: the Mac app sends it to the Mac's browser, and
        // an ordinary browser opens a tab.
        onClick={() => outside && window.open(outside, "_blank", "noopener")}
      >
        <ExternalLink className="size-3.5" />
      </Button>
    </>
  );
}

/**
 * The agent's browser itself: the live picture, filling the card, and the
 * person's hands on it. Clicks, scrolling and typing here go to the agent's
 * page at any time; the agent is not stopped by them and is told they
 * happened. The agent's page takes the card's shape (`fill`): as wide as it
 * always is, so a site lays out as the agent knows it, and as tall as the
 * card.
 */
export function AgentBrowserBody({
  agent,
  surface,
  agentSlug,
}: {
  agent: AgentBrowser;
  surface: React.RefObject<LiveBrowserSurfaceHandle | null>;
  /** The agent whose browser this is: what an agent computer too old for this view still lets a person take control of. */
  agentSlug: string;
}) {
  const t = useT();
  const [takingControl, setTakingControl] = React.useState(false);
  const showsPicture = agent.hasFrame && agent.phase === "live";
  const notice = agent.phase === "failed" || agent.phase === "asleep" ? null : agent.error;
  const viewOnly = agent.phase === "live" && !agent.hands;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/30">
      {notice || viewOnly ? (
        <p
          role="status"
          className={cn(
            "shrink-0 border-b bg-card px-3 py-1.5 text-xs",
            notice ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
          )}
        >
          {notice || t("Update Agent OS to interact with this browser.")}
        </p>
      ) : null}
      <LiveBrowserSurface
        ref={surface}
        client={agent.client}
        live={agent.live}
        interactive={agent.hands && agent.phase === "live"}
        hasFrame={showsPicture}
        fill
        // The same ground as around it: while the page is taking the card's
        // shape, what the picture does not cover yet is not a black bar.
        className="bg-transparent"
      >
        {showsPicture ? null : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            {agent.phase === "failed" ? (
              <>
                <p className="max-w-72 text-sm text-muted-foreground">{agent.error}</p>
                <Button variant="outline" size="sm" onClick={agent.retry}>
                  {t("Try again")}
                </Button>
              </>
            ) : (agent.phase === "closed" || agent.phase === "connecting") && agent.opening ? (
              <>
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
                <p className="max-w-72 text-sm text-muted-foreground">{t("Opening the agent's browser…")}</p>
              </>
            ) : agent.phase === "asleep" ? (
              <>
                <Moon className="size-5 text-muted-foreground" />
                <p className="max-w-72 text-sm text-muted-foreground">
                  {t("The agent computer is asleep.")}
                  <br />
                  {t("Its browser shows here again when the agent works. Opening it wakes the agent computer.")}
                </p>
                <Button variant="outline" size="sm" onClick={() => agent.open()}>
                  {t("Open the browser")}
                </Button>
              </>
            ) : agent.phase === "waiting" ? (
              <>
                <Globe className="size-5 text-muted-foreground" />
                <p className="max-w-72 text-sm text-muted-foreground">
                  {t("The agent has no browser open in this chat.")}
                  <br />
                  {t("When it uses its browser here, it shows here, and you can click and type in it too.")}
                </p>
              </>
            ) : agent.phase === "update" ? (
              <>
                <Globe className="size-5 text-muted-foreground" />
                <p className="max-w-72 text-sm text-muted-foreground">
                  {t("This agent computer needs an update to show the agent's browser here.")}
                  <br />
                  {t("Update your agent computer in Settings → Overview.")}
                </p>
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setTakingControl(true)}>
                  <Hand className="size-3.5" />
                  {t("Take control")}
                </Button>
              </>
            ) : agent.phase === "closed" ? (
              <>
                <Globe className="size-5 text-muted-foreground" />
                <p className="max-w-72 text-sm text-muted-foreground">
                  {t("The agent has no browser open in this chat.")}
                  <br />
                  {agent.hands
                    ? t("When it uses its browser, it shows here, and you can click and type in it too.")
                    : t("When it uses its browser, you can watch it here.")}
                </p>
                {agent.hands ? (
                  <Button variant="outline" size="sm" onClick={() => agent.open()}>
                    {t("Open the browser")}
                  </Button>
                ) : null}
              </>
            ) : agent.phase === "connecting" ? (
              <>
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
                <p className="max-w-72 text-sm text-muted-foreground">{t("Opening the agent's browser…")}</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t("Waiting for the page to paint…")}</p>
            )}
          </div>
        )}
      </LiveBrowserSurface>
      {agent.phase === "update" ? (
        // The view an agent computer from before this tab still has: the
        // dialog that holds the browser while the person uses it.
        <BrowserTakeoverDialog
          agentSlug={agentSlug}
          reason={null}
          open={takingControl}
          onOpenChange={setTakingControl}
          onHandedBack={() => setTakingControl(false)}
        />
      ) : null}
    </div>
  );
}
