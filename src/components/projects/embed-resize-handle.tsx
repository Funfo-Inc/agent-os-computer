"use client";

import * as React from "react";
import { GripHorizontal } from "lucide-react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import {
  EMBED_HEIGHT_DEFAULT,
  EMBED_HEIGHT_MAX,
  EMBED_HEIGHT_MIN,
  clampEmbedHeight,
  embedHeightAfterKey,
} from "./embed-height";
import "./embed-resize-handle.css";

/**
 * The height of one embedded document (see embed-height.ts).
 *
 * `stored` is what the page's embed line says (null = the default); it wins
 * whenever it changes — our own save coming back, or an agent rewriting the
 * line — except in the middle of a drag. `onChange`, when given, is how a
 * writer's settled height reaches the page; without it (a reader, the public
 * copy) the drag is this view's alone and a reload returns to the page's.
 */
export function useEmbedHeight(stored: number | null, onChange?: (height: number | null) => void, maxHeight = EMBED_HEIGHT_MAX) {
  const [height, setHeight] = React.useState(() => clampEmbedHeight(stored ?? EMBED_HEIGHT_DEFAULT, maxHeight));
  const [resizing, setResizingState] = React.useState(false);
  const resizingRef = React.useRef(false);
  const lastStored = React.useRef(stored);
  const lastMaxHeight = React.useRef(maxHeight);

  React.useEffect(() => {
    if (lastStored.current === stored && lastMaxHeight.current === maxHeight) return;
    lastStored.current = stored;
    lastMaxHeight.current = maxHeight;
    if (!resizingRef.current) setHeight(clampEmbedHeight(stored ?? EMBED_HEIGHT_DEFAULT, maxHeight));
  }, [stored, maxHeight]);

  const setResizing = React.useCallback((value: boolean) => {
    resizingRef.current = value;
    setResizingState(value);
  }, []);
  /** Mid-gesture: follow the pointer, tell nobody yet. */
  const preview = React.useCallback((next: number) => setHeight(clampEmbedHeight(next, maxHeight)), [maxHeight]);
  /** The gesture (or a key press) settled. */
  const commit = React.useCallback(
    (next: number) => {
      const clamped = clampEmbedHeight(next, maxHeight);
      setHeight(clamped);
      onChange?.(clamped);
    },
    [onChange, maxHeight],
  );
  const reset = React.useCallback(() => {
    setHeight(clampEmbedHeight(EMBED_HEIGHT_DEFAULT, maxHeight));
    onChange?.(null);
  }, [onChange, maxHeight]);

  return { height, maxHeight, resizing, setResizing, preview, commit, reset, shared: Boolean(onChange) };
}

export type EmbedHeightControl = ReturnType<typeof useEmbedHeight>;

/**
 * The card's bottom edge as a drag handle: pointer-captured so the gesture
 * survives crossing the iframe (whose own document would otherwise swallow
 * the pointer), arrow keys for the keyboard, double-click back to the default.
 * The host also lifts pointer events off the frame while `resizing`, belt and
 * braces against the iframe stealing a fast drag.
 */
export function EmbedResizeHandle({
  control,
  className,
  disabled = false,
}: {
  control: EmbedHeightControl;
  className?: string;
  disabled?: boolean;
}): React.ReactElement {
  const t = useT();
  const { height, setResizing, preview, commit, reset, shared } = control;
  const gesture = React.useRef<{ pointerId: number; startY: number; startHeight: number; scale: number } | null>(null);

  const heightAt = (event: React.PointerEvent<HTMLElement>, active: { startY: number; startHeight: number; scale: number }) =>
    active.startHeight + (event.clientY - active.startY) / active.scale;

  const end = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    gesture.current = null;
    setResizing(false);
    commit(heightAt(event, active));
  };

  return (
    <div
      data-resizing={control.resizing || undefined}
      role="separator"
      aria-orientation="horizontal"
      aria-label={t("Resize the dashboard")}
      aria-valuenow={height}
      aria-valuemin={EMBED_HEIGHT_MIN}
      aria-valuemax={control.maxHeight}
      aria-disabled={disabled || undefined}
      tabIndex={0}
      title={
        shared
          ? t("Drag to resize; double-click to reset. Saved to the page for everyone.")
          : t("Drag to resize; double-click to reset. Only for this view.")
      }
      onPointerDown={(event) => {
        if (event.button !== 0 || disabled) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        // Paper previews are scaled to fit the pane. Convert screen movement
        // back to document pixels so the edge follows the pointer at any zoom.
        const scale = event.currentTarget.getBoundingClientRect().width / event.currentTarget.offsetWidth || 1;
        gesture.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: height, scale };
        setResizing(true);
      }}
      onPointerMove={(event) => {
        const active = gesture.current;
        if (!active || active.pointerId !== event.pointerId) return;
        preview(heightAt(event, active));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => { if (!disabled) reset(); }}
      onKeyDown={(event) => {
        if (disabled) return;
        const next = embedHeightAfterKey(event.key, height);
        if (next === null) return;
        event.preventDefault();
        commit(next);
      }}
      className={cn(
        "embed-resize-handle flex h-3 w-full cursor-row-resize touch-none select-none items-center justify-center border-t border-border/60 bg-muted/40 text-muted-foreground/50 transition-colors hover:bg-muted hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 print:hidden",
        disabled && "cursor-wait opacity-50",
        className,
      )}
    >
      <GripHorizontal className="size-3" />
    </div>
  );
}
