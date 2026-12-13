"use client";

import * as React from "react";

import { useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Where a Page video's bytes come from: the Drive object's preview route,
 * which forwards `Range` so the player can seek and Safari will play at all.
 * `<video>` requests carry no workspace header, so the agent computer is named
 * in the path, as it is for a Page's images.
 */
export function pageVideoSrc(objectId: string, workspaceSlug = ""): string {
  return workspaceApiPath(workspaceSlug, `/api/chat/attachments/${encodeURIComponent(objectId)}/preview`);
}

/**
 * The player every Page surface draws a video with: the read view, the editor,
 * a print sheet, and a video written as an image (`![name](https://…/clip.mp4)`).
 *
 * The browser's own controls do the work. With a poster nothing is fetched
 * until someone presses play; without one the browser reads just enough to
 * show the first frame. The box is 16:9 until the video says otherwise, so the
 * text below it does not jump when the size arrives.
 */
export function PageVideoPlayer({
  src,
  poster,
  label,
  fill = false,
}: {
  src: string;
  poster?: string;
  label: string;
  /** Fill the parent's box (a print sheet's slot) instead of sizing to the video. */
  fill?: boolean;
}): React.ReactElement {
  const t = useT();
  // Keyed by src, so a line that now names another file gets a fresh try.
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const [ratio, setRatio] = React.useState<number | null>(null);

  if (failedSrc === src) {
    // A span, not a paragraph: a video written as an image sits inside one.
    return (
      <span
        data-page-video="unavailable"
        className="block rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground"
      >
        {label && <span className="mr-1.5 font-medium text-foreground">{label}</span>}
        {t("This video can't be played here. The file may have been removed, or this browser can't play this kind of video.")}
      </span>
    );
  }

  return (
    <video
      data-page-video=""
      src={src}
      poster={poster}
      controls
      playsInline
      preload={poster ? "none" : "metadata"}
      aria-label={label || t("Video")}
      className={cn(
        "block w-full rounded-md bg-black",
        fill ? "h-full object-contain" : "max-h-[80vh]",
      )}
      style={fill ? undefined : { aspectRatio: ratio ? String(ratio) : "16 / 9" }}
      onLoadedMetadata={(event) => {
        const { videoWidth, videoHeight } = event.currentTarget;
        if (videoWidth > 0 && videoHeight > 0) setRatio(videoWidth / videoHeight);
      }}
      onError={() => setFailedSrc(src)}
    />
  );
}

/** {@link PageVideoPlayer} for a Drive object, on the reader's agent computer. */
export function DriveVideoPlayer({
  objectId,
  poster,
  label,
  fill,
}: {
  objectId: string;
  /** Already resolved to a URL the browser can fetch. */
  poster?: string;
  label: string;
  fill?: boolean;
}): React.ReactElement {
  const workspaceSlug = useWorkspaceSlug();
  return <PageVideoPlayer src={pageVideoSrc(objectId, workspaceSlug)} poster={poster} label={label} fill={fill} />;
}
