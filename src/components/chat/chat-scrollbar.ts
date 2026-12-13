/**
 * The chat's scrollbar shows only while it is in use, like the Mac's overlay
 * scrollbars: while the area scrolls and for a moment after, and while the
 * pointer is at the bar's edge, so it can still be found and dragged. Without
 * this a Mac with a mouse attached (and the Mac app's web view with it) draws
 * the bar all the time. The look is in globals.css (`.chat-scrollbar`).
 */
export const CHAT_SCROLLBAR_SELECTOR = ".chat-scrollbar";
/** Set on a `.chat-scrollbar` element while its bar should show. */
export const SCROLLBAR_ACTIVE_ATTRIBUTE = "data-scrollbar-active";
/** How long the bar stays after the last scroll, or after the pointer leaves it. */
export const SCROLLBAR_HIDE_AFTER_MS = 1000;
// The bar is 12px wide (globals.css); a little more, so it shows as the pointer
// reaches for it.
const EDGE_PX = 16;

function asElement(target: EventTarget | null): Element | null {
  return target && (target as Node).nodeType === 1 ? (target as Element) : null;
}

/** Whether `clientX` is on the strip where `element`'s vertical bar is drawn. */
function overBar(element: Element, clientX: number): boolean {
  return (
    clientX >= element.getBoundingClientRect().right - EDGE_PX &&
    element.scrollHeight > element.clientHeight
  );
}

/** Listens on the whole document, so every `.chat-scrollbar` on any page gets
 * it without wiring its own ref. Returns the uninstall. */
export function installChatScrollbarAutoHide(doc: Document): () => void {
  const view = doc.defaultView;
  if (!view) return () => {};
  const timers = new Map<Element, number>();
  let hovered: Element | null = null;

  const show = (element: Element) => {
    const timer = timers.get(element);
    if (timer !== undefined) view.clearTimeout(timer);
    timers.delete(element);
    element.setAttribute(SCROLLBAR_ACTIVE_ATTRIBUTE, "");
  };

  const hideSoon = (element: Element) => {
    const timer = timers.get(element);
    if (timer !== undefined) view.clearTimeout(timer);
    timers.set(
      element,
      view.setTimeout(() => {
        timers.delete(element);
        if (hovered !== element) element.removeAttribute(SCROLLBAR_ACTIVE_ATTRIBUTE);
      }, SCROLLBAR_HIDE_AFTER_MS),
    );
  };

  const hover = (element: Element | null) => {
    if (element === hovered) return;
    const left = hovered;
    hovered = element;
    if (left) hideSoon(left);
    if (element) show(element);
  };

  // Scroll events don't bubble, but they do pass through the document on the
  // way down, so one capturing listener sees every scroller's.
  const onScroll = (event: Event) => {
    const element = asElement(event.target);
    if (!element?.matches(CHAT_SCROLLBAR_SELECTOR)) return;
    show(element);
    if (hovered !== element) hideSoon(element);
  };

  const onPointerMove = (event: PointerEvent) => {
    // A finger scrolls the area itself, which shows the bar.
    if (event.pointerType !== "mouse") return;
    const element = asElement(event.target)?.closest(CHAT_SCROLLBAR_SELECTOR) ?? null;
    hover(element && overBar(element, event.clientX) ? element : null);
  };

  // Leaving the window sends no further move to say the pointer left the bar.
  const onPointerOut = (event: PointerEvent) => {
    if (event.relatedTarget === null) hover(null);
  };

  const options = { capture: true, passive: true } as const;
  doc.addEventListener("scroll", onScroll, options);
  doc.addEventListener("pointermove", onPointerMove, options);
  doc.addEventListener("pointerout", onPointerOut, options);
  return () => {
    doc.removeEventListener("scroll", onScroll, options);
    doc.removeEventListener("pointermove", onPointerMove, options);
    doc.removeEventListener("pointerout", onPointerOut, options);
    for (const timer of timers.values()) view.clearTimeout(timer);
    timers.clear();
    hovered = null;
  };
}
