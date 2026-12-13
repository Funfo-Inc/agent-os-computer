"use client";

import * as React from "react";

/**
 * Optimistic completion for a lane's chat-grant step (see `chatGrantStep` in
 * lanes.ts): handing the setup prompt to the agent IS the step's completing
 * act — sending it straight from the step, or copying it to send by hand —
 * while the grant itself happens later in chat, driven by the agent. The ack is a
 * local, per-browser stamp (workspace + lane + agent); the lane's REAL grant
 * state (the adapter's `grantDone`) supersedes it once the runtime reports
 * the grant, and disconnecting clears it.
 *
 * Deliberately localStorage, not server state: the ack only bridges the gap
 * for the person doing the setup — everyone else converges on the real
 * state at the next status read.
 */

const EVENT = "agent-os:chat-grant-ack";

function ackKey(workspaceSlug: string, laneId: string, agentSlug: string): string {
  return `agent-os:chat-grant-ack:${workspaceSlug}:${laneId}:${agentSlug}`;
}

export function readChatGrantAck(
  workspaceSlug: string | null | undefined,
  laneId: string,
  agentSlug: string,
): boolean {
  if (!workspaceSlug || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(ackKey(workspaceSlug, laneId, agentSlug)) !== null;
  } catch {
    return false;
  }
}

export function stampChatGrantAck(
  workspaceSlug: string | null | undefined,
  laneId: string,
  agentSlug: string,
): void {
  if (!workspaceSlug || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      ackKey(workspaceSlug, laneId, agentSlug),
      new Date().toISOString(),
    );
  } catch {
    // Storage unavailable (private mode / quota) — the step just stays
    // pending until the real grant state lands.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function clearChatGrantAck(
  workspaceSlug: string | null | undefined,
  laneId: string,
  agentSlug: string,
): void {
  if (!workspaceSlug || typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ackKey(workspaceSlug, laneId, agentSlug));
  } catch {
    // Nothing to clear if storage is unavailable.
  }
  window.dispatchEvent(new Event(EVENT));
}

// Monotonic change counter so render-time `readChatGrantAck` calls re-run on
// every stamp/clear (same tab via EVENT, other tabs via `storage`).
let ackVersion = 0;

function subscribe(onStoreChange: () => void): () => void {
  const handler = () => {
    ackVersion += 1;
    onStoreChange();
  };
  window.addEventListener(EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

/**
 * Re-renders the caller whenever any ack changes. Returns -1 on the server
 * and the hydration render (localStorage reads must stay off until then to
 * keep server and client markup identical), a non-negative version after.
 */
export function useChatGrantAckVersion(): number {
  return React.useSyncExternalStore(
    subscribe,
    () => ackVersion,
    () => -1,
  );
}
