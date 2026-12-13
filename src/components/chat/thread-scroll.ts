/** One scroll owner for the transcript. Message heights stay real and mounted;
 * the reader's place is kept by row anchoring (see `observeThreadScroll`). */
export type ThreadScrollPosition = {
  prompts: { id: string; preview: string }[];
  active: number;
  atBottom: boolean;
  scrollable: boolean;
};

/** Marks one transcript row (a message's wrapper) for the reader's-place anchor. */
export const THREAD_ROW_ATTRIBUTE = "data-thread-row";
// A turn's Activity disclosure counts too: opening it keeps the trigger where
// it is and unfolds the activity below, rather than pinning the reply under it.
const ROW_SELECTOR =
  `[${THREAD_ROW_ATTRIBUTE}], [data-testid="copilot-user-message"], .agent-os-activity-trigger`;

/** A row on screen and where it sat, relative to the viewport's top. */
type RowAnchor = { row: Element; y: number };

/**
 * Follows a growing reply while the reader is at the bottom, and otherwise
 * keeps the reader's place: the rows on screen are noted, and after any
 * change to the transcript the first of them that is still there is put back
 * where it was. That is scroll anchoring done here rather than by the
 * browser, because the browser's falls short exactly when a turn finishes —
 * its activity folds away (Safari has no anchoring at all, and Chromium's
 * picks a node inside the folding activity when some of it is on screen),
 * and hydration swaps the live rows for saved ones (new nodes: a row that
 * was replaced is matched to its twin by text). Without it the reply the
 * reader was looking at jumps by the height of whatever changed above it.
 */
