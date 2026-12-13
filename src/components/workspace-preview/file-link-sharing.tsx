"use client";

import * as React from "react";
import { Bot, Check, Copy, Globe, Link2, Loader2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type FileLinkVisibility = "members" | "public";

/**
 * Who can open an agent file link (docs/channels/file-links.md), changed by
 * any member from the page. The URL stays the same either way, so the button
 * the agent already sent keeps working.
 */
export function FileLinkSharingButton({ linkId, visibility: initial, computerName, isFile = false, madePublicByAgent, onChange, className }: {
  linkId: string;
  /** The page header's glass button style. */
  className?: string;
  visibility: FileLinkVisibility;
  computerName: string | null;
  /** A downloadable file rather than a page: only the wording differs. */
  isFile?: boolean;
  madePublicByAgent: boolean;
  onChange?: (visibility: FileLinkVisibility) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [visibility, setVisibility] = React.useState(initial);
  const [byAgent, setByAgent] = React.useState(madePublicByAgent);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [url, setUrl] = React.useState("");
  React.useEffect(() => setUrl(`${window.location.origin}/app/files/${linkId}`), [linkId]);

  const change = async (next: FileLinkVisibility) => {
    if (next === visibility || pending) return;
    setPending(true); setError(null);
    try {
      const response = await fetch(`/api/file-links/${encodeURIComponent(linkId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visibility: next }),
      });
      const body = await response.json().catch(() => null) as { visibility?: FileLinkVisibility; error?: string } | null;
      if (!response.ok || !body?.visibility) throw new Error(body?.error ?? "Could not change who can open the link. Try again.");
      setVisibility(body.visibility); setByAgent(false); onChange?.(body.visibility);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not change who can open the link. Try again.");
    } finally { setPending(false); }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <Button variant="outline" className={cn("size-11 rounded-full sm:w-auto sm:gap-2 sm:px-4", className)} aria-label={t("Share")}>
          {visibility === "public" ? <Globe aria-hidden className="size-4" /> : <Link2 aria-hidden className="size-4" />}
          <span className="sr-only sm:not-sr-only">{t("Share")}</span>
        </Button>
      } />
      <PopoverContent align="end" side="bottom" sideOffset={10} className="w-[min(360px,calc(100vw-32px))] p-4">
        <FileLinkSharingPanel visibility={visibility} url={url} computerName={computerName} isFile={isFile}
          madePublicByAgent={visibility === "public" && byAgent} pending={pending} error={error} onChange={next => void change(next)} />
      </PopoverContent>
    </Popover>
  );
}

/** Also used by the design preview, with simulated state. */
export function FileLinkSharingPanel({ visibility, url, computerName, isFile = false, madePublicByAgent, pending, error, onChange }: {
  visibility: FileLinkVisibility; url: string; computerName: string | null; isFile?: boolean; madePublicByAgent: boolean;
  pending: boolean; error: string | null; onChange: (visibility: FileLinkVisibility) => void;
}) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const [copyError, setCopyError] = React.useState(false);
  const heading = isFile ? t("Who can open this file") : t("Who can open this page");
  const options: { value: FileLinkVisibility; icon: typeof Users; title: string; detail: string }[] = [
    {
      value: "members", icon: Users,
      title: computerName ? t("Members of {name}", { name: computerName }) : t("Agent computer members"),
      detail: t("Members of this agent computer can open it after signing in."),
    },
    {
      value: "public", icon: Globe,
      title: t("Anyone with the link"),
      detail: isFile
        ? t("Anyone with this link can view and download this file. No sign-in needed.")
        : t("Anyone with this link can view and download this page. No sign-in needed."),
    },
  ];
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold">{heading}</h2>
      <div role="radiogroup" aria-label={heading} className="space-y-2">
        {options.map(option => {
          const selected = option.value === visibility;
          const Icon = option.icon;
          return (
            <button key={option.value} type="button" role="radio" aria-checked={selected} disabled={pending}
              onClick={() => onChange(option.value)}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70",
                selected ? "border-foreground/30 bg-muted/50" : "hover:bg-muted/30",
              )}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted"><Icon aria-hidden className="size-4 text-muted-foreground" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{option.title}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{option.detail}</span>
              </span>
              <span aria-hidden className="mt-1 flex size-4 shrink-0 items-center justify-center">
                {pending && !selected ? null : selected ? <Check className="size-4" /> : null}
              </span>
            </button>
          );
        })}
      </div>
      {madePublicByAgent && (
        <p className="flex gap-2 rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          <Bot aria-hidden className="mt-0.5 size-4 shrink-0" />
          {isFile
            ? t("The agent made this file public because the person it was talking to asked.")
            : t("The agent made this page public because the person it was talking to asked.")}
        </p>
      )}
      <div className="flex gap-2">
        <input aria-label={isFile ? t("File link") : t("Page link")} readOnly value={url} onFocus={event => event.currentTarget.select()}
          className="h-9 min-w-0 flex-1 rounded-md border bg-muted/30 px-2 text-xs" />
        <Button size="icon-sm" variant="outline" className="size-9" disabled={!url} title={t("Copy link")} aria-label={t("Copy link")} onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopied(true); setCopyError(false); } catch { setCopyError(true); }
        }}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
      </div>
      {pending && <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{t("Saving…")}</p>}
      {copied && <p role="status" className="text-xs text-muted-foreground">{t("Link copied")}</p>}
      {copyError && <p role="alert" className="text-xs text-destructive">{t("Could not copy the link.")}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
    </div>
  );
}
