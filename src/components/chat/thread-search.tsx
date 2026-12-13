"use client";

import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  ACTIVE_HIT_ATTR,
  clearHighlights,
  paintMatches,
  revealMessage,
} from "@/components/chat/thread-search-dom";
import {
  findThreadMatches,
  type SearchableThreadMessage,
  type ThreadSearchHit,
} from "@/lib/chat/thread-search";
import { useT } from "@/lib/i18n";

/**
 * Find-in-thread: a browser-style find bar over the messages already loaded
 * into the open conversation.
 *
 * Two halves, deliberately kept apart:
 *
 *  - matching runs on the message DATA (`findThreadMatches`), so collapsed
 *    prose remains searchable and renderer markup doesn't affect the count.
 *    Navigation also supports virtualized layouts with unmounted bubbles.
 *  - highlighting runs on the DOM, over whatever rows happen to be mounted,
 *    and is repainted as the transcript changes. It uses the CSS Custom
 *    Highlight API so no wrapper elements are injected into React's tree
 *    (which would be reverted on the next commit, and would break text
 *    selection across a match).
 *
 * Where the two disagree the count is authoritative and the paint is
 * best-effort: a match split across element boundaries by markdown
 * (`he**ll**o`) is counted but can't be highlighted, and a match inside a
 * collapsed region is highlighted where the reader can't see it until the
 * active-hit styling in globals.css unclamps it.
 *
 * The DOM half lives in `thread-search-dom.ts`; this file is the bar and
 * the state that drives both.
 */

/**
 * Opens the find bar on ⌘F / Ctrl+F while a conversation is on screen.
 *
 * Taking the browser's own shortcut keeps the search scoped to this thread
 * and includes prose inside collapsed bubbles.
 */
export function useThreadSearchHotkey(onOpen: () => void, enabled: boolean): void {
  React.useEffect(() => {
    if (!enabled) return;
    const handle = (event: KeyboardEvent) => {
      if (event.key !== "f" && event.key !== "F") return;
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.altKey) return;
      event.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [enabled, onOpen]);
}

export function ThreadSearchBar({
  messages,
  focusSignal,
  onClose,
}: {
  /** The exact array the chat view renders — indices are virtualizer rows. */
  messages: readonly SearchableThreadMessage[];
  /** Bumped by the host to pull focus back into the field (re-pressing ⌘F). */
  focusSignal: number;
  onClose: () => void;
}) {
  const t = useT();
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);

  const hits = React.useMemo(
    () => findThreadMatches(messages, query),
    [messages, query],
  );
  // Hits shrink as a query is typed out, and shift while a run streams in.
  // Clamping on read (rather than resetting in an effect) keeps the bar from
  // rendering a stale "7 / 3" for a frame.
  const activePosition = hits.length === 0 ? -1 : Math.min(activeIndex, hits.length - 1);
  const activeHit: ThreadSearchHit | undefined =
    activePosition === -1 ? undefined : hits[activePosition];
  const activeMessageId = activeHit?.messageId ?? null;

  // Mount, then every later ⌘F: focus and select, so the shortcut replaces
  // the previous query the way a browser's find bar does.
  React.useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [focusSignal]);

  // Scroll to the parked hit. Keyed on the message id (not the hit object)
  // so a streaming turn that renumbers the list doesn't re-scroll the user.
  React.useEffect(() => {
    const pane = barRef.current?.closest<HTMLElement>(".agent-os-composer-scope");
    if (!pane || !activeHit) return;
    let cancelled = false;
    void revealMessage(
      pane,
      activeHit.messageId,
      activeHit.index,
      messages.length,
      () => cancelled,
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMessageId]);

  // Repaint whenever the query or the parked hit changes, and again whenever
  // the virtualizer swaps rows underneath us (a scroll mounts new bubbles
  // that carry no highlight yet). Attribute mutations are deliberately not
  // observed — this pass sets one, which would re-trigger itself.
  React.useEffect(() => {
    const pane = barRef.current?.closest<HTMLElement>(".agent-os-composer-scope");
    if (!pane) return;
    let frame = 0;
    const repaint = () => {
      frame = 0;
      paintMatches(pane, query, activeMessageId);
    };
    repaint();
    const observer = new MutationObserver(() => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(repaint);
    });
    observer.observe(pane, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [query, activeMessageId]);

  // Leave the transcript exactly as we found it.
  React.useEffect(() => {
    const pane = barRef.current?.closest<HTMLElement>(".agent-os-composer-scope");
    return () => {
      clearHighlights();
      if (!pane) return;
      for (const marked of pane.querySelectorAll(`[${ACTIVE_HIT_ATTR}]`)) {
        marked.removeAttribute(ACTIVE_HIT_ATTR);
      }
    };
  }, []);

  const step = React.useCallback(
    (delta: number) => {
      if (hits.length === 0) return;
      setActiveIndex((current) => {
        const from = Math.min(current, hits.length - 1);
        return (from + delta + hits.length) % hits.length;
      });
    },
    [hits.length],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowUp" || event.shiftKey ? -1 : 1);
    }
  };

  const trimmed = query.trim();
  const status =
    trimmed.length === 0
      ? ""
      : hits.length === 0
        ? t("No matches")
        : `${activePosition + 1}/${hits.length}`;

  return (
    <div
      ref={barRef}
      role="search"
      className="absolute right-3 top-2 z-30 flex items-center gap-0.5 rounded-full border bg-card/95 py-1 pl-3 pr-1 shadow-md backdrop-blur"
    >
      <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
        placeholder={t("Search this conversation")}
        aria-label={t("Search this conversation")}
        className="w-40 bg-transparent px-1.5 text-sm outline-none placeholder:text-muted-foreground @2xl:w-52"
      />
      <span
        role="status"
        className={`shrink-0 whitespace-nowrap px-1 text-[11px] tabular-nums ${
          trimmed.length > 0 && hits.length === 0
            ? "text-amber-600 dark:text-amber-400"
            : "text-muted-foreground"
        }`}
      >
        {status}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={hits.length === 0}
        onClick={() => step(-1)}
        aria-label={t("Previous match")}
        title={t("Previous match")}
      >
        <ChevronUp className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={hits.length === 0}
        onClick={() => step(1)}
        aria-label={t("Next match")}
        title={t("Next match")}
      >
        <ChevronDown className="size-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onClose}
        aria-label={t("Close search")}
        title={t("Close search")}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}
