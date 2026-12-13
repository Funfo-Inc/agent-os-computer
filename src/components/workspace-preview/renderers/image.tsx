"use client";

import * as React from "react";

/**
 * Bytes route serves the image with `Content-Disposition: inline` and the
 * MIME we mapped from the extension, so the browser is happy to render it
 * natively. We don't introspect dimensions here — `object-contain` plus a
 * max-h/max-w lets it scale into whatever shell wraps the viewer (modal
 * vs fullscreen page).
 */
export function ImageRenderer({
  inlineUrl,
  name,
}: {
  inlineUrl: string;
  name: string;
}) {
  return (
    <div className="flex h-full min-h-0 w-full items-center justify-center overflow-auto bg-muted/20 p-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={inlineUrl}
        alt={name}
        className="max-h-full max-w-full object-contain"
      />
    </div>
  );
}

export default ImageRenderer;
