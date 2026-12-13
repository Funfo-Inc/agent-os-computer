"use client";

import { GripVertical } from "lucide-react";
import * as React from "react";
import { createPortal } from "react-dom";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import {
  DISCUSSION_DOCK_MIN_WIDTH,
  discussionDockMaxWidth,
  discussionDockWidth,
  parseDiscussionPanelPreference,
  type DiscussionPanelPreference,
} from "./discussion-panel-geometry";
import { useDiscussionPanelHost } from "./discussion-panel-layout";

const MIN_WIDTH = 300;
const MIN_HEIGHT = 260;
const DEFAULT_WIDTH = 380;
const DEFAULT_HEIGHT = 560;
const MARGIN = 16;

type Box = { x: number; y: number; width: number; height: number };
type GestureMode = "move" | "resize" | "dock-resize";

function storageKey(storageId: string): string {
  return `agent-os:discussion-window:${storageId}`;
}

function clampBox(box: Box): Box {
  if (typeof window === "undefined") return box;
  const width = Math.min(Math.max(box.width, MIN_WIDTH), Math.max(MIN_WIDTH, window.innerWidth - MARGIN * 2));
  const height = Math.min(Math.max(box.height, MIN_HEIGHT), Math.max(MIN_HEIGHT, window.innerHeight - MARGIN * 2));
  return {
    width,
    height,
    x: Math.min(Math.max(box.x, MARGIN), Math.max(MARGIN, window.innerWidth - width - MARGIN)),
    y: Math.min(Math.max(box.y, MARGIN), Math.max(MARGIN, window.innerHeight - height - MARGIN)),
  };
}

