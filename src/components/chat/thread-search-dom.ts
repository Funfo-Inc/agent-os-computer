/**
 * The DOM half of find-in-thread: everything that touches the rendered
 * transcript rather than the message data. Split out from
 * `thread-search.tsx` so the scroll convergence below can be exercised
 * against a real layout engine without mounting React.
 *
 * See `thread-search.tsx` for why the search is split into a data half and
 * a DOM half at all.
 */

/** Registered highlight names; paired with `::highlight()` rules in globals.css. */
const HIGHLIGHT_ALL = "agent-os-thread-search";
const HIGHLIGHT_ACTIVE = "agent-os-thread-search-active";

/** Marks the bubble the find bar is currently parked on. */
export const ACTIVE_HIT_ATTR = "data-agent-os-search-hit";
export const THREAD_ACTIVITY_REVEAL_EVENT = "agent-os:reveal-thread-activity";

/**
 * How many scroll-and-remeasure rounds `revealMessage` gets before giving
 * up. Each round lands closer (the virtualizer measures the rows it just
 * mounted), so a jump across a thousand messages settles in a handful;
 * the cap only exists so a layout that never converges can't spin.
 */
const REVEAL_ROUNDS = 14;

type PaneElements = {
  list: HTMLElement;
  /** Null when the transcript is short enough not to scroll at all. */
  scroller: HTMLElement | null;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/**
 * Locate the message list and its scroll container inside the chat pane.
 *
 * Resolved by walking up from the list rather than by selector: which
 * element actually scrolls is a CopilotKit layout detail that differs
 * between its auto-scroll modes, and the walk keeps working when it moves.
 */
function paneElements(pane: HTMLElement): PaneElements | null {
  const list = pane.querySelector<HTMLElement>(".agent-os-copilot-message-list");
  if (!list) return null;
  let node = list.parentElement;
  while (node && node !== pane) {
    const { overflowY } = getComputedStyle(node);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight + 1
    ) {
      return { list, scroller: node };
    }
    node = node.parentElement;
  }
  return { list, scroller: null };
}

function bubbleFor(list: HTMLElement, messageId: string): HTMLElement | null {
  // Message ids carry `:` suffixes (`<id>:assistant`), which a quoted
  // attribute selector handles; only quotes and backslashes need escaping.
  const escaped = messageId.replace(/["\\]/g, "\\$&");
  return list.querySelector<HTMLElement>(`[data-message-id="${escaped}"]`);
}

/** Scroll `el` to the middle of the viewport, or just below its top if it's taller. */
function centerOn(scroller: HTMLElement, el: HTMLElement): void {
  const scrollerRect = scroller.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const slack = Math.max(16, (scroller.clientHeight - elRect.height) / 2);
  const target = scroller.scrollTop + (elRect.top - scrollerRect.top) - slack;
  scroller.scrollTop = clamp(target, 0, scroller.scrollHeight - scroller.clientHeight);
}

/**
 * Move the scroll position toward a virtualized row that isn't mounted yet.
 *
 * The virtualizer lays rows out absolutely inside a sizer div whose height
 * is the estimated total, so a row's offset can be extrapolated from the
 * nearest mounted row plus the average row height. The estimate is wrong —
 * rows vary wildly in height — but it only has to be close enough to mount
 * the target's neighbourhood, after which the next round measures for real.
 *
 * Returns false when the list isn't virtualized (nothing to seek toward).
 */
function seekTowardIndex(
  scroller: HTMLElement,
  list: HTMLElement,
  index: number,
  total: number,
): boolean {
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-index]"));
  const sizer = rows[0]?.parentElement;
  if (!sizer || rows.length === 0) return false;

  let nearest = rows[0];
  let nearestIndex = Number(rows[0].dataset.index);
  for (const row of rows) {
    const rowIndex = Number(row.dataset.index);
    if (Number.isNaN(rowIndex)) continue;
    if (Math.abs(rowIndex - index) < Math.abs(nearestIndex - index)) {
      nearest = row;
      nearestIndex = rowIndex;
    }
  }
  if (Number.isNaN(nearestIndex)) return false;

  const sizerTop = sizer.getBoundingClientRect().top;
  const averageRow = sizer.offsetHeight / Math.max(1, total);
  const nearestStart = nearest.getBoundingClientRect().top - sizerTop;
  const estimatedStart = nearestStart + (index - nearestIndex) * averageRow;
  const sizerOffset =
    sizerTop - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const maxScroll = scroller.scrollHeight - scroller.clientHeight;

  const before = scroller.scrollTop;
  scroller.scrollTop = clamp(
    sizerOffset + estimatedStart - scroller.clientHeight / 3,
    0,
    maxScroll,
  );
  if (Math.abs(scroller.scrollTop - before) < 1) {
    // The estimate says "stay put" but the row still isn't mounted — walk a
    // screenful in its direction so the next round has fresh measurements.
    const direction = index > nearestIndex ? 1 : -1;
    scroller.scrollTop = clamp(
      before + direction * scroller.clientHeight * 0.8,
      0,
      maxScroll,
    );
  }
  return true;
}

/**
 * Bring a message into view, mounting it first if the virtualizer has it
 * unmounted. Resolves once it is centered (or once we give up).
 */
export async function revealMessage(
  pane: HTMLElement,
  messageId: string,
  index: number,
  total: number,
  cancelled: () => boolean,
): Promise<void> {
  for (let round = 0; round < REVEAL_ROUNDS; round += 1) {
    if (cancelled()) return;
    const elements = paneElements(pane);
    if (!elements) return;
    const { list, scroller } = elements;
    const bubble = bubbleFor(list, messageId);
    if (bubble) {
      if (bubble.closest("[hidden]")) {
        bubble.dispatchEvent(new CustomEvent(THREAD_ACTIVITY_REVEAL_EVENT, { bubbles: true }));
        await nextFrame();
        await nextFrame();
        if (cancelled()) return;
      }
      // Expanding activity can turn a short transcript into a scrolling one.
      const revealedScroller = paneElements(pane)?.scroller;
      if (revealedScroller) centerOn(revealedScroller, bubble);
      return;
    }
    if (!scroller || !seekTowardIndex(scroller, list, index, total)) return;
    // Two frames: one for the virtualizer's scroll handler to re-render,
    // one for the browser to lay the new rows out before we measure them.
    await nextFrame();
    await nextFrame();
  }
}

/**
 * `HighlightRegistry` is maplike at runtime, but TypeScript's lib.dom only
 * declares `forEach` on it — so the two methods we need are spelled out here
 * rather than reached for through a bare cast at each call site.
 */
type HighlightRegistryLike = {
  set(name: string, highlight: Highlight): void;
  delete(name: string): void;
};

/** The registry, or null on a browser without the CSS Custom Highlight API. */
function highlightRegistry(): HighlightRegistryLike | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  if (typeof Highlight !== "function") return null;
  return CSS.highlights as unknown as HighlightRegistryLike;
}

