"use client";

import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";

// Ping the keep-alive endpoint this often while the tab is visible AND the user
// has interacted recently. Comfortably below the idle window
// (the driver's idle minutes — 30m in Agent OS Cloud) so last_active_at stays recent for an
// in-use tab, with wide margin for a missed beat; the server throttles the
// underlying write regardless.
const HEARTBEAT_MS = 4 * 60_000;

// Treat the user as "present" if they've produced input within this window.
// Kept a bit longer than the heartbeat interval so someone reading and only
// occasionally scrolling/clicking still keeps each beat alive. Once input stops
// (or the tab is hidden), beats stop and the normal 30m idle window takes over
// from the last beat — so a tab left open-but-untouched still scales to zero.
const ACTIVITY_WINDOW_MS = 5 * 60_000;

// Direct, intentional interactions only. Deliberately NOT `mousemove` — a cursor
// drifting over a parked tab is not "use", and it would pin the runtime awake.
const ACTIVITY_EVENTS = ["keydown", "pointerdown", "wheel", "touchstart"] as const;

/**
 * Foreground runtime keep-alive. Renders nothing — mounted once at the
 * workspace root (next to the sleep gate). While the tab is visible and the
 * user is actively interacting (keystrokes, clicks, scroll, taps), it refreshes
 * the runtime's idle clock so an in-use session never sleeps out from under
 * them. It does NOT wake a sleeping runtime (that stays an explicit user click
 * via the sleep gate) and self-disables when scale-to-zero is off.
 */
export function RuntimeHeartbeat() {
  // Route through the workspace-scoped proxy (/api/w/<slug>/...) so the
  // heartbeat refreshes the runtime of the workspace in the URL, not whatever
  // the ambient active-workspace cookie happens to point at. Held in a ref so
  // the once-only effect below always uses the current workspace without
  // tearing down its interval/listeners on every slug change.
  const apiFetch = useWorkspaceApi();
  const apiFetchRef = React.useRef(apiFetch);
  React.useEffect(() => {
    apiFetchRef.current = apiFetch;
  }, [apiFetch]);

  React.useEffect(() => {
    // Once we learn scale-to-zero is off, stop pinging for the rest of the
    // session — always-on runtimes never sleep, so there is nothing to keep warm.
    let disabled = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    // Mounting the workspace is itself a fresh act of presence (navigation /
    // load), so seed the clock to now and let the first beat fire.
    let lastInteractionAt = Date.now();

    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const markInteraction = () => {
      lastInteractionAt = Date.now();
    };

    const ping = async () => {
      if (disabled) return;
      if (document.visibilityState !== "visible") return;
      // No recent input → the user has stepped away; let the idle clock run.
      if (Date.now() - lastInteractionAt > ACTIVITY_WINDOW_MS) return;
      try {
        const res = await apiFetchRef.current("/api/runtime/heartbeat", {
          method: "POST",
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as { enabled?: boolean };
        if (data.enabled === false) {
          disabled = true;
          stop();
        }
      } catch {
        // Transient — the next interval tick or interaction retries.
      }
    };

    const onVisibility = () => {
      // Returning to the tab is itself an interaction; refresh immediately so
      // coming back from a background tab doesn't wait out a full interval.
      if (document.visibilityState === "visible") {
        markInteraction();
        void ping();
      }
    };

    void ping();
    timer = setInterval(() => void ping(), HEARTBEAT_MS);
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, markInteraction, { passive: true, capture: true });
    }
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, markInteraction, { capture: true });
      }
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return null;
}
