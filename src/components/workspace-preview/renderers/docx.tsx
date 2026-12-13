"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";

/**
 * `docx-preview` renders OOXML to a wrapped HTML node imperatively. We
 * fetch the bytes from `inlineUrl` ourselves rather than passing the URL
 * to the library so we can show explicit loading/error states and avoid
 * the library doing its own fetch (which would race with our auth cookies
 * stripping out via `credentials: 'omit'`).
 *
 * `renderAsync` injects styles into the container, so we let it own the
 * inner div. The outer scrollable host stays under our control.
 */
export function DocxRenderer({ inlineUrl }: { inlineUrl: string }) {
  const t = useT();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = React.useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const node = containerRef.current;
    if (!node) return;
    setStatus("loading");
    setError(null);
    node.replaceChildren();

    (async () => {
      try {
        const res = await fetch(inlineUrl, { credentials: "same-origin" });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        const docxPreview = await import("docx-preview");
        if (cancelled) return;
        await docxPreview.renderAsync(buf, node, undefined, {
          className: "docx-preview-rendered",
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          experimental: true,
        });
        if (!cancelled) setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inlineUrl]);

  return (
    <div className="h-full min-h-0 w-full overflow-auto bg-muted/20">
      {status === "loading" ? (
        <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
          {t("Rendering document…")}
        </div>
      ) : null}
      {status === "error" ? (
        <div className="flex h-full items-center justify-center px-6 text-center text-xs text-destructive">
          {error ?? t("Failed to render document")}
        </div>
      ) : null}
      <div
        ref={containerRef}
        className="docx-preview-host mx-auto my-4 max-w-4xl bg-background p-4 shadow-sm"
        style={{ display: status === "ready" ? "block" : "none" }}
      />
    </div>
  );
}

export default DocxRenderer;