function readStoredBox(storageId: string): Box | null {
  try {
    const raw = window.localStorage.getItem(storageKey(storageId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Box> | null;
    if (
      typeof parsed?.x !== "number" || typeof parsed?.y !== "number" ||
      typeof parsed?.width !== "number" || typeof parsed?.height !== "number" ||
      ![parsed.x, parsed.y, parsed.width, parsed.height].every(Number.isFinite)
    ) return null;
    return clampBox(parsed as Box);
  } catch {
    return null;
  }
}

function defaultBox(): Box {
  const height = Math.min(DEFAULT_HEIGHT, window.innerHeight - MARGIN * 2);
  const width = Math.min(DEFAULT_WIDTH, window.innerWidth - MARGIN * 2);
  return clampBox({ width, height, x: window.innerWidth - width - MARGIN * 1.5, y: window.innerHeight - height - MARGIN * 1.5 });
}

/** Dock beside the artifact by default. The shell's stable portal target is
 * outside the page scroller; detaching changes only geometry, preserving the
 * composer and open message thread. Narrow panes use a floating window/sheet. */
export type DiscussionWindowBodyProps = {
  docked: boolean;
  onToggleDock?: () => void;
  className?: string;
  handleProps?: React.HTMLAttributes<HTMLElement>;
};

/** Pass event handlers across a component boundary so the render prop is
 * not mistaken for invoking the gesture's ref-reading handlers in render. */
function DiscussionWindowContent({ render, ...props }: DiscussionWindowBodyProps & {
  render: (props: DiscussionWindowBodyProps) => React.ReactNode;
}) {
  return <>{render(props)}</>;
}

export function DiscussionWindow({ open, storageId, title, children, inlineHost }: {
  open: boolean;
  storageId: string;
  title?: string | null;
  children: (props: DiscussionWindowBodyProps) => React.ReactNode;
  /** Keep the same conversation mounted at this entry point while closed. */
  inlineHost?: HTMLElement | null;
}): React.ReactElement | null {
  const t = useT();
  const host = useDiscussionPanelHost();
  const reserveWidth = host?.reserveWidth;
  const [preference, setPreference] = React.useState<{
    kind: string;
    value: DiscussionPanelPreference;
  } | null>(null);
  const panelPreference = preference?.kind === storageId
    ? preference.value : parseDiscussionPanelPreference(null);
  const dockWidth = discussionDockWidth(host?.availableWidth ?? 0, panelPreference.width);
  const docked = dockWidth > 0 && !panelPreference.floating;

  React.useEffect(() => {
    let saved: string | null = null;
    try { saved = window.localStorage.getItem(`agent-os:discussion-panel:${storageId}`); }
    catch { /* Storage is optional. */ }
    setPreference({ kind: storageId, value: parseDiscussionPanelPreference(saved) });
  }, [storageId]);

  const updatePreference = (next: Partial<DiscussionPanelPreference>) => {
    const value = { ...panelPreference, ...next };
    setPreference({ kind: storageId, value });
    try { window.localStorage.setItem(`agent-os:discussion-panel:${storageId}`, JSON.stringify(value)); }
    catch { /* Storage is optional. */ }
  };

  React.useLayoutEffect(() => {
    if (!reserveWidth) return;
    reserveWidth(open && docked ? dockWidth : 0);
    return () => reserveWidth(0);
  }, [reserveWidth, open, docked, dockWidth]);

  // Floating geometry stays separate from the new layout preference: an old
  // saved position must not opt an existing user out of the new dock default.
  const [placed, setPlaced] = React.useState<{ kind: string; box: Box } | null>(null);
  const box = placed?.kind === storageId ? placed.box : null;
  const place = (next: Box) => setPlaced({ kind: storageId, box: next });
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const inlineEnabled = inlineHost !== undefined;
  const [movableHost, setMovableHost] = React.useState<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    if (!inlineEnabled) return;
    const element = document.createElement("div");
    element.className = "flex min-h-0 min-w-0 flex-1 flex-col";
    setMovableHost(element);
    return () => element.remove();
  }, [inlineEnabled]);
  const dockTarget = host ? host.portalHost : mounted ? document.body : null;
  const previousOpen = React.useRef(open);
  React.useLayoutEffect(() => {
    const destination = open ? dockTarget : inlineHost;
    if (!movableHost || !destination) return;
    // Reparent a stable portal, preserving the editor, uploads and drafts.
    const focused = document.activeElement instanceof HTMLElement && movableHost.contains(document.activeElement)
      ? document.activeElement : null;
    destination.appendChild(movableHost);
    movableHost.classList.toggle("h-full", open && docked);
    const changed = previousOpen.current !== open;
    previousOpen.current = open;
    const editor = changed ? Array.from(movableHost.querySelectorAll<HTMLElement>('[contenteditable="true"]'))
      .find((element) => element.getClientRects().length > 0) : null;
    (focused ?? editor)?.focus({ preventScroll: true });
  }, [movableHost, inlineHost, dockTarget, open, docked]);
  React.useEffect(() => {
    if ((open || inlineEnabled) && !box) setPlaced({ kind: storageId, box: readStoredBox(storageId) ?? defaultBox() });
  }, [open, inlineEnabled, box, storageId]);
  React.useEffect(() => {
    if (!placed) return;
    try { window.localStorage.setItem(storageKey(placed.kind), JSON.stringify(placed.box)); }
    catch { /* Storage is optional. */ }
  }, [placed]);
  React.useEffect(() => {
    if (!open) return;
    const onResize = () => setPlaced((current) => current ? { ...current, box: clampBox(current.box) } : current);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  const gesture = React.useRef<{
    pointerId: number; startX: number; startY: number; box: Box; dockWidth: number;
  } | null>(null);
  const [mode, setMode] = React.useState<GestureMode | null>(null);
  const startGesture = (next: GestureMode, event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !box) return;
    event.preventDefault();
    event.stopPropagation();
    if (next === "dock-resize") event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, box, dockWidth };
    setMode(next);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId || !mode) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    if (mode === "dock-resize") {
      updatePreference({ width: discussionDockWidth(host?.availableWidth ?? 0, active.dockWidth - dx) });
    } else if (mode === "move") {
      place(clampBox({ ...active.box, x: active.box.x + dx, y: active.box.y + dy }));
    } else {
      const width = Math.max(MIN_WIDTH, active.box.width - dx);
      const height = Math.max(MIN_HEIGHT, active.box.height - dy);
      place(clampBox({ width, height, x: active.box.x + active.box.width - width, y: active.box.y + active.box.height - height }));
    }
  };
  const endGesture = (event: React.PointerEvent<HTMLElement>) => {
    if (gesture.current?.pointerId !== event.pointerId) return;
    gesture.current = null;
    setMode(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const gestureHandlers = {
    onPointerMove, onPointerUp: endGesture, onPointerCancel: endGesture, onLostPointerCapture: endGesture,
  };

  const target = inlineEnabled ? movableHost : dockTarget;
  if (!mounted || (!open && !inlineEnabled) || !box || !target) return null;

  return createPortal(
    <>
      {/* Cover embedded app frames during pointer capture so an iframe cannot
          swallow the end of a drag. Removed immediately on release/cancel. */}
      {mode && <div aria-hidden className="fixed inset-0 z-40 cursor-col-resize" />}
      <div
        role={!open ? undefined : docked ? "complementary" : "dialog"}
        data-discussion-placement={!open ? "inline" : docked ? "docked" : "floating"}
        aria-label={title?.trim() || t("Discussion")}
        style={!open || docked ? undefined : { left: box.x, top: box.y, width: box.width, height: box.height }}
        className={cn(
          "flex min-h-0 min-w-0 flex-col bg-background text-left text-sm text-foreground",
          !open ? "w-full" : docked ? "relative h-full w-full border-l" : "fixed z-50 overflow-hidden rounded-xl border shadow-2xl",
          open && !docked && "max-md:inset-x-0! max-md:top-auto! max-md:bottom-0! max-md:h-[85svh]! max-md:w-auto! max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[env(safe-area-inset-bottom)]",
          mode && "z-50 select-none",
        )}
      >
        <DiscussionWindowContent
          render={children}
          docked={docked}
          onToggleDock={dockWidth > 0 ? () => updatePreference({ floating: docked }) : undefined}
          className={cn(!docked && "touch-none", !docked && (mode === "move" ? "cursor-grabbing" : "cursor-grab"))}
          handleProps={docked ? undefined : { onPointerDown: (event) => startGesture("move", event), ...gestureHandlers }}
        />
        {open && (docked ? (
          <div
            role="separator"
            tabIndex={0}
            aria-label={t("Resize discussion panel")}
            aria-orientation="vertical"
            aria-valuemin={DISCUSSION_DOCK_MIN_WIDTH}
            aria-valuemax={discussionDockMaxWidth(host?.availableWidth ?? 0)}
            aria-valuenow={dockWidth}
            onPointerDown={(event) => startGesture("dock-resize", event)}
            {...gestureHandlers}
            onKeyDown={(event) => {
              const width = event.key === "ArrowLeft" ? dockWidth + 20
                : event.key === "ArrowRight" ? dockWidth - 20
                : event.key === "Home" ? DISCUSSION_DOCK_MIN_WIDTH
                : event.key === "End" ? discussionDockMaxWidth(host?.availableWidth ?? 0) : null;
              if (width === null) return;
              event.preventDefault();
              updatePreference({ width: discussionDockWidth(host?.availableWidth ?? 0, width) });
            }}
            className="absolute -left-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/10 focus-visible:bg-primary/10 focus-visible:outline focus-visible:outline-ring"
          />
        ) : (
          <span
            role="separator"
            aria-label={t("Resize discussion window")}
            onPointerDown={(event) => startGesture("resize", event)}
            {...gestureHandlers}
            className="absolute left-0 top-0 flex size-5 cursor-nwse-resize touch-none items-center justify-center text-muted-foreground/40 hover:text-muted-foreground max-md:hidden"
          >
            <GripVertical className="size-3 -rotate-45" />
          </span>
        ))}
      </div>
    </>,
    target,
  );
}