const HIGHLIGHT_STYLE_ID = "agent-os-thread-search-highlight-styles";

/**
 * The `::highlight()` rules that paint the matches, injected at runtime.
 *
 * They can't live in globals.css: Lightning CSS (the parser Next runs that
 * file through) doesn't know the pseudo-element and fails the whole
 * stylesheet rather than skipping the rule. Injecting them hands the
 * selector straight to the browser, which either understands it or ignores
 * it — the same graceful degradation the rest of this module assumes.
 *
 * Only `color`, `background-color`, `text-decoration`, `text-shadow` and
 * `-webkit-text-stroke` have any effect inside `::highlight()`.
 */
function ensureHighlightStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(HIGHLIGHT_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = HIGHLIGHT_STYLE_ID;
  style.textContent = `
::highlight(${HIGHLIGHT_ALL}) {
  background-color: oklch(0.88 0.15 90 / 0.5);
  color: inherit;
}
::highlight(${HIGHLIGHT_ACTIVE}) {
  background-color: oklch(0.82 0.17 78);
  color: oklch(0.25 0.05 78);
}
.dark ::highlight(${HIGHLIGHT_ALL}) {
  background-color: oklch(0.75 0.15 90 / 0.4);
  color: inherit;
}
.dark ::highlight(${HIGHLIGHT_ACTIVE}) {
  background-color: oklch(0.78 0.17 78);
  color: oklch(0.2 0.04 78);
}
`;
  document.head.appendChild(style);
}

export function clearHighlights(): void {
  const registry = highlightRegistry();
  if (!registry) return;
  registry.delete(HIGHLIGHT_ALL);
  registry.delete(HIGHLIGHT_ACTIVE);
}

/**
 * Repaint the match highlights and the active-bubble marker over the rows
 * that are mounted right now.
 */
export function paintMatches(
  pane: HTMLElement,
  query: string,
  activeMessageId: string | null,
): void {
  for (const stale of pane.querySelectorAll<HTMLElement>(`[${ACTIVE_HIT_ATTR}]`)) {
    if (stale.dataset.messageId !== activeMessageId) {
      stale.removeAttribute(ACTIVE_HIT_ATTR);
    }
  }
  const elements = paneElements(pane);
  if (!elements) {
    clearHighlights();
    return;
  }
  const { list } = elements;
  const active = activeMessageId ? bubbleFor(list, activeMessageId) : null;
  if (active) active.setAttribute(ACTIVE_HIT_ATTR, "active");

  const registry = highlightRegistry();
  if (!registry) return;
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    clearHighlights();
    return;
  }
  ensureHighlightStyles();

  // Only mounted bubbles are walked, so these stay small even on a thread
  // with thousands of matches — the virtualizer keeps ~20 rows alive.
  const allMatches: Range[] = [];
  const activeMatches: Range[] = [];
  for (const bubble of list.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const into = bubble === active ? activeMatches : allMatches;
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const haystack = (node.nodeValue ?? "").toLowerCase();
      let from = 0;
      for (;;) {
        const at = haystack.indexOf(needle, from);
        if (at === -1) break;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        into.push(range);
        from = at + needle.length;
      }
      node = walker.nextNode();
    }
  }
  registry.set(HIGHLIGHT_ALL, new Highlight(...allMatches));
  registry.set(HIGHLIGHT_ACTIVE, new Highlight(...activeMatches));
}