export function observeThreadScroll(
  viewport: HTMLElement,
  content: HTMLElement,
  onPosition: (position: ThreadScrollPosition) => void,
) {
  let following = true;
  let frame = 0;
  let measureFrame = 0;
  let writtenTop = -1;
  let target: (() => number) | null = null;
  let prompts: ThreadScrollPosition["prompts"] = [];
  let offsets: number[] = [];
  let previous: ThreadScrollPosition | null = null;
  let anchors: RowAnchor[] = [];
  const originalOverflowAnchor = viewport.style.overflowAnchor;
  // Two anchorings would fight; this one owns it (see above).
  viewport.style.overflowAnchor = "none";
  const setFollowing = (value: boolean) => {
    following = value;
    if (value) anchors = [];
  };
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const maxTop = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight);

  /** Note the rows on screen (a few suffice), top to bottom. */
  const recordAnchors = () => {
    anchors = [];
    if (following || target) return;
    const top = viewport.getBoundingClientRect().top;
    const bottom = top + viewport.clientHeight;
    for (const row of content.querySelectorAll(ROW_SELECTOR)) {
      const rect = row.getBoundingClientRect();
      if (rect.height === 0 || rect.bottom <= top) continue;
      if (rect.top >= bottom) break;
      anchors.push({ row, y: rect.top - top });
      if (anchors.length === 6) break;
    }
  };

  /** A replaced row's successor: the row near the screen that starts with its text. */
  const twinOf = (lost: Element): Element | null => {
    const text = lost.textContent?.trim().slice(0, 200);
    if (!text) return null;
    const top = viewport.getBoundingClientRect().top;
    const reach = viewport.clientHeight * 2;
    for (const row of content.querySelectorAll(ROW_SELECTOR)) {
      const rect = row.getBoundingClientRect();
      if (rect.height === 0 || rect.bottom < top - reach) continue;
      if (rect.top > top + viewport.clientHeight + reach) break;
      if (row.textContent?.trim().startsWith(text)) return row;
    }
    return null;
  };

  /** After the transcript changed: put the first noted row still shown back where it was. */
  const restoreAnchors = () => {
    if (following || target || !anchors.length) return;
    const top = viewport.getBoundingClientRect().top;
    for (const anchor of anchors) {
      const row = anchor.row.isConnected ? anchor.row : twinOf(anchor.row);
      // Folded away (hidden), or gone without a twin: the next one decides.
      if (!row || row.getClientRects().length === 0) continue;
      const delta = row.getBoundingClientRect().top - top - anchor.y;
      if (Math.abs(delta) >= 1) writeTop(viewport.scrollTop + delta);
      break;
    }
    recordAnchors();
  };

  const publish = () => {
    const atBottom = maxTop() - viewport.scrollTop <= 4;
    // A prompt owns the reply after it, including replies taller than a screen.
    const readingLine = viewport.scrollTop + Math.min(80, viewport.clientHeight / 4);
    let active = 0;
    for (let i = 1; i < offsets.length && offsets[i] <= readingLine; i++) active = i;
    if (atBottom) active = Math.max(0, prompts.length - 1);
    const next = { prompts, active, atBottom, scrollable: maxTop() > 4 };
    if (!previous || previous.prompts !== prompts || previous.active !== active ||
        previous.atBottom !== atBottom || previous.scrollable !== next.scrollable) {
      previous = next;
      onPosition(next);
    }
    recordAnchors();
  };

  const writeTop = (top: number) => {
    viewport.scrollTop = Math.max(0, Math.min(maxTop(), top));
    writtenTop = viewport.scrollTop;
  };

  const stopAnimation = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    target = null;
  };

  const animate = () => {
    frame = 0;
    if (!target) return;
    const destination = Math.max(0, Math.min(maxTop(), target()));
    const distance = destination - viewport.scrollTop;
    // Some browsers round scrollTop to whole pixels: a one-pixel remainder
    // cannot converge with fractional steps, so finish it explicitly.
    if (reducedMotion.matches || Math.abs(distance) <= 1) {
      writeTop(destination);
      target = null;
    } else {
      writeTop(viewport.scrollTop + distance * 0.3);
      frame = requestAnimationFrame(animate);
    }
    publish();
  };

  const moveTo = (getTarget: () => number) => {
    target = getTarget;
    // Streaming updates the destination of the existing animation instead of
    // restarting a native smooth scroll for every token / ResizeObserver tick.
    if (!frame) frame = requestAnimationFrame(animate);
  };

  const measure = () => {
    measureFrame = 0;
    const top = viewport.getBoundingClientRect().top;
    const nodes = Array.from(content.querySelectorAll<HTMLElement>(
      '[data-testid="copilot-user-message"][data-message-id]',
    ));
    const nextPrompts = nodes.map((node) => ({
      id: node.dataset.messageId!,
      preview: (node.querySelector(".agent-os-copilot-user-bubble") ?? node)
        .textContent?.replace(/\s+/g, " ").trim().slice(0, 140) ?? "",
    }));
    if (nextPrompts.length !== prompts.length || nextPrompts.some((prompt, i) =>
      prompt.id !== prompts[i].id || prompt.preview !== prompts[i].preview)) {
      prompts = nextPrompts;
    }
    offsets = nodes.map((node) => node.getBoundingClientRect().top - top + viewport.scrollTop);
    if (following) moveTo(maxTop);
    publish();
  };

  const scheduleMeasure = () => {
    if (!measureFrame) measureFrame = requestAnimationFrame(measure);
  };

  const interrupt = () => {
    setFollowing(false);
    writtenTop = -1;
    stopAnimation();
  };

  const onScroll = () => {
    if (Math.abs(viewport.scrollTop - writtenTop) > 1) {
      if (following && writtenTop >= 0 && viewport.scrollTop > writtenTop) {
        // A downward gesture can overtake our animation while a reply grows.
        // Keep following that intent instead of treating it as reading history.
        moveTo(maxTop);
      } else {
        stopAnimation();
        setFollowing(maxTop() - viewport.scrollTop <= 4);
      }
    }
    publish();
  };
  const onWheel = (event: WheelEvent) => {
    if (event.deltaY === 0) return;
    if (event.deltaY > 0 && following) return;
    interrupt();
    // A downward wheel gesture against the bottom produces no scroll event.
    // It must not silently turn following off for the next incoming token.
    if (event.deltaY > 0 && maxTop() - viewport.scrollTop <= 4) setFollowing(true);
  };
  let touchY = 0;
  const onTouchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY ?? 0; };
  const onTouchMove = (event: TouchEvent) => {
    const delta = touchY - (event.touches[0]?.clientY ?? touchY);
    if (Math.abs(delta) <= 2) return;
    if (delta > 0 && following) return;
    interrupt();
    if (delta > 0 && maxTop() - viewport.scrollTop <= 4) setFollowing(true);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable=true]")) return;
    if ((event.key === "Enter" || event.key === " ") &&
        (event.target as HTMLElement).closest(".agent-os-activity-trigger, .agent-os-tool-row-trigger")) {
      interrupt();
      return;
    }
    if (!["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) return;
    const towardLatest = ["ArrowDown", "PageDown", "End", " "].includes(event.key) && !event.shiftKey;
    if (towardLatest && following) return;
    interrupt();
    if (towardLatest && maxTop() - viewport.scrollTop <= 4) setFollowing(true);
  };
  const onPointerDown = (event: PointerEvent) => {
    // Opening activity means reading earlier work. Preserve the disclosure's
    // position instead of following the newly taller transcript to its end.
    if ((event.target as HTMLElement).closest(".agent-os-activity-trigger, .agent-os-tool-row-trigger")) {
      interrupt();
    }
    // The native scrollbar can be dragged in the middle of an animation.
    if (event.target === viewport && maxTop() > 0) interrupt();
  };

  // Initial history opens at the latest reply without a flight through every
  // earlier message. Async hydration is followed by the same resize observer.
  writeTop(maxTop());
  measure();
  // Both run before the change is painted: mutations right after a commit
  // (a fold and an equal growth leave the size unchanged), resizes for what
  // changes height without one (an image loading, the window resizing).
  const onChange = () => {
    restoreAnchors();
    scheduleMeasure();
  };
  const resize = new ResizeObserver(onChange);
  resize.observe(content);
  resize.observe(viewport);
  const mutations = new MutationObserver(onChange);
  mutations.observe(content, { childList: true, characterData: true, subtree: true });
  viewport.addEventListener("scroll", onScroll, { passive: true });
  viewport.addEventListener("wheel", onWheel, { passive: true });
  viewport.addEventListener("touchstart", onTouchStart, { passive: true });
  viewport.addEventListener("touchmove", onTouchMove, { passive: true });
  viewport.addEventListener("keydown", onKeyDown);
  viewport.addEventListener("pointerdown", onPointerDown);

  return {
    jumpToPrompt(index: number) {
      if (offsets[index] === undefined) return;
      setFollowing(false);
      moveTo(() => offsets[index] - 24);
    },
    scrollToLatest() {
      setFollowing(true);
      moveTo(maxTop);
    },
    destroy() {
      stopAnimation();
      viewport.style.overflowAnchor = originalOverflowAnchor;
      cancelAnimationFrame(measureFrame);
      resize.disconnect();
      mutations.disconnect();
      viewport.removeEventListener("scroll", onScroll);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("touchstart", onTouchStart);
      viewport.removeEventListener("touchmove", onTouchMove);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("pointerdown", onPointerDown);
    },
  };
}
