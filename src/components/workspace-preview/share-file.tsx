"use client";

import * as React from "react";
import { Check, Copy, ExternalLink, Globe, Link2, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MacSharePanel } from "@/components/workspace-preview/mac-share-file";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";

export type SharedFileInfo = { publicId: string; filename: string; sizeBytes: number; updatedAt: string };

type ShareFileButtonProps = { agentSlug: string; path: string; compact?: boolean; className?: string };

/**
 * `compact` is the icon-only trigger for toolbars (the chat visual's hover actions).
 *
 * On the Mac a link to the Mac's own copy would point at this Mac, which
 * nobody else can open, so Share there puts the copy in Agent OS Cloud under
 * the free account the Mac is linked to (`MacSharePanel`).
 */
export function ShareFileButton(props: ShareFileButtonProps) {
  return isLocalEdition() ? <LocalShareFileButton {...props} /> : <CloudShareFileButton {...props} />;
}

/** The Share button itself, an element (not a component) so the popover can hand it its props. */
function shareTrigger(t: ReturnType<typeof useT>, compact: boolean, className?: string, onClick?: () => void) {
  return compact
    ? <Button size="icon-sm" variant="ghost" className={className} aria-label={t("Share")} title={t("Share")} onClick={onClick}><Link2 className="size-3.5" /></Button>
    : <Button size="sm" className="gap-1.5" onClick={onClick}><Link2 className="size-3.5" />{t("Share")}</Button>;
}

function LocalShareFileButton({ agentSlug, path, compact = false, className }: ShareFileButtonProps) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={shareTrigger(t, compact, className)} />
      <PopoverContent align="end" side="bottom" sideOffset={10} className="w-[min(360px,calc(100vw-32px))] p-4">
        {open && <MacSharePanel agentSlug={agentSlug} path={path} />}
      </PopoverContent>
    </Popover>
  );
}

function CloudShareFileButton({ agentSlug, path, compact = false, className }: ShareFileButtonProps) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [open, setOpen] = React.useState(false);
  const [publication, setPublication] = React.useState<SharedFileInfo | null>(null);
  const [canPublish, setCanPublish] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [refresh, setRefresh] = React.useState(0);
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);
  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true); setError(null);
    void (async () => {
      try {
        const query = new URLSearchParams({ agent: agentSlug, path });
        const response = await apiFetch(`/api/workspace/file/share?${query}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not load sharing settings.");
        if (!controller.signal.aborted) { setPublication(body.publication); setCanPublish(body.canPublish); }
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load sharing settings.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [open, agentSlug, path, apiFetch, refresh]);

  const mutate = async (method: "POST" | "PUT" | "DELETE") => {
    setPending(true); setError(null);
    try {
      const response = await apiFetch("/api/workspace/file/share", {
        method, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent: agentSlug, path, publicId: publication?.publicId }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "File sharing is temporarily unavailable.");
      setPublication(body.publication);
    } catch (error) {
      setError(error instanceof Error ? error.message : "File sharing is temporarily unavailable.");
    } finally { setPending(false); }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={shareTrigger(t, compact, className)} />
      <PopoverContent align="end" side="bottom" sideOffset={10} className="w-[min(360px,calc(100vw-32px))] p-4">
        <FileSharePanel publication={publication} url={publication && origin ? `${origin}/p/files/${publication.publicId}` : null}
          canPublish={canPublish} loading={loading} pending={pending} error={error}
          onPublish={() => void mutate("POST")} onUpdate={() => void mutate("PUT")} onRevoke={() => void mutate("DELETE")} onRetry={() => setRefresh(n => n + 1)} />
      </PopoverContent>
    </Popover>
  );
}

/** Also used by the development preview, with explicitly simulated state. */
export function FileSharePanel({ publication, url, canPublish, loading, pending, error, onPublish, onUpdate, onRevoke, onRetry }: {
  publication: SharedFileInfo | null; url: string | null; canPublish: boolean; loading: boolean; pending: boolean; error: string | null;
  onPublish: () => void; onUpdate: () => void; onRevoke: () => void; onRetry: () => void;
}) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const [copyError, setCopyError] = React.useState(false);
  React.useEffect(() => { setCopied(false); setCopyError(false); }, [url]);
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted"><Globe className="size-4 text-muted-foreground" /></div>
        <div><h2 className="text-sm font-semibold">{t(publication ? "Anyone with the link" : "Share a public snapshot")}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t(publication ? "Anyone with this link can view and download this copy. No sign-in needed." : "Upload a copy to cloud storage. Anyone with the link can view and download it.")}</p></div>
      </div>
      {loading ? <div role="status" className="flex items-center gap-2 py-3 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" />{t("Loading sharing settings…")}</div> : <>
        {publication ? <>
          <div className="flex gap-2">
            <input aria-label={t("Public link")} readOnly value={url ?? ""} onFocus={event => event.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-md border bg-muted/30 px-2 text-xs" />
            <Button size="icon-sm" variant="outline" className="size-9" disabled={!url} title={t("Copy link")} aria-label={t("Copy link")} onClick={async () => {
              try { await navigator.clipboard.writeText(url!); setCopied(true); setCopyError(false); } catch { setCopyError(true); }
            }}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</Button>
            {url && <Button size="icon-sm" variant="outline" className="size-9" nativeButton={false} render={<a href={url} target="_blank" rel="noopener noreferrer" aria-label={t("Open public link")} title={t("Open public link")} />}><ExternalLink className="size-4" /></Button>}
          </div>
          {copied && <p role="status" className="text-xs text-muted-foreground">{t("Link copied")}</p>}
          {copyError && <p role="alert" className="text-xs text-destructive">{t("Could not copy the link.")}</p>}
          <div className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
            <p>{t("Later file edits stay private until you update this snapshot.")}</p>
            <p className="mt-1" suppressHydrationWarning>{t("Snapshot saved {date}", { date: new Date(publication.updatedAt).toLocaleString() })}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={onRevoke} disabled={pending}>{t("Stop sharing")}</Button>
            <Button size="sm" variant="outline" onClick={onUpdate} disabled={pending || !canPublish}>{pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}{t("Update snapshot")}</Button>
          </div>
        </> : <>
          <p className="flex gap-2 rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0" />{t("Only this file is shared. You can stop sharing at any time. Files up to 25 MB.")}</p>
          {!canPublish && !error && <p className="text-xs text-muted-foreground">{t("Only files in your own file area can be shared publicly.")}</p>}
          <Button className="w-full" size="sm" onClick={onPublish} disabled={pending || !canPublish || Boolean(error)}>{pending ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}{t(pending ? "Uploading snapshot…" : "Create public link")}</Button>
        </>}
      </>}
      {error && <div role="alert" className="space-y-2 border-t pt-3 text-xs"><p className="text-destructive">{t(error)}</p><Button size="sm" variant="outline" onClick={onRetry} disabled={pending}>{t("Retry")}</Button></div>}
    </div>
  );
}
