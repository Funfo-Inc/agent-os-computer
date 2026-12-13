"use client";

import * as React from "react";

import type { FeedMessage } from "@/components/shell/types";

/** How long the flash stays before the row goes back to being a row. */
const FLASH_MS = 2_600;

/**
 * How many extra pages of history to pull looking for the target.
 *
 * A notification is usually minutes old, so the message is on the newest page
 * and this never fires. The bound exists for the other case — an old
 * notification, or a busy channel — where paging back forever would be a
 * runaway loop against a channel that may have years of history. Five pages is
 * ~250 messages: deep enough to cover a weekend of catching up, shallow enough
 * that giving up is quick.
 */
const MAX_PAGES_BACK = 5;

/**
 * How many frames to keep looking for the row's element.
 *
 * A reply only exists in the DOM once the thread panel has mounted, and that
 * mount is a state change we make one line earlier — so the first frame after
 * it is usually, but not reliably, enough. Retrying for ~20 frames costs
 * nothing when the node is already there (the first look finds it) and covers
 * a slow mount without a magic-number timeout.
 */
const MAX_REVEAL_FRAMES = 20;

/**
 * What to do about a focus target on this render.
 *
 * Pure and exported for its test. This decision has been wrong twice: an
 * `InfiniteQuery` reports `hasNextPage: false` until a page actually lands, so
 * a first render — empty list, nothing loaded, nothing "older" yet — looks
 * exactly like "searched everywhere and it isn't there" unless the in-flight
 * states are checked FIRST. That mistake gave up and cleared the URL before
 * the channel had loaded a single message.
 */
export type FocusStep = "wait" | "page-back" | "give-up" | "reveal";

export function nextFocusStep(input: {
  found: boolean;
  /** The first page is still in flight. */
  loading: boolean;
  /** An older page is in flight. */
  loadingOlder: boolean;
  /** History exists past what is loaded — false while nothing is loaded yet. */
  hasOlder: boolean;
  pagesPulled: number;
}): FocusStep {
  if (input.found) return "reveal";
  // Order matters: a fetch in flight is not evidence of absence.
  if (input.loading || input.loadingOlder) return "wait";
  if (input.hasOlder && input.pagesPulled < MAX_PAGES_BACK) return "page-back";
  return "give-up";
}

/**
 * Land the reader on one message: open its thread, page back until it is
 * loaded, scroll to it, and flash it.
 *
 * The deep link (`?message=`) comes from an inbox notification, whose whole
 * promise is "here is the thing that happened" — dropping the reader at the top
 * of a channel to hunt for it themselves is the promise unkept.
 *
 * Only the message id travels in the URL. The thread root is read off the
 * target's own `parent_id`: the feed lives inside the chat module, and
 * `?thread=` is that module's parameter for selecting a conversation, so a feed
 * message id there is claimed by the shell and cleared before the feed sees it.
 *
 * Runs at most once per target. The caller clears the param once this reports
 * back, so a reload doesn't re-scroll and a back-navigation doesn't fight the
 * reader for the scroll position.
 */
export function useFocusMessage(input: {
  focusMessageId: string | null;
  messages: FeedMessage[];
  /** The channel's first page is still loading. */
  loading: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  /** Opens the thread panel — a reply only exists in the DOM once it is open. */
  onOpenThread: (threadRootId: string) => void;
  /** Called once the message was reached, or once we gave up looking. */
  onSettled: () => void;
}): void {
  const {
    focusMessageId,
    messages,
    loading,
    hasOlder,
    loadingOlder,
    loadOlder,
    onOpenThread,
    onSettled,
  } = input;
  // Refs, not state: these steer the effect without re-running it, and a
  // re-render mid-search must not restart the paging.
  const handled = React.useRef<string | null>(null);
  const pagesPulled = React.useRef(0);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (!focusMessageId) return;
    if (handled.current === focusMessageId) return;

    const target = messages.find((message) => message.id === focusMessageId);
    const step = nextFocusStep({
      found: Boolean(target),
      loading,
      loadingOlder,
      hasOlder,
      pagesPulled: pagesPulled.current,
    });
    if (step === "wait") return;
    if (step === "page-back") {
      pagesPulled.current += 1;
      loadOlder();
      return;
    }
    if (step === "give-up" || !target) {
      handled.current = focusMessageId;
      onSettled();
      return;
    }

    handled.current = focusMessageId;
    // A reply lives in the thread panel, so the panel has to be open before
    // there is anything to scroll to.
    if (target.parent_id) onOpenThread(target.parent_id);

    // Deliberately NOT torn down by this effect's cleanup. The channel polls,
    // so `messages` gets a fresh identity every few seconds; cancelling on a
    // dependency change would abort the reveal, and the re-run would then
    // short-circuit on `handled` above and silently never scroll. `alive`
    // stops it on unmount, which is the only case that actually needs to.
    revealMessage(focusMessageId, alive, onSettled);
  }, [
    focusMessageId,
    messages,
    loading,
    hasOlder,
    loadingOlder,
    loadOlder,
    onOpenThread,
    onSettled,
  ]);
}

/**
 * Scroll the row into view and flash it, once it exists.
 *
 * Detached from React's lifecycle on purpose — see the call site. Reports back
 * exactly once, whether or not the element ever showed up.
 */
function revealMessage(
  messageId: string,
  alive: React.RefObject<boolean>,
  onSettled: () => void,
): void {
  let framesLeft = MAX_REVEAL_FRAMES;
  const look = () => {
    if (!alive.current) return;
    const nodes = document.querySelectorAll<HTMLElement>(
      `[data-message-id="${CSS.escape(messageId)}"]`,
    );
    // A thread's opening message renders twice while its panel is open — once
    // in the channel, once at the top of the panel. The panel comes later in
    // the DOM and is the one the reader is looking at.
    const node = nodes[nodes.length - 1];
    if (!node) {
      if (framesLeft-- > 0) {
        requestAnimationFrame(look);
        return;
      }
      onSettled();
      return;
    }
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    node.classList.add("agent-os-message-focus");
    setTimeout(() => node.classList.remove("agent-os-message-focus"), FLASH_MS);
    onSettled();
  };
  requestAnimationFrame(look);
}
