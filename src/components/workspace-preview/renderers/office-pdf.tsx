"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";

import FallbackRenderer from "./fallback";
import PdfRenderer from "./pdf";

/**
 * Preview for office formats the browser can't draw — slide decks and the
 * legacy `.doc`/`.odt`/`.rtf` families. The runtime converts the file to PDF
 * with LibreOffice (`?mode=render-pdf`) and we hand the result to the native
 * PDF viewer, so there is no rendering library in the bundle.
 *
 * We fetch the bytes ourselves rather than pointing the `<iframe>` straight at
 * the endpoint, for two reasons:
 *   - Conversion takes a couple of seconds on a cold LibreOffice, and an
 *     iframe pointed at a slow URL shows a blank white pane with no way to say
 *     "working on it".
 *   - A failed conversion returns JSON with a 4xx. An iframe would render that
 *     JSON as text inside the preview; here we can catch it and fall back to
 *     the download panel, which is the honest answer.
 *
 * `renderPdfUrl` may already be a `blob:` URL (the embed pre-fetches bytes with
 * its bearer token, since an iframe can't carry an Authorization header). We
 * pass those straight through instead of re-fetching.
 */
export function OfficePdfRenderer({
  renderPdfUrl,
  name,
  size,
  contentType,
  downloadUrl,
}: {
  renderPdfUrl: string;
  name: string;
  size?: number;
  contentType?: string;
  downloadUrl: string;
}) {
  const t = useT();
  const preResolved = renderPdfUrl.startsWith("blob:");
  const [objectUrl, setObjectUrl] = React.useState<string | null>(
    preResolved ? renderPdfUrl : null,
  );
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (preResolved) {
      setObjectUrl(renderPdfUrl);
      setError(null);
      return;
    }
    let cancelled = false;
    let created: string | null = null;
    setObjectUrl(null);
    setError(null);

    void (async () => {
      try {
        const res = await fetch(renderPdfUrl, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        const blob = await res.blob();
        if (cancelled) return;
        created = URL.createObjectURL(blob);
        setObjectUrl(created);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [renderPdfUrl, preResolved]);

  if (error) {
    return (
      <FallbackRenderer
        name={name}
        size={size}
        contentType={contentType}
        downloadUrl={downloadUrl}
        reason={t("Couldn't render a preview ({message}). Download to open it locally.", {
          message: error,
        })}
      />
    );
  }

  if (!objectUrl) {
    return (
      <div className="flex h-full min-h-0 w-full items-center justify-center bg-muted/20 text-xs text-muted-foreground">
        {t("Preparing preview…")}
      </div>
    );
  }

  return <PdfRenderer inlineUrl={objectUrl} />;
}

export default OfficePdfRenderer;
