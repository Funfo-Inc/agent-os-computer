"use client";

import { Maximize, Minus, Plus } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { clamp } from "./sketch";
import { DRAG_SLOP_PX } from "./drag-gesture";
import { addTouchPoint, captureTouchPoints } from "./touch-points";

export type PanZoomView = { x: number; y: number; k: number };

export type PanZoomController = {
  view: PanZoomView;
  viewRef: React.RefObject<PanZoomView>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoomBy: (factor: number) => void;
  fitView: () => void;
  /** The zoom `fitView` would land on, or null before the container mounts. */
  fitZoom: () => number | null;
  /** Center a world-space rect in the container, zoomed to fill it (padded, clamped). */
  focusRect: (rect: { x: number; y: number; w: number; h: number }, maxZoom?: number) => void;
  /** Pointer handlers for the background (drag-to-pan, two-finger pinch-to-zoom). */
  backgroundHandlers: {
    onPointerDownCapture: () => void;
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
    onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => void;
    onClickCapture: (e: React.MouseEvent<HTMLDivElement>) => void;
  };
};

/**
 * Shared pan/zoom view-state for a hand-drawn world canvas: drag-to-pan,
 * scroll-to-pan, trackpad pinch / ⌘-scroll to zoom, two-finger touch pinch to
 * zoom, and a fit-to-container reset. Extracted
 * verbatim from the agent capability canvas so the org-chart canvas reuses the
 * exact same interaction model. The component owns drag offsets / node state.
 */
export function usePanZoom(opts: {
  world: { w: number; h: number };
  zoomMin?: number;
  zoomMax?: number;
  fitMax?: number;
  fitPad?: number;
  /** The caller frames a selected region when false. */
  autoFit?: boolean;
  /** Screen space reserved for the fixed dock below the fitted content. */
  fitBottom?: number;
  /** Screen space reserved for a control that floats above the fitted content. */
  fitTop?: number;
}): PanZoomController {
  const ZOOM_MIN = opts.zoomMin ?? 0.25;
  const ZOOM_MAX = opts.zoomMax ?? 2.5;
  const FIT_MAX = opts.fitMax ?? 1.4;
  const PAD = opts.fitPad ?? 28;
  const BOTTOM = opts.fitBottom ?? 0;
  const TOP = opts.fitTop ?? 0;
  const { w: worldW, h: worldH } = opts.world;

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [view, setViewState] = React.useState<PanZoomView>({ x: 0, y: 0, k: 1 });
  const viewRef = React.useRef(view);
  // Two pointers can move before React paints. Each move must use the result
  // of the previous one, not the last rendered view.
  const setView = React.useCallback((next: PanZoomView) => {
    viewRef.current = next;
    setViewState(next);
  }, []);

  const fitZoom = React.useCallback(() => {
    const el = containerRef.current;
    if (!el) return null;
    return clamp(
      Math.min((el.clientWidth - PAD * 2) / worldW, (el.clientHeight - TOP - BOTTOM - PAD * 2) / worldH),
      ZOOM_MIN,
      FIT_MAX,
    );
  }, [PAD, TOP, BOTTOM, worldW, worldH, ZOOM_MIN, FIT_MAX]);

  const fitView = React.useCallback(() => {
    const el = containerRef.current;
    const k = fitZoom();
    if (!el || k === null) return;
    setView({
      k,
      x: (el.clientWidth - worldW * k) / 2,
      y: TOP + (el.clientHeight - TOP - BOTTOM - worldH * k) / 2,
    });
  }, [fitZoom, worldW, worldH, TOP, BOTTOM, setView]);

  const focusRect = React.useCallback(
    (rect: { x: number; y: number; w: number; h: number }, maxZoom: number = FIT_MAX) => {
      const el = containerRef.current;
      if (!el || rect.w <= 0 || rect.h <= 0) return;
      const k = clamp(
        Math.min((el.clientWidth - PAD * 2) / rect.w, (el.clientHeight - TOP - BOTTOM - PAD * 2) / rect.h),
        ZOOM_MIN,
        Math.min(maxZoom, ZOOM_MAX),
      );
      setView({
        k,
        x: el.clientWidth / 2 - (rect.x + rect.w / 2) * k,
        y: TOP + (el.clientHeight - TOP - BOTTOM) / 2 - (rect.y + rect.h / 2) * k,
      });
    },
    [PAD, TOP, BOTTOM, ZOOM_MIN, ZOOM_MAX, FIT_MAX, setView],
  );

  React.useLayoutEffect(() => {
    if (opts.autoFit !== false) fitView();
  }, [fitView, opts.autoFit]);

  const zoomAt = React.useCallback(
    (px: number, py: number, nextK: number) => {
      const v = viewRef.current;
      const k = clamp(nextK, ZOOM_MIN, ZOOM_MAX);
      setView({ k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k });
    },
    [ZOOM_MIN, ZOOM_MAX, setView],
  );

  const zoomBy = React.useCallback(
    (factor: number) => {
      const el = containerRef.current;
      if (!el) return;
      zoomAt(el.clientWidth / 2, TOP + (el.clientHeight - TOP - BOTTOM) / 2, viewRef.current.k * factor);
    },
    [zoomAt, TOP, BOTTOM],
  );

  // Wheel must be a non-passive native listener to preventDefault inside the
  // surrounding ScrollArea: plain scroll pans, pinch / ⌘-scroll zooms.
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        zoomAt(e.clientX - rect.left, e.clientY - rect.top, v.k * Math.exp(-e.deltaY * 0.01));
      } else {
        setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, setView]);

  const panState = React.useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  // Touch pinch: the wheel path above only covers trackpads (browsers report a
  // trackpad pinch as ctrl+wheel); on a phone the two fingers arrive as two
  // touch pointers, tracked here by id. While two are down the gesture is a
  // pinch — the view scales about the fingers' midpoint and follows it — and
  // one-finger panning resumes from the remaining finger when one lifts.
  const touchPoints = React.useRef(new Map<number, { x: number; y: number }>());
  const suppressClick = React.useRef(false);
  const pinchState = React.useRef<{ dist: number; mx: number; my: number } | null>(null);
  const pinchGeometry = React.useCallback((el: HTMLElement) => {
    const [a, b] = [...touchPoints.current.values()];
    if (!a || !b) return null;
    const rect = el.getBoundingClientRect();
    return {
      dist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      mx: (a.x + b.x) / 2 - rect.left,
      my: (a.y + b.y) / 2 - rect.top,
    };
  }, []);
  const endPointer = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    touchPoints.current.delete(e.pointerId);
    pinchState.current = pinchGeometry(e.currentTarget);
    const [remaining] = touchPoints.current.values();
    const v = viewRef.current;
    panState.current = remaining && !pinchState.current
      ? { px: remaining.x, py: remaining.y, x: v.x, y: v.y }
      : null;
  }, [pinchGeometry]);
  const backgroundHandlers = React.useMemo(
    () => ({
      onPointerDownCapture: () => {
        // A fresh press, including a dock control that stops bubbling, must
        // work immediately after a pan or pinch.
        if (touchPoints.current.size === 0) suppressClick.current = false;
      },
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        if (e.pointerType === "touch") {
          addTouchPoint(touchPoints.current, e);
          // Drops any finger whose pointerup we missed, so a press that only
          // looked like a second finger stays an ordinary tap or pan.
          if (touchPoints.current.size >= 2) captureTouchPoints(e.currentTarget, touchPoints.current);
          if (touchPoints.current.size >= 2) {
            suppressClick.current = true;
            pinchState.current = pinchGeometry(e.currentTarget);
            panState.current = null;
            return;
          }
          suppressClick.current = false;
          // Don't capture an ordinary tap away from the card's button. Capture
          // only after movement commits this gesture to panning.
        } else {
          suppressClick.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        const v = viewRef.current;
        panState.current = { px: e.clientX, py: e.clientY, x: v.x, y: v.y };
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === "touch" && touchPoints.current.has(e.pointerId)) {
          touchPoints.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const prev = pinchState.current;
          if (prev) {
            const next = pinchGeometry(e.currentTarget);
            if (!next) return;
            // One update that both scales about the previous midpoint and
            // carries the view along with the midpoint's travel.
            const v = viewRef.current;
            const k = clamp(v.k * (next.dist / prev.dist), ZOOM_MIN, ZOOM_MAX);
            setView({
              k,
              x: next.mx - ((prev.mx - v.x) / v.k) * k,
              y: next.my - ((prev.my - v.y) / v.k) * k,
            });
            pinchState.current = next;
            return;
          }
        }
        const p = panState.current;
        if (!p) return;
        if (e.pointerType === "touch") {
          if (!suppressClick.current && Math.hypot(e.clientX - p.px, e.clientY - p.py) <= DRAG_SLOP_PX) return;
          suppressClick.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        // A missed pointer-up (re-render/navigation) must not leave us panning on
        // hover: if no button is held, the gesture is over.
        if (e.buttons === 0) {
          panState.current = null;
          return;
        }
        setView({ ...viewRef.current, x: p.x + (e.clientX - p.px), y: p.y + (e.clientY - p.py) });
      },
      onPointerUp: endPointer,
      onPointerCancel: endPointer,
      onClickCapture: (e: React.MouseEvent<HTMLDivElement>) => {
        // Keep keyboard activation (detail=0) and ordinary taps intact.
        if (suppressClick.current && e.detail !== 0) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    }),
    [pinchGeometry, endPointer, ZOOM_MIN, ZOOM_MAX, setView],
  );

  return { view, viewRef, containerRef, zoomBy, fitView, fitZoom, focusRect, backgroundHandlers };
}

