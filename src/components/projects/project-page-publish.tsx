"use client";

import * as React from "react";
import { Check, Copy, ExternalLink, Globe, Loader2 } from "lucide-react";
import toast from "react-hot-toast";

import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { usePagePublications, usePagePublish } from "./project-hooks";

/**
 * The page read view's "publish to the web" control (docs/public-pages.md).
 * Rendered only for project managers — publishing exposes the page to the
 * whole internet, an access-scope change the server also enforces manage on.
 * The link is a capability: unpublishing kills every copy of it, and
 * republishing mints a fresh one.
 */
export function PagePublishControl({
  projectId,
  path,
}: {
  projectId: string;
  path: string;
}): React.ReactElement {
  const t = useT();
  const { publications } = usePagePublications(projectId);
  const publication = publications.find((p) => p.path === path) ?? null;
  const { publish, unpublish, pending } = usePagePublish(projectId, path);
  const [copied, setCopied] = React.useState(false);
  // The absolute URL needs the browser's origin — render after hydration only.
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);
  React.useEffect(() => setCopied(false), [publication?.public_id]);

  const url = publication && origin ? `${origin}/p/${publication.public_id}` : null;

  const onPublish = async () => {
    try {
      await publish();
      toast.success(t("Published — anyone with the link can view this page."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  const onUnpublish = async () => {
    try {
      await unpublish();
      toast.success(t("Unpublished — the public link no longer works."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  const onCopy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      toast.error(t("Could not copy the link."));
    }
  };

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger render={
          <PopoverTrigger render={
            <Button size="icon-sm" variant="outline" aria-label={publication ? t("Public") : t("Share")}>
              <Globe className={cn("size-4", publication && "text-primary")} />
            </Button>
          } />
        } />
        <TooltipContent side="bottom">{publication ? t("Public") : t("Share")}</TooltipContent>
      </Tooltip>
      <PopoverContent side="bottom" align="end" className="w-96">
        {publication ? (
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-sm font-medium">{t("Published to the web")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Anyone on the internet with this link can view the page.")}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                readOnly
                value={url ?? ""}
                onFocus={(event) => event.currentTarget.select()}
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-muted/40 px-2 font-mono text-xs"
              />
              <Button size="sm" variant="outline" onClick={() => void onCopy()} disabled={!url}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
              {url && (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  <ExternalLink className="size-4" />
                </a>
              )}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void onUnpublish()}
              disabled={pending}
              className="self-start text-destructive hover:text-destructive"
            >
              {pending && <Loader2 className="size-4 animate-spin" />}
              {t("Unpublish")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-sm font-medium">{t("Publish to the web")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  "Creates a public link anyone on the internet can open — no sign-in. Videos on the page become public with it. Table embeds show a read-only snapshot; links to other pages are disabled.",
                )}
              </p>
            </div>
            <Button size="sm" onClick={() => void onPublish()} disabled={pending} className="self-start">
              {pending && <Loader2 className="size-4 animate-spin" />}
              {t("Publish")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
