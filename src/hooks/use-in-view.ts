"use client";

import * as React from "react";

type InViewOptions = {
  /** How far outside the screen still counts, as a CSS length ("200px"). */
  margin?: string;
  /** Stay true after the first time: for loading something once. */
  once?: boolean;
  /** The answer until the browser has reported one. */
  initial?: boolean;
};

/**
 * What one observer callback says about an element: null when it says nothing.
 *
 * A callback can carry several entries for the same element, oldest first.
 * The browser adds one each frame the answer changes and hands them over
 * together when the page is busy. A thread that scrolls to its end right after
 * it mounts gives `[off screen, on screen]` in one callback, so the first entry
 * is the wrong one to read: the answer now is the last. For `once`, any entry
 * that was on screen counts, so something scrolled past still loads.
 */
export function inViewFromEntries(
  entries: readonly Pick<IntersectionObserverEntry, "isIntersecting">[],
  once: boolean,
): boolean | null {
  if (entries.length === 0) return null;
  if (once) return entries.some((entry) => entry.isIntersecting);
  return entries[entries.length - 1]!.isIntersecting;
}

/**
 * Is this element on screen, or within `margin` of it?
 *
 * `margin` is given to the observer twice. `rootMargin` only grows the browser
 * window's edge. An element inside a scrolling area (a chat thread) is cut off
 * at that area's edge first, where only `scrollMargin` applies. A browser
 * without `scrollMargin` ignores it and reports the element when it is on
 * screen.
 */
export function useInView(
  ref: React.RefObject<Element | null>,
  { margin = "0px", once = false, initial = false }: InViewOptions = {},
): boolean {
  const [inView, setInView] = React.useState(initial);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      const next = inViewFromEntries(entries, once);
      if (next === null) return;
      setInView(next);
      if (once && next) observer.disconnect();
    }, { rootMargin: margin, scrollMargin: margin } as IntersectionObserverInit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, margin, once]);
  return inView;
}
