"use client";

import * as React from "react";

import type { LiveBrowserSurfaceHandle } from "@/components/browser/live-browser-surface";
import { RUNTIME_SLEEP_CHANGED_EVENT, useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { BrowserTakeoverClient, type TakeoverPageInfo } from "@/lib/browser/takeover-client";
import { isLocalEdition } from "@/lib/local-edition";

import { AGENT_BROWSING_EVENT } from "./agent-browsing";

/** How long to wait before looking for a lost view again, try by try. */
const RETRY_MS = [1_500, 3_000, 6_000, 10_000] as const;
/**
 * In the cloud, how many tries in a row before the tab stops and offers
 * "Try again". Each try asks the web app for a token, and the web app may ask
 * the provider whether the computer is up: a tab left open on a view that
 * cannot connect must not ask forever. A person's own computer keeps trying,
 * as it always did: its computer comes back when the Mac wakes.
 */
const CLOUD_TRIES = 8;
/** A browser asked for that has not appeared after this long is not coming. */
const OPENING_MS = 30_000;
/** Waking a sleeping agent computer takes longer than opening a browser on one that is up. */
const WAKING_MS = 120_000;

export type AgentBrowserPhase =
  /** Reaching the agent computer. */
  | "connecting"
  /** Connected, and the agent has no browser open in this chat. */
  | "closed"
  /** Showing the agent's browser. */
  | "live"
  /**
   * The agent computer is asleep. Looking does not wake it: the tab says so,
   * and comes back by itself once the computer is up again (the agent starts
   * working, or someone wakes it). "Open the browser" wakes it.
   */
  | "asleep"
  /**
   * Nobody has written in this chat yet, so the agent has no tabs in it and
   * there is no chat to check the person against. The tab connects once the
   * agent starts browsing here.
   */
  | "waiting"
  /** The agent computer is too old to show its browser here; it needs an update. */
  | "update"
  /** It could not be reached, and trying again by itself won't help. */
  | "failed";

export type AgentBrowser = {
  phase: AgentBrowserPhase;
  page: TakeoverPageInfo;
  /** Whether a frame has been painted since the picture last (re)started. */
  hasFrame: boolean;
  /** What went wrong, in the agent computer's or the web app's own words. */
  error: string | null;
  /** The stream is up. */
  live: boolean;
  /**
   * What the person does here reaches the page. False only on an agent
   * computer from before 0.351.0, whose view shows and nothing more.
   */
  hands: boolean;
  /** A browser was asked for and has not appeared yet. */
  opening: boolean;
  client: () => BrowserTakeoverClient | null;
  /**
   * Open the agent's browser for this chat when it has none: at `address`, or
   * blank. On a sleeping agent computer this wakes it first.
   */
  open(address?: string): void;
  /** Go to an address: in the browser that is open, or by opening one there. */
  go(address: string): void;
  retry(): void;
};

type Session = { client: BrowserTakeoverClient | null };

type WatchAnswer =
  | { state: "ready"; wsUrl: string; token: string }
  | { state: "asleep" | "no-chat" | "update" }
  | { state?: undefined; error?: string };

/**
 * An agent's own browser, live, for the Browser tab of a chat's Files card.
 *
 * While `enabled`, the agent computer streams the tab the agent has open in
 * this chat and follows the agent from tab to tab. The person's clicks,
 * scrolling and typing reach that page too, at any time: there is nothing to
 * take and nothing to hand back, and the agent goes on working. The agent
 * computer keeps the two from tearing one step in half and tells the agent
 * when the person touched the page
 * (apps/mastra-runtime/src/browser-shared-hands.ts).
 *
 * The web app signs this chat into the token it hands out, after checking the
 * person may open the chat (the token route's `watch`), so the view shows this
 * chat's tabs and no other's. Looking never wakes a sleeping agent computer:
 * the tab says it is asleep and connects when the computer is up again. Only
 * `open` wakes it, as sending a message would.
 *
 * With no browser open, `open` and `go` open one for this chat. A view that
 * drops (the agent computer restarted or went to sleep, the Mac slept) is
 * looked for again by itself.
 */
export function useAgentBrowser({
  agentSlug,
  threadId,
  enabled,
  surface,
}: {
  agentSlug: string | null;
  threadId: string | null;
  enabled: boolean;
  /** Where the frames are painted (`LiveBrowserSurface`). The caller's, since it is the one that draws it. */
  surface: React.RefObject<LiveBrowserSurfaceHandle | null>;
}): AgentBrowser {
  const apiFetch = useWorkspaceApi();
  const { sleeping } = useRuntimeSleeping();
  const [attempt, setAttempt] = React.useState(0);
  const [phase, setPhase] = React.useState<AgentBrowserPhase>("connecting");
  const [page, setPage] = React.useState<TakeoverPageInfo>({ url: "", title: "" });
  const [hasFrame, setHasFrame] = React.useState(false);
  const [hands, setHands] = React.useState(false);
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Compared by identity after every await: if it changed, this connection is
  // no longer the one wanted and whatever it acquired must be let go.
  const activeRef = React.useRef<Session | null>(null);
  const failures = React.useRef(0);
  const openingTimer = React.useRef<number | undefined>(undefined);
  /**
   * The person asked for the browser while there was no view to ask through
   * (the computer asleep): the next connection wakes it and opens this.
   */
  const pendingOpen = React.useRef<{ address: string | null } | null>(null);
  // Read inside the connection, not a reason to start a new one.
  const sleepingRef = React.useRef(sleeping);
  sleepingRef.current = sleeping;

  const settleOpening = React.useCallback(() => {
    window.clearTimeout(openingTimer.current);
    setOpening(false);
  }, []);

  /** Says a browser is on its way, and stops saying so if none comes. */
  const expectBrowser = React.useCallback((ms: number = OPENING_MS) => {
    setError(null);
    setOpening(true);
    window.clearTimeout(openingTimer.current);
    openingTimer.current = window.setTimeout(() => setOpening(false), ms);
  }, []);

  React.useEffect(() => {
    if (!enabled || !agentSlug) return;
    const session: Session = { client: null };
    activeRef.current = session;
    let retry: number | undefined;
    const current = () => activeRef.current === session;
    const cloud = !isLocalEdition();
    const again = () => {
      if (cloud && failures.current >= CLOUD_TRIES) {
        setPhase("failed");
        return;
      }
      const wait = RETRY_MS[Math.min(failures.current, RETRY_MS.length - 1)];
      failures.current += 1;
      retry = window.setTimeout(() => setAttempt((n) => n + 1), wait);
    };
    const wanted = pendingOpen.current;

    void (async () => {
      setHasFrame(false);
      // A sleeping computer is not asked: asking is what would wake it.
      if (sleepingRef.current && !wanted) {
        setPhase("asleep");
        return;
      }
      setPhase("connecting");
      if (!wanted) settleOpening();
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agentSlug)}/browser/takeover-token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: "watch", thread: threadId, ...(wanted ? { wake: true } : {}) }),
        });
        const body = (await res.json().catch(() => null)) as (WatchAnswer & { error?: string }) | null;
        if (!current()) return;
        if (!res.ok || !body?.state) {
          // The web app answered, and said no: asking again gets the same answer.
          pendingOpen.current = null;
          settleOpening();
          setError(body?.error ?? `could not open the browser (${res.status})`);
          setPhase("failed");
          return;
        }
        if (body.state !== "ready") {
          pendingOpen.current = null;
          settleOpening();
          failures.current = 0;
          setPhase(body.state === "no-chat" ? "waiting" : body.state);
          return;
        }
        const client = new BrowserTakeoverClient({
          onPage: (info) => {
            if (!current()) return;
            setPage(info);
          },
          onOpen: (open) => {
            if (!current()) return;
            if (open) {
              settleOpening();
              setError(null);
            } else {
              setHasFrame(false);
            }
            setPhase(open ? "live" : "closed");
          },
          onFrame: (url) => {
            if (!current()) return;
            surface.current?.paint(url);
            setHasFrame(true);
          },
          onError: (message) => {
            // After the stream is up: a browser asked for that would not open.
            if (!current()) return;
            settleOpening();
            setError(message);
          },
          onEnded: () => {
            if (!current()) return;
            setPhase("connecting");
            again();
          },
        });
        session.client = client;
        await client.connect({ wsUrl: body.wsUrl, token: body.token, mode: "watch", thread: threadId });
        if (!current()) {
          client.close();
          return;
        }
        failures.current = 0;
        setError(null);
        setHands(client.hands);
        if (wanted && pendingOpen.current === wanted) {
          pendingOpen.current = null;
          if (client.hands) client.open(wanted.address);
          else settleOpening();
        }
        // Whether there is a tab to show comes next (`onOpen`), which sets the phase.
      } catch (err) {
        if (!current()) return;
        setError(err instanceof Error ? err.message : String(err));
        setPhase("connecting");
        again();
      }
    })();

    return () => {
      window.clearTimeout(retry);
      if (activeRef.current === session) activeRef.current = null;
      session.client?.close();
    };
  }, [enabled, agentSlug, threadId, attempt, apiFetch, surface, settleOpening]);

  React.useEffect(() => () => window.clearTimeout(openingTimer.current), []);

  // A tab that is waiting (the computer asleep, or a chat not started) looks
  // again when that may have changed: the agent started browsing in a chat
  // beside it, or the computer was seen to wake.
  React.useEffect(() => {
    if (!enabled || (phase !== "asleep" && phase !== "waiting")) return;
    const look = () => {
      failures.current = 0;
      setAttempt((n) => n + 1);
    };
    window.addEventListener(AGENT_BROWSING_EVENT, look);
    window.addEventListener(RUNTIME_SLEEP_CHANGED_EVENT, look);
    return () => {
      window.removeEventListener(AGENT_BROWSING_EVENT, look);
      window.removeEventListener(RUNTIME_SLEEP_CHANGED_EVENT, look);
    };
  }, [enabled, phase]);

  const client = React.useCallback(() => activeRef.current?.client ?? null, []);

  const open = React.useCallback(
    (address?: string) => {
      const session = activeRef.current?.client;
      if (session?.hands) {
        expectBrowser();
        session.open(address ?? null);
        return;
      }
      if (phase !== "asleep") return;
      // No view to ask through: wake the computer, then open it.
      pendingOpen.current = { address: address ?? null };
      expectBrowser(WAKING_MS);
      failures.current = 0;
      setAttempt((n) => n + 1);
    },
    [expectBrowser, phase],
  );

  const go = React.useCallback(
    (address: string) => {
      if (!address) return;
      if (phase === "asleep") return open(address);
      const session = activeRef.current?.client;
      if (!session?.hands) return;
      // With no tab, going somewhere opens the browser there.
      if (phase === "closed") expectBrowser();
      session.goto(address);
    },
    [expectBrowser, open, phase],
  );

  const retry = React.useCallback(() => {
    failures.current = 0;
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return {
    phase,
    page,
    hasFrame,
    error,
    live: phase === "live" || phase === "closed",
    hands,
    opening,
    client,
    open,
    go,
    retry,
  };
}
