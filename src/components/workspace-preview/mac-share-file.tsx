"use client";

import { MacCloudConnection } from "@/components/auth/mac-cloud-connection";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { FileSharePanel, type SharedFileInfo } from "@/components/workspace-preview/share-file";
import { formatBytes } from "@/lib/files/format-size";
import { useT } from "@/lib/i18n";

/**
 * Share on a file in the Mac app: a link anyone can open, kept in Agent OS
 * Cloud under a free account the Mac is linked to (`src/lib/local/cloud-sharing.ts`).
 *
 * Not linked yet: "Link this Mac" asks the cloud for a code and opens the
 * cloud's page for it. In the Mac app that page opens in the window on
 * Agent OS Cloud (an app from before turned this window to it), and "Back to
 * This Mac" there closes that window and brings this one forward, where Share
 * finds the Mac linked. In a browser it opens in a new tab. Either way this
 * panel waits for the approval itself.
 */

type MacShare = SharedFileInfo & { url: string; takenDown: boolean };

const NO_STORE: RequestInit = { cache: "no-store" };

async function answer<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof body.error === "string" ? body.error : fallback), { status: response.status });
  return body as T;
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function MacSharePanel({ agentSlug, path }: { agentSlug: string; path: string }) {
  return (
    <MacCloudConnection>
      {(link, actions) => <MacFileShare agentSlug={agentSlug} path={path} email={link.email} onUnlinked={actions.refresh} unlink={actions.unlink} unlinking={actions.busy} />}
    </MacCloudConnection>
  );
}

function MacFileShare({ agentSlug, path, email, onUnlinked, unlink, unlinking }: {
  agentSlug: string; path: string; email: string | null; onUnlinked: () => void; unlink: () => void; unlinking: boolean;
}) {
  const t = useT();
  const [share, setShare] = React.useState<MacShare | null>(null);
  const [usage, setUsage] = React.useState<{ usedBytes: number; capBytes: number } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [refresh, setRefresh] = React.useState(0);

  const unlinkedBy = React.useCallback((failure: unknown) => {
    if ((failure as { status?: number }).status === 401) { onUnlinked(); return true; }
    return false;
  }, [onUnlinked]);

  React.useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(null);
    void (async () => {
      try {
        const query = new URLSearchParams({ agent: agentSlug, path });
        const state = await answer<{ publication: MacShare | null; usedBytes: number; capBytes: number }>(
          await fetch(`/api/local/cloud-sharing/file?${query}`, { ...NO_STORE, signal: controller.signal }),
          "Could not load sharing settings.");
        if (controller.signal.aborted) return;
        setShare(state.publication); setUsage({ usedBytes: state.usedBytes, capBytes: state.capBytes });
      } catch (failure) {
        if (!controller.signal.aborted && !unlinkedBy(failure)) setError(message(failure, "Could not load sharing settings."));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [agentSlug, path, refresh, unlinkedBy]);

  const mutate = async (method: "POST" | "PUT" | "DELETE") => {
    setPending(true); setError(null);
    try {
      const body = await answer<{ publication: MacShare | null }>(await fetch("/api/local/cloud-sharing/file", {
        method, ...NO_STORE, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent: agentSlug, path, publicId: share?.publicId }),
      }), "Sharing is temporarily unavailable.");
      setShare(body.publication);
      setRefresh(n => n + 1);
    } catch (failure) {
      if (!unlinkedBy(failure)) setError(message(failure, "Sharing is temporarily unavailable."));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-4">
      {share?.takenDown
        ? <p role="alert" className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-destructive">{t("This file was taken down and can't be shared again.")}</p>
        : <FileSharePanel publication={share} url={share?.url ?? null} canPublish loading={loading} pending={pending} error={error}
          onPublish={() => void mutate("POST")} onUpdate={() => void mutate("PUT")} onRevoke={() => void mutate("DELETE")} onRetry={() => setRefresh(n => n + 1)} />}
      <div className="flex items-center justify-between gap-2 border-t pt-3 text-[11px] leading-relaxed text-muted-foreground">
        <p className="min-w-0">
          {email && <span className="block truncate" title={email}>{t("Agent OS Cloud: {email}", { email })}</span>}
          {usage && usage.capBytes > 0 && <span className="block">{t("{used} of {cap} shared", { used: formatBytes(usage.usedBytes), cap: formatBytes(usage.capBytes) })}</span>}
        </p>
        <Button size="sm" variant="ghost" className="shrink-0 text-xs" onClick={unlink} disabled={pending || unlinking}>{t("Unlink this Mac")}</Button>
      </div>
    </div>
  );
}
