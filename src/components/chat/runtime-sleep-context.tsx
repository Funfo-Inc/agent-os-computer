"use client";

import * as React from "react";

import { isTransitionalRuntimeStatus } from "@/components/settings/mastra-runtime-card";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";

// Single source of truth for "is this workspace's runtime scaled to zero?".
// One poll, shared by every consumer (the wake banner, the sidebar agent list,
// …) so we don't hit /api/runtime/status from several components at once. The
// status route probes the cloud host's instance count directly — it never wakes the
// runtime — so polling here is safe.
const POLL_MS = 60_000;
// A sleeping computer is a steady state, so it uses the ordinary minute poll.
// Reserve fast reads for booting and a short window after a wake attempt or
// observed transition. An indefinitely sleeping tab used to cost 240 provider
// calls/hour by itself, against the team's shared 1000/hour allowance.
const POLL_TRANSITION_MS = 15_000;
const TRANSITION_WINDOW_MS = 120_000;

// Fired whenever the poll observes the sleep state flip (asleep → awake or the
// reverse). Runtime-derived caches — most importantly the /api/agents query
// behind the fleet's green "running" dots — subscribe to this so an out-of-band
// wake (a chat message, another tab, a runtime update) refreshes them without
// the user reloading the page. The explicit Wake button doesn't need it: that
// path full-reloads on success.
export const RUNTIME_SLEEP_CHANGED_EVENT = "agent-os:runtime-sleep-changed";

type RuntimeSleepValue = {
  /** True only when scale-to-zero is enabled AND the runtime is at 0 instances. */
  sleeping: boolean;
  /**
   * True while the provider reports a mid-rollout status (deploying /
   * starting / provisioning …) — the window between a wake or update and the
   * runtime actually serving. Drives the amber "starting" pulse on the
   * settings rail icon.
   */
  starting: boolean;
  /**
   * True once a poll has actually observed the runtime with scale-to-zero
   * enabled. Before that — first tick still pending, or a control plane
   * running always-on (an idle setting of 0) whose status route
   * short-circuits to `sleeping: false` without probing — `sleeping` says
   * nothing about the runtime. Consumers that have a fallback signal (the
   * workspace switcher's DB flag) use this to decide whether to trust it.
   */
  known: boolean;
  /** Re-read the sleep state now (e.g. right after a wake attempt). */
  refresh: () => Promise<void>;
  /** Briefly poll faster after an explicit wake attempt. */
  watchWake: () => void;
};

const RuntimeSleepContext = React.createContext<RuntimeSleepValue>({
  sleeping: false,
  starting: false,
  known: false,
  refresh: async () => {},
  watchWake: () => {},
});

export function RuntimeSleepProvider({ children }: { children: React.ReactNode }) {
  // Route through the workspace-scoped proxy so the server resolves the runtime
  // from the workspace in the URL, not the ambient cookie (which can lag).
  const apiFetch = useWorkspaceApi();
  const [sleeping, setSleeping] = React.useState(false);
  const [starting, setStarting] = React.useState(false);
  const [known, setKnown] = React.useState(false);
  const [fastUntil, setFastUntil] = React.useState(0);
  // null until the first successful read — the initial observation is a
  // baseline, not a transition, so it must not fire the changed event.
  const lastSleepingRef = React.useRef<boolean | null>(null);
  const lastStartingRef = React.useRef<boolean | null>(null);
  const lastReadAtRef = React.useRef(0);
  const lastReaderRef = React.useRef(apiFetch);

  const watchWake = React.useCallback(() => {
    setFastUntil(Date.now() + TRANSITION_WINDOW_MS);
  }, []);

  const refresh = React.useCallback(async () => {
    try {
      const res = await apiFetch("/api/runtime/status", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        sleeping?: boolean;
        status?: string;
        scaleToZeroEnabled?: boolean;
      };
      const next = Boolean(data.scaleToZeroEnabled && data.sleeping);
      // Only a probing read (scale-to-zero on) tells us anything real about
      // the runtime; the always-on short-circuit reports `sleeping: false`
      // without looking.
      setKnown(data.scaleToZeroEnabled === true);
      const prev = lastSleepingRef.current;
      lastSleepingRef.current = next;
      setSleeping(next);
      const nextStarting = isTransitionalRuntimeStatus(
        typeof data.status === "string" ? data.status : null,
      );
      const prevStarting = lastStartingRef.current;
      lastStartingRef.current = nextStarting;
      setStarting(nextStarting);
      // Fire on sleep flips AND when a boot window closes: the runtime only
      // starts serving agents at the END of `starting`, so runtime-derived
      // caches (/api/agents live flags) must refetch at that moment — not one
      // poll cycle later, which left a brief false "not loaded" flash.
      if (
        (prev !== null && prev !== next) ||
        (prevStarting === true && !nextStarting)
      ) {
        watchWake();
        window.dispatchEvent(new Event(RUNTIME_SLEEP_CHANGED_EVENT));
      }
    } catch {
      // Transient — keep the current state and retry on the next poll.
    }
  }, [apiFetch, watchWake]);

  React.useEffect(() => {
    if (!fastUntil) return;
    const id = setTimeout(() => setFastUntil(0), Math.max(0, fastUntil - Date.now()));
    return () => clearTimeout(id);
  }, [fastUntil]);

  React.useEffect(() => {
    // A hidden tab skips its ticks: nobody is looking, and each read can cost
    // one call of the provider's team-wide hourly API budget — background tabs
    // left open all day were enough to spend all of it. Catch up the moment
    // the tab is shown again instead.
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      // Rescheduling after a state change must not buy an immediate extra read.
      // A newly selected computer must still get its own initial read.
      if (lastReaderRef.current === apiFetch && Date.now() - lastReadAtRef.current < POLL_TRANSITION_MS) return;
      lastReaderRef.current = apiFetch;
      lastReadAtRef.current = Date.now();
      void refresh();
    };
    tick();
    const interval = starting || fastUntil > Date.now() ? POLL_TRANSITION_MS : POLL_MS;
    const id = setInterval(tick, interval);
    const onVisibilityChange = () => {
      // Flicking between tabs shouldn't buy a read each time.
      if (Date.now() - lastReadAtRef.current >= POLL_TRANSITION_MS) tick();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh, starting, fastUntil]);

  const value = React.useMemo<RuntimeSleepValue>(
    () => ({ sleeping, starting, known, refresh, watchWake }),
    [sleeping, starting, known, refresh, watchWake],
  );

  return (
    <RuntimeSleepContext.Provider value={value}>
      {children}
    </RuntimeSleepContext.Provider>
  );
}

export function useRuntimeSleeping(): RuntimeSleepValue {
  return React.useContext(RuntimeSleepContext);
}
