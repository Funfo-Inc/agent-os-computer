"use client";

import { Clapperboard, Loader2, Play } from "lucide-react";
import * as React from "react";

import { useWorkspaceFileRef } from "@/components/chat/workspace-file-ref-context";
import type { WorkspaceFileResponse } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { videoFileName } from "@/lib/tiktok/post-settings";

/** Load through the same authorized file relay as the Files viewer. Never
 * treat the agent's video argument as a browser URL. */
export function TiktokPostVideo({ video, apiFetch }: {
  video: string;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
}) {
  const t = useT();
  const fileRef = useWorkspaceFileRef();
  const path = fileRef?.resolvePath(video)?.path;
  const agentSlug = fileRef?.agentSlug;
  const [source, setSource] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [started, setStarted] = React.useState(false);
  const player = React.useRef<HTMLVideoElement>(null);

  React.useEffect(() => {
    setSource(null);
    setFailed(false);
    setStarted(false);
    if (!path || !agentSlug) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const query = new URLSearchParams({ agent: agentSlug, path, relay: "1" });
        const res = await apiFetch(`/api/workspace/file?${query}`, { signal: controller.signal, cache: "no-store" });
        const body = await res.json() as WorkspaceFileResponse;
        if (!res.ok || body.relay?.kind !== "file" || !body.relay.url) throw new Error("Preview unavailable");
        if (!controller.signal.aborted) setSource(body.relay.url);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [agentSlug, apiFetch, path]);

  const unavailable = failed || !path || !agentSlug;
  return (
    <div className="overflow-hidden rounded-xl border bg-background">
      <div className="relative flex min-h-44 items-center justify-center bg-zinc-950 text-white">
        {source && !failed ? (
          <>
            <video
              ref={player}
              src={`${source}#t=0.001`}
              aria-label={t("Watch the video")}
              controls={started}
              playsInline
              preload="metadata"
              className="max-h-64 w-full object-contain"
              onPlay={() => setStarted(true)}
              onError={() => setFailed(true)}
            />
            {!started ? (
              <button
                type="button"
                className="absolute inset-0 flex items-center justify-center bg-black/10 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
                aria-label={t("Watch the video")}
                onClick={() => { void player.current?.play().catch(() => setFailed(true)); }}
              >
                <span className="flex size-14 items-center justify-center rounded-full border border-white/30 bg-black/60 shadow-lg">
                  <Play className="ml-0.5 size-6 fill-current" />
                </span>
              </button>
            ) : null}
          </>
        ) : unavailable ? (
          <div className="flex flex-col items-center gap-3 p-5 text-center">
            <Clapperboard className="size-7 text-white/60" />
            <p className="text-sm text-white/80">{t("Video preview unavailable")}</p>
            {path && fileRef ? (
              <Button variant="secondary" className="min-h-11" onClick={() => fileRef.previewFile(video)}>
                {t("Open video in Files")}
              </Button>
            ) : null}
          </div>
        ) : (
          <span role="status" className="flex items-center gap-2 text-sm text-white/80">
            <Loader2 className="size-4 animate-spin" /> {t("Loading video preview…")}
          </span>
        )}
      </div>
      <p className="flex min-w-0 items-center gap-2 px-3 py-2.5 text-xs text-muted-foreground">
        <Clapperboard className="size-4 shrink-0" />
        <span className="min-w-0 break-all">{videoFileName(video)}</span>
      </p>
    </div>
  );
}