/** Desktop zoom controls; phones use pinch-to-zoom and keep only Fit view. */
export function PanZoomControls({
  view,
  zoomBy,
  fitView,
  className,
  onPercentDoubleClick,
}: {
  view: PanZoomView;
  zoomBy: (factor: number) => void;
  fitView: () => void;
  className?: string;
  /** Hidden easter-egg: double-click the percentage readout (e.g. open the office). */
  onPercentDoubleClick?: () => void;
}) {
  const t = useT();
  return (
    <div
      className={cn(
        className ??
          "absolute right-3 top-3 flex items-center gap-1 rounded-lg border bg-card/90 p-1 shadow-sm backdrop-blur",
        "max-md:border-0 max-md:p-0",
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 max-md:hidden"
        aria-label={t("Zoom out")}
        title={t("Zoom out")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => zoomBy(1 / 1.2)}
      >
        <Minus className="size-3.5" />
      </Button>
      <span
        className="w-10 select-none text-center font-mono text-[11px] tabular-nums text-muted-foreground max-md:hidden"
        onDoubleClick={onPercentDoubleClick}
      >
        {Math.round(view.k * 100)}%
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 max-md:hidden"
        aria-label={t("Zoom in")}
        title={t("Zoom in")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => zoomBy(1.2)}
      >
        <Plus className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 max-md:size-12 max-md:rounded-lg max-md:border"
        aria-label={t("Fit view")}
        title={t("Fit view")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={fitView}
      >
        <Maximize className="size-3.5" />
      </Button>
    </div>
  );
}
