"use client";

import * as React from "react";

const LONG_PRESS_MS = 400;
const MOVE_TOLERANCE_PX = 10;

type Press = { pointerId: number; x: number; y: number; timer: number };

/**
 * Reveal-on-long-press for touch screens, which have no hover: a touch (or
 * pen) held still on the element for LONG_PRESS_MS sets `revealed`, and a
 * press anywhere outside the element clears it. Mouse input is ignored, since
 * hover covers it. A drag past MOVE_TOLERANCE_PX, or the browser taking the
 * gesture over for scrolling (pointercancel), abandons the press. Nothing
 * calls preventDefault, so the phone's own long-press text selection still
 * works for copying.
 */
export function useLongPressReveal<T extends HTMLElement>() {
  const ref = React.useRef<T | null>(null);
  const press = React.useRef<Press | null>(null);
  const [revealed, setRevealed] = React.useState(false);

  const cancel = React.useCallback(() => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }, []);

  React.useEffect(() => cancel, [cancel]);

  React.useEffect(() => {
    if (!revealed) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (ref.current && target instanceof Node && ref.current.contains(target)) return;
      setRevealed(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [revealed]);

  const handlers = React.useMemo(
    () => ({
      onPointerDown: (event: React.PointerEvent<T>) => {
        if (event.pointerType === "mouse" || !event.isPrimary) return;
        cancel();
        press.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          timer: window.setTimeout(() => {
            press.current = null;
            setRevealed(true);
          }, LONG_PRESS_MS),
        };
      },
      onPointerMove: (event: React.PointerEvent<T>) => {
        const current = press.current;
        if (!current || event.pointerId !== current.pointerId) return;
        const moved = Math.hypot(event.clientX - current.x, event.clientY - current.y);
        if (moved > MOVE_TOLERANCE_PX) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
    }),
    [cancel],
  );

  const hide = React.useCallback(() => setRevealed(false), []);

  return { ref, revealed, hide, handlers };
}
