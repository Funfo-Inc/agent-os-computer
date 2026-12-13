"use client";

import * as React from "react";
import { isPersistedMessage } from "@/lib/feed/conversation-state";

/** A message is read after its bottom is visible in the focused conversation. */
export function useVisibleMessages(
  ref: React.RefObject<HTMLDivElement | null>,
  ids: string[],
  onRead?: (id: string) => Promise<unknown>,
  enabled = true,
) {
  const key = ids.join(",");
  React.useEffect(() => {
    const element = ref.current;
    if (!element || !onRead || !enabled) return;
    const allowed = new Set(key.split(","));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const inspect = () => {
      if (
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        element.clientHeight === 0
      )
        return;
      const viewport = element.getBoundingClientRect();
      if (viewport.bottom <= 0 || viewport.top >= window.innerHeight) return;
      let visible: string | null = null;
      for (const node of element.querySelectorAll<HTMLElement>(
        "[data-message-id]",
      )) {
        const id = node.dataset.messageId ?? "";
        const rect = node.getBoundingClientRect();
        if (
          allowed.has(id) &&
          isPersistedMessage(id) &&
          rect.bottom > viewport.top &&
          rect.bottom <= Math.min(viewport.bottom, window.innerHeight) + 1
        )
          visible = id;
      }
      if (visible) void onRead(visible).catch(() => undefined);
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(inspect, 600);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    element.addEventListener("scroll", schedule, { passive: true });
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("focus", schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      element.removeEventListener("scroll", schedule);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("focus", schedule);
    };
  }, [ref, key, onRead, enabled]);
}
