"use client";

import * as React from "react";

import { useIsDarkTheme } from "@/hooks/use-dark-theme";
import {
  SANDBOXED_HTML_HEIGHT_MESSAGE,
  SANDBOXED_HTML_NAV_MESSAGE,
  SANDBOXED_HTML_NAV_TARGET_MAX,
  composeSandboxedHtmlDoc,
} from "@/lib/html-sandbox";
import { cn } from "@/lib/utils";

/** Floor for the auto-sized frame, so a doc that reports 0 isn't invisible. */
const FRAME_MIN_PX = 120;
/** Default ceiling for a card-sized surface; content past it scrolls inside. */
export const SANDBOXED_HTML_FRAME_MAX_PX = 900;
/**
 * Ceiling for surfaces that want the document at its NATURAL height (a
 * dedicated view, where the page is the only scroller — an inner scrollbar
 * there is a double-scroll annoyance). Generous enough for any real document;
 * still a hard cap on a lying one.
 */
export const SANDBOXED_HTML_FRAME_NATURAL_MAX_PX = 20_000;

/**
 * Agent-authored HTML in a sandboxed iframe (see `src/lib/html-sandbox.ts`):
 * opaque origin, scripts allowed but no app session/cookies/parent DOM, and a
 * no-network CSP. Auto-sized to its content — the composed doc posts
 * `SANDBOXED_HTML_HEIGHT_MESSAGE` on load and on every content resize; we
 * accept it only from THIS frame's contentWindow and clamp the value.
 *
 * The single renderer for every agent-authored-HTML surface: the agent profile
 * card (`AgentProfileFrame`), the chat visual (`present_visual`) and the
 * `show_html` chat block.
 */
export function SandboxedHtmlFrame({
  html,
  title,
  fit = "clamped",
  maxPx,
  headCss,
  followAppScheme = false,
  onContentHeight,
  onNavigate,
  className,
}: {
  html: string;
  title: string;
  /** "clamped" (default) caps at `maxPx` and scrolls internally — for
   * embedding among other cards. "natural" follows the content height so the
   * page stays the only scroller — for dedicated surfaces. */
  fit?: "clamped" | "natural";
  /** Override the ceiling for this surface (defaults per `fit`). */
  maxPx?: number;
  /**
   * Host CSS injected into the composed document's HEAD — today the agent's
   * accent tokens (`profileAccentCss`). Offered to the document, not imposed:
   * its own styles override at equal specificity.
   */
  headCss?: string | null;
  /**
   * Make the document see the app's light/dark scheme wherever it asks — its
   * `html.light`/`html.dark` hooks, `prefers-color-scheme` rules and
   * `matchMedia` — instead of the reader's system theme. For saved files that
   * also style themselves for standalone viewing (the chat visual). The frame
   * takes the same `color-scheme`, so a transparent document stays see-through
   * (browsers paint an opaque backdrop when the two differ).
   */
  followAppScheme?: boolean;
  /** The raw (unclamped) height the document reported — lets a caller offer an
   * "expand" affordance only when the content is actually taller than the cap. */
  onContentHeight?: (height: number) => void;
  /**
   * Handle a navigation request from the document (`SANDBOXED_HTML_NAV_MESSAGE`).
   * The document can only name a destination — this callback decides what that
   * means, and surfaces that pass nothing ignore the request entirely. Never
   * treat `target` as a URL.
   */
  onNavigate?: (target: string) => void;
  className?: string;
}) {
  const dark = useIsDarkTheme();
  const frameRef = React.useRef<HTMLIFrameElement | null>(null);
  // The document's last reported height; the frame's is derived from it, so a
  // ceiling that changes (a caller sizing `maxPx` to the window) applies at
  // once instead of on the document's next report.
  const [reported, setReported] = React.useState<number | null>(null);
  const ceiling =
    maxPx ??
    (fit === "natural" ? SANDBOXED_HTML_FRAME_NATURAL_MAX_PX : SANDBOXED_HTML_FRAME_MAX_PX);
  // Round up fractional layout without adding spare height: documents using
  // viewport-relative sizes would grow again with every report.
  const height = reported === null ? 320 : Math.ceil(Math.min(ceiling, Math.max(FRAME_MIN_PX, reported)));
  // Kept in a ref so a caller passing an inline arrow doesn't re-subscribe the
  // listener on every render.
  const onContentHeightRef = React.useRef(onContentHeight);
  React.useEffect(() => {
    onContentHeightRef.current = onContentHeight;
  }, [onContentHeight]);
  const onNavigateRef = React.useRef(onNavigate);
  React.useEffect(() => {
    onNavigateRef.current = onNavigate;
  }, [onNavigate]);

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const data = event.data as { type?: unknown; height?: unknown; target?: unknown } | null;
      if (!data) return;
      if (data.type === SANDBOXED_HTML_NAV_MESSAGE) {
        // A destination name, never a URL — and only forwarded when this
        // surface opted in by passing a handler. Bounded so a hostile document
        // cannot push an unbounded string into the host.
        if (typeof data.target !== "string" || data.target.length === 0) return;
        if (data.target.length > SANDBOXED_HTML_NAV_TARGET_MAX) return;
        onNavigateRef.current?.(data.target);
        return;
      }
      if (data.type !== SANDBOXED_HTML_HEIGHT_MESSAGE) return;
      if (typeof data.height !== "number" || !Number.isFinite(data.height)) return;
      onContentHeightRef.current?.(data.height);
      setReported(data.height);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const scheme = followAppScheme ? (dark ? "dark" : "light") : undefined;
  const overflow = fit === "natural" ? "hidden" : "auto";
  const doc = React.useMemo(
    () => composeSandboxedHtmlDoc(html, { dark, overflow, headCss, scheme }),
    [html, dark, overflow, headCss, scheme],
  );

  return (
    <iframe
      // One document per frame: a changed document (another theme, new HTML)
      // gets a new frame. Chrome leaves a sandboxed frame blank, reporting a
      // height of 0, when its document is replaced right after the frame is
      // inserted, so never load a second one into a frame that exists.
      key={doc}
      ref={frameRef}
      sandbox="allow-scripts"
      srcDoc={doc}
      title={title}
      style={{ height: `${height}px`, colorScheme: scheme }}
      className={cn("w-full rounded-md border-0", className)}
    />
  );
}
