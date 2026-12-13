"use client";

import { ExternalLink, Link2, Loader2 } from "lucide-react";
import * as React from "react";

import { AgentOsCloudMark } from "@/components/icons/agent-os-cloud-mark";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import type { CloudLinkState } from "@/lib/local/cloud-sharing";

type Linked = Extract<CloudLinkState, { linked: true }>;
type Pending = NonNullable<Extract<CloudLinkState, { linked: false }>["pending"]>;

async function request<T>(path: string, fallback: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/local/cloud-sharing${path}`, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || fallback);
  return body as T;
}

/** Both Account and Share resume the same approval after the Mac window comes back. */
export function MacCloudConnection({ account = false, disabled = false, children }: {
  account?: boolean;
  disabled?: boolean;
  children: (link: Linked, actions: { refresh: () => void; connect: () => void; unlink: () => void; busy: boolean }) => React.ReactNode;
}) {
  const t = useT();
  const [state, setState] = React.useState<CloudLinkState | null>(null);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  const refresh = React.useCallback(() => setVersion(n => n + 1), []);

  React.useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void request<CloudLinkState>("", "Could not check. Try again.", { signal: controller.signal })
      .then(link => {
        if (controller.signal.aborted) return;
        setState(link);
        setPending(link.linked ? null : link.pending);
      })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [version]);

  React.useEffect(() => {
    if (!pending) return;
    let stopped = false;
    let timer: number;
    const poll = async () => {
      try {
        const result = await request<{ status: string; error?: string }>("/link/poll", "Could not check. Try again.", { method: "POST" });
        if (stopped) return;
        if (result.status === "linked") {
          setPending(null);
          refresh();
          return;
        }
        if (result.status === "ended") {
          setPending(null);
          setError(result.error ?? "This request has ended. Start again.");
          return;
        }
        setError(null);
      } catch (failure) {
        if (!stopped) setError(failure instanceof Error ? failure.message : "Could not check. Try again.");
      }
      if (!stopped) schedule();
    };
    const schedule = () => { timer = window.setTimeout(poll, Math.max(2, pending.interval) * 1000); };
    schedule();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [pending, refresh]);

  const connect = async () => {
    setBusy(true); setError(null);
    try {
      const code = await request<Pending>(account ? "/link?profile=1" : "/link", "Could not start linking. Try again.", { method: "POST" });
      setPending(code);
      window.open(code.verificationUrl, "_blank", "noopener");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not start linking. Try again.");
    } finally { setBusy(false); }
  };

  const unlink = async () => {
    setBusy(true); setError(null);
    try {
      await request("", "Could not unlink. Try again.", { method: "DELETE" });
      setState(null);
      refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not unlink. Try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      {pending ? (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">{t("Open Agent OS Cloud and sign in. If it shows the same code, choose “Link this Mac”, then return here.")}</p>
          <dl className="w-fit">
            <dt className="text-xs text-muted-foreground">{t("Mac linking code")}</dt>
            <dd className="mt-1 select-all font-mono text-xl font-semibold tracking-widest">{pending.userCode.slice(0, 4)}-{pending.userCode.slice(4)}</dd>
          </dl>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button size="sm" variant="outline" onClick={() => window.open(pending.verificationUrl, "_blank", "noopener")}><ExternalLink />{t("Open Agent OS Cloud")}</Button>
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{t("Waiting for approval…")}</p>
          </div>
        </>
      ) : state?.linked ? children(state, { refresh, connect, unlink, busy }) : state ? (
        <>
          {account ? (
            <p className="text-sm leading-relaxed text-muted-foreground">{t("Sign in with your email to use your cloud name and picture on this Mac and share files by link.")}</p>
          ) : (
            <>
              <h2 className="flex items-center gap-2 text-sm font-semibold"><AgentOsCloudMark className="size-5" />{t("Share from your Mac")}</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("Link your Mac to a free Agent OS Cloud account to share files with a link anyone can open, even when your Mac is off.")}</p>
              <p className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">{t("Free: up to 1 GB shared at a time, 25 MB a file. Only the files you share leave this Mac.")}</p>
            </>
          )}
          <Button className={account ? "" : "w-full"} size={account ? "default" : "sm"} disabled={busy || disabled} onClick={() => void connect()}>
            {busy ? <Loader2 className="animate-spin" /> : account ? <ExternalLink /> : <Link2 />}
            {t(account ? "Sign in to Agent OS Cloud" : "Link this Mac")}
          </Button>
        </>
      ) : error ? (
        <Button size="sm" variant="outline" onClick={refresh}>{t("Retry")}</Button>
      ) : (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{t("Loading…")}</p>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
    </div>
  );
}
