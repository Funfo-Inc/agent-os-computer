"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

import { useLandingLocale } from "./locale";

/**
 * The stage for one motion asset (assets/*.tsx): the fit box that scales the
 * composition to the width it has, the loop that replays its CSS animations,
 * and the swipe hint when a phone is holding the legibility floor.
 *
 * Every asset is a fixed-size composition — sketched SVG outlines, absolute
 * layout — so below its natural width it must SCALE, not reflow. The frame
 * measures the untransformed size (offsetWidth ignores transforms, so the scale
 * never compounds), applies `scale()` and reserves the scaled height. `min` is
 * the legibility floor: past it the asset holds that scale and the box swipes
 * sideways. On a wide screen there is no floor — a cropped product shot beside
 * its own copy reads as a layout bug, not as an invitation to scroll.
 *
 * Playback is class-driven (`.play` / `.still`), toggled on the DOM directly
 * rather than through React state: restarting a CSS animation needs a
 * remove → reflow → add in one tick, and React never writes these classes, so
 * the two don't fight. The loop only runs while the frame is on screen.
 */
export function AssetFrame({
  loopMs,
  min = 0.8,
  swipeHint,
  className,
  children,
}: {
  /** Length of one animation cycle; the loop restarts on this period. */
  loopMs: number;
  /** Smallest scale a phone may draw the asset at before it scrolls instead. */
  min?: number;
  /** Shown under the frame when the asset is wider than the box. */
  swipeHint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const fitRef = React.useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = React.useState(false);
  // Text widths change with the language, so the fit and the loop restart on a switch.
  const { locale } = useLandingLocale();

  React.useEffect(() => {
    const box = fitRef.current;
    const asset = box?.querySelector<HTMLElement>(".fa");
    if (!box || !asset) return;

    let lastWidth = -1;
    const fit = (force = false) => {
      const avail = box.clientWidth;
      const resized = avail !== lastWidth;
      if (!force && !resized) return;
      lastWidth = avail;
      asset.style.transform = "";
      asset.style.margin = "";
      box.style.height = "";
      const naturalWidth = asset.offsetWidth;
      const naturalHeight = asset.offsetHeight;
      let drawn = naturalWidth;
      if (naturalWidth && naturalWidth > avail) {
        const floor = window.innerWidth >= 900 ? 0 : min;
        const k = Math.max(avail / naturalWidth, floor);
        asset.style.transform = `scale(${k})`;
        box.style.height = `${Math.ceil(naturalHeight * k)}px`;
        drawn = naturalWidth * k;
        // scale() leaves the layout box at full size, and the box scrolls over
        // the layout box: without these the swipe runs on past the right edge
        // and the box scrolls vertically into blank space.
        asset.style.marginRight = `${drawn - naturalWidth}px`;
        asset.style.marginBottom = `${naturalHeight * k - naturalHeight}px`;
      }
      // scrollWidth would lie here: some assets draw edges with overflow visible.
      const scrolls = drawn > avail + 2;
      setScrolls(scrolls);
      // A swiping box opens on the middle of the asset, not its left edge: the
      // compositions are centred, and the hero's spine (admin → owner) is cut
      // off at scrollLeft 0. Only on a new width, so a re-entry into view
      // (the forced re-fit) keeps wherever the visitor swiped to.
      if (resized) box.scrollLeft = scrolls ? (drawn - avail) / 2 : 0;
    };

    const resize = new ResizeObserver(() => fit());
    resize.observe(box);

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      asset.classList.remove("play");
      asset.classList.add("still");
    } else {
      asset.classList.remove("still");
    }

    let timer: number | undefined;
    const restart = () => {
      asset.classList.remove("play");
      void asset.offsetWidth; // reflow, so the keyframes start over
      asset.classList.add("play");
    };
    const start = () => {
      if (still || timer !== undefined) return;
      restart();
      timer = window.setInterval(restart, loopMs);
    };
    const stop = () => {
      if (timer === undefined) return;
      window.clearInterval(timer);
      timer = undefined;
    };
    // A hidden tab panel measures 0 wide, so the fit waits for visibility too.
    const visibility = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          fit(true);
          start();
        } else {
          stop();
        }
      },
      { threshold: 0.1 },
    );
    visibility.observe(box);
    fit(true);

    return () => {
      resize.disconnect();
      visibility.disconnect();
      stop();
    };
  }, [loopMs, min, locale]);

  return (
    <div className={cn("lp-shot", className)}>
      <div ref={fitRef} className="fa-fit">
        {children}
      </div>
      {scrolls && swipeHint ? <div className="lp-swipe">{swipeHint}</div> : null}
    </div>
  );
}
