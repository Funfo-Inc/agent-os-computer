"use client";

import * as React from "react";

import type { BrowserTakeoverClient } from "@/lib/browser/takeover-client";
import { toPage } from "@/lib/browser/takeover-geometry";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Pointer moves are plentiful; the remote only needs enough to hover. */
const MOVE_THROTTLE_MS = 40;
/** A panel being dragged changes size many times a second; say the size once it rests. */
const SIZE_REST_MS = 150;

/** Keys forwarded by NAME; everything printable goes through the textarea as text. */
const NAMED_KEYS = new Set([
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);
/** Chords forwarded with Ctrl/Cmd (select-all, undo, redo). Paste is NOT here on purpose: it arrives as text. */
const CHORD_KEYS = new Set(["a", "z", "y"]);

export type LiveBrowserSurfaceHandle = {
  /** Send the keys to the page again (a toolbar button just took the focus). */
  focus(): void;
  /** Paint a frame. */
  paint(url: string): void;
};

/**
 * The picture of an agent's browser, and the person's hands on it: the frames
 * the agent computer streams, painted into an <img>, with every click, wheel
 * and keystroke on it sent back to the agent's real page. Shared by the
 * "Take control" dialog and the Mac app's Browser tab.
 *
 * Keyboard input goes through a hidden textarea rather than raw keydown
 * events: that is what makes IME composition (Japanese input) and paste work.
 * Composed text arrives as one `text` message, while named keys (Enter, Tab,
 * Backspace, arrows) and a few chords are forwarded by name.
 *
 * It also tells the agent computer how large the picture is drawn, in device
 * pixels, so the frames are that large and no larger: sharp on a Retina
 * screen where the agent's browser has the pixels, and never four times what
 * a narrow panel can show.
 *
 * With `interactive` off it only shows: nothing done here is sent. (The agent
 * computer drops a watcher's input too; this just keeps the cursor honest.)
 */
export const LiveBrowserSurface = React.forwardRef<
  LiveBrowserSurfaceHandle,
  {
    /** The open session, or null. Read at each event, so it may change freely. */
    client: () => BrowserTakeoverClient | null;
    /** The stream is up: the size can be said. */
    live: boolean;
    /** Clicks and keys go to the page. */
    interactive: boolean;
    /** Whether a frame has been painted since the stream (re)started. */
    hasFrame: boolean;
    /**
     * This place can be any shape, and the page should take it: where the
     * agent computer allows, the agent's page becomes as tall as the place.
     * Off, the picture is fitted inside the place with the page's own shape.
     */
    fill?: boolean;
    className?: string;
    style?: React.CSSProperties;
    /** Drawn over the picture: what to show while there is none, or a notice. */
    children?: React.ReactNode;
  }
>(function LiveBrowserSurface({ client, live, interactive, hasFrame, fill = false, className, style, children }, ref) {
  const t = useT();
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  const surfaceRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
  const lastMoveRef = React.useRef(0);
  const clientRef = React.useRef(client);
  const interactiveRef = React.useRef(interactive);
  React.useEffect(() => {
    clientRef.current = client;
    interactiveRef.current = interactive;
  }, [client, interactive]);

  React.useImperativeHandle(
    ref,
    () => ({
      focus: () => inputRef.current?.focus({ preventScroll: true }),
      paint: (url) => {
        const img = imgRef.current;
        if (img) img.src = url;
      },
    }),
    [],
  );

  // Where the picture is drawn, in device pixels: said when the stream comes
  // up, when the place changes size, and when the window moves to a screen
  // with another pixel density.
  React.useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !live) return;
    let timer: number | undefined;
    const say = () => {
      const box = surface.getBoundingClientRect();
      const density = window.devicePixelRatio || 1;
      clientRef.current()?.size(box.width * density, box.height * density, fill);
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(say, SIZE_REST_MS);
    };
    say();
    const sizes = new ResizeObserver(soon);
    sizes.observe(surface);
    window.addEventListener("resize", soon);
    return () => {
      window.clearTimeout(timer);
      sizes.disconnect();
      window.removeEventListener("resize", soon);
    };
  }, [live, fill]);

  // React registers `wheel` as passive, so preventDefault (which is what keeps
  // the dialog or the panel itself from scrolling) needs a native listener.
  React.useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onWheel = (event: WheelEvent) => {
      if (!interactiveRef.current) return;
      event.preventDefault();
      const c = clientRef.current();
      if (!c) return;
      const at = toPage(imgRef.current, event.clientX, event.clientY, c.viewport);
      if (!at) return;
      c.mouse("wheel", at.x, at.y, { deltaX: event.deltaX, deltaY: event.deltaY });
    };
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, []);

  const at = (event: React.PointerEvent<HTMLDivElement>) => {
    const c = interactive ? client() : null;
    if (!c) return null;
    const point = toPage(imgRef.current, event.clientX, event.clientY, c.viewport);
    return point ? { c, point } : null;
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const now = performance.now();
    if (now - lastMoveRef.current < MOVE_THROTTLE_MS) return;
    lastMoveRef.current = now;
    const hit = at(event);
    if (hit) hit.c.mouse("move", hit.point.x, hit.point.y);
  };
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    event.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    const hit = at(event);
    if (hit) hit.c.mouse("down", hit.point.x, hit.point.y, { button: buttonName(event.button), clickCount: event.detail || 1 });
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    event.preventDefault();
    const hit = at(event);
    if (hit) hit.c.mouse("up", hit.point.x, hit.point.y, { button: buttonName(event.button), clickCount: event.detail || 1 });
  };

  const flushText = () => {
    const input = inputRef.current;
    if (!input) return;
    const text = input.value;
    input.value = "";
    if (text && interactive) client()?.text(text);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const c = interactive ? client() : null;
    if (!c) return;
    // Composition in progress: the IME owns the keys until compositionend.
    if (event.nativeEvent.isComposing) return;
    const chord = event.metaKey || event.ctrlKey;
    if (NAMED_KEYS.has(event.key) || (chord && CHORD_KEYS.has(event.key.toLowerCase()))) {
      // Anything typed before this key goes first, so "abc⏎" stays in order.
      flushText();
      event.preventDefault();
      // Escape is for the PAGE (dismiss its popup), not what this sits in.
      event.stopPropagation();
      c.key(event.key, {
        shift: event.shiftKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey,
      });
    }
    // Everything else falls through to the textarea and arrives as text.
  };

  return (
    <div
      ref={surfaceRef}
      className={cn("relative min-h-0 w-full flex-1 select-none overflow-hidden bg-black", className)}
      style={style}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onContextMenu={(event) => {
        if (interactive) event.preventDefault();
      }}
    >
      {/* `absolute inset-0`, not `size-full`: pinning to the surface's edges
          needs no percentage height to resolve, so the painted box is the
          surface's box whatever is around it, and the frame never sizes the
          surface back. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- frames are painted per message */}
      <img
        ref={imgRef}
        alt=""
        draggable={false}
        className={`absolute inset-0 size-full object-contain ${hasFrame ? "" : "invisible"}`}
      />
      {children}
      {/* Keyboard sink: every key you press lands in the remote page, and
          IME composition resolves here before it is sent as text. */}
      {interactive ? (
        <textarea
          ref={inputRef}
          aria-label={t("Keyboard input for the agent's browser")}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="absolute left-0 top-0 h-px w-px resize-none opacity-0"
          onKeyDown={onKeyDown}
          onInput={(event) => {
            if (!(event.nativeEvent as InputEvent).isComposing) flushText();
          }}
          onCompositionEnd={flushText}
        />
      ) : null}
    </div>
  );
});

function buttonName(button: number): "left" | "right" | "middle" {
  return button === 2 ? "right" : button === 1 ? "middle" : "left";
}
