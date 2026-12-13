"use client";

import { PenLine } from "lucide-react";

import { useImageMarkup } from "@/components/chat/image-markup-context";
import { markableMimeFromPath } from "@/lib/chat/image-markup";
import { useT } from "@/lib/i18n";

/**
 * One picture `gpt_image_generate` made, with "Mark up" on it: draw on the
 * picture, and the marks go to the agent with the next message so the edit
 * lands where they point.
 *
 * The button stays visible for a PNG, JPEG or WebP (what an edit can start
 * from), wherever a composer can take the result.
 */
export function GeneratedImageTile({
  src,
  workspacePath,
}: {
  /** Where the picture is served from. */
  src: string;
  /** The same picture in the agent's workspace: what an edit starts from. */
  workspacePath: string | null;
}) {
  const t = useT();
  const markup = useImageMarkup();
  const markable = markableMimeFromPath(workspacePath ?? "") ?? markableMimeFromPath(src);
  return (
    <div className="relative overflow-hidden rounded-md border border-border">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Generated image" className="block w-full" />
      {markup && markable ? (
        <button
          type="button"
          aria-label={t("Mark up")}
          title={t("Mark up")}
          onClick={() => markup.open({ kind: "generated", src, workspacePath })}
          className="absolute right-2 top-2 inline-flex size-9 items-center justify-center rounded-full border border-border bg-background/90 text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:size-11"
        >
          <PenLine aria-hidden className="size-4" />
        </button>
      ) : null}
    </div>
  );
}
