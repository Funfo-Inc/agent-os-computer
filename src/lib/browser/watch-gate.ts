// Whether the Browser tab beside a chat may watch an agent's browser, and
// what to tell it when it may not yet. The token route asks this after it has
// checked the person may run the agent (browser/takeover-token/route.ts).
//
// Pure, so the rules have a test of their own; the route does the reading.

import { imageRefSemver } from "@/lib/specialists/auto-update-logic";
import { compareSemver } from "@/lib/specialists/templates";

/**
 * The first agent computer that opens a watch in the cloud: one that takes
 * the chat from a signed token (browser-takeover-token.ts). An older one
 * answers 404 to a watch there.
 */
export const CLOUD_BROWSER_WATCH_MIN_VERSION = "0.370.0";

export type BrowserWatchState =
  /** A token is minted: the tab connects. */
  | "ready"
  /**
   * The chat has not started yet (no message sent): the agent has no tabs in
   * it, and there is nothing to check the person against. The tab waits for
   * the agent to browse there.
   */
  | "no-chat"
  /** The agent computer is asleep, and the tab did not ask to wake it. */
  | "asleep"
  /** The agent computer is too old to open a watch in the cloud. */
  | "update";

/** What `getSessionAccess` said about the chat, reduced to what the gate needs. */
export type WatchChatAccess =
  | { ok: true; agentSlug: string; role: "owner" | "viewer" }
  | { ok: false; status: 403 | 404 | 500; error: string };

export type BrowserWatchGate =
  | { ok: true; state: Exclude<BrowserWatchState, "asleep"> }
  | { ok: false; status: 400 | 403 | 409 | 500; error: string };

/**
 * Decide everything that does not need the agent computer itself.
 *
 * - The chat must be one the person may open (its owner, or someone it was
 *   shared with) and must be with this agent: the watch shows that chat's
 *   tabs, and the runtime takes the chat from the token alone.
 * - A chat with no row yet is a chat nobody has written in. In the cloud the
 *   tab waits ("no-chat"): its id is the client's word, and there is no owner
 *   to check it against. On a person's own computer there is only that
 *   person, so the tab may open the browser there before the first message,
 *   as it always could.
 * - In the cloud the agent computer must be new enough. An image whose
 *   version cannot be read is let through, as the template gate does: the
 *   socket then says for itself.
 */
export function browserWatchGate(input: {
  agentSlug: string;
  access: WatchChatAccess;
  /** A person's own computer (provider `local`). */
  local: boolean;
  /** `workspace_runtimes.runtime_image_ref`. */
  imageRef: string | null;
}): BrowserWatchGate {
  const { access } = input;
  if (!access.ok) {
    if (access.status === 404) return { ok: true, state: input.local ? "ready" : "no-chat" };
    return { ok: false, status: access.status, error: access.error };
  }
  if (access.agentSlug !== input.agentSlug) {
    return { ok: false, status: 409, error: "this chat is with another agent" };
  }
  if (!input.local) {
    const deployed = imageRefSemver(input.imageRef);
    if (deployed && compareSemver(deployed, CLOUD_BROWSER_WATCH_MIN_VERSION) < 0) {
      return { ok: true, state: "update" };
    }
  }
  return { ok: true, state: "ready" };
}

/** A chat id as the tab sends it: a short, plain string, or nothing. */
export function watchThreadId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const thread = value.trim();
  return thread && thread.length <= 200 && !/[\u0000-\u001f]/.test(thread) ? thread : null;
}
