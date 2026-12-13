"use client";

import * as React from "react";

import { useT } from "@/lib/i18n";

/**
 * Browser-native `<video>` / `<audio>` against the inline bytes URL. The
 * server's MIME map already picks a Content-Type the codec layer
 * understands (mp4/webm/ogg for video, mpeg/ogg/wav/m4a/flac for audio),
 * so we don't need to plug in a JS player.
 *
 * If the browser refuses the codec, we surface a download fallback below
 * the player — `onError` flips state. Native `<video controls>` does the
 * right thing for keyboard / picture-in-picture / fullscreen.
 */
export function MediaRenderer({
  inlineUrl,
  kind,
  downloadUrl,
}: {
  inlineUrl: string;
  kind: "video" | "audio";
  downloadUrl: string;
}) {
  const t = useT();
  const [unsupported, setUnsupported] = React.useState(false);

  return (
    <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-3 overflow-auto bg-muted/10 p-4">
      {kind === "video" ? (
        <video
          src={inlineUrl}
          controls
          className="max-h-full max-w-full rounded-md bg-black"
          onError={() => setUnsupported(true)}
        />
      ) : (
        <audio
          src={inlineUrl}
          controls
          className="w-full max-w-md"
          onError={() => setUnsupported(true)}
        />
      )}
      {unsupported ? (
        <p className="text-center text-[12px] text-muted-foreground">
          {kind === "video"
            ? t("The browser can't decode this video in-page.")
            : t("The browser can't decode this audio in-page.")}{" "}
          <a
            href={downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            {t("Download to play locally")}
          </a>
          .
        </p>
      ) : null}
    </div>
  );
}

export default MediaRenderer;
