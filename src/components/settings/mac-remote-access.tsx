"use client";

import * as React from "react";
import { Check, Copy, Globe, Loader2, MonitorSmartphone } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLocale, useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";

/**
 * Settings → Overview in the Mac app: using this Mac from other devices
 * (docs/plans/mac-remote-access.md, step 3). The switch, the address, and the
 * browsers this Mac approved, each with Remove.
 *
 * Turning it on is asked again on the Mac itself, in the app's own window:
 * the button here only starts the question, so an agent that can reach this
 * page cannot open the Mac by itself. Turning it off and removing a browser
 * need no such question.
 *
 * Nothing is drawn outside the Mac app, or in one from before it could.
 */

type Device = { id: string; name: string; approvedAt: string; lastSeen: string };

export type RemoteAccessView = {
  available: boolean;
  linked: boolean;
  on: boolean;
  address?: string;
  tunnel: { state: string; detail?: string | null };
  devices: Device[];
  waiting: boolean;
};

const ROUTE = "/api/local/remote-access";

async function send(body: Record<string, unknown>): Promise<RemoteAccessView> {
  const response = await fetch(ROUTE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const answer = await response.json().catch(() => ({})) as RemoteAccessView & { error?: string };
  if (!response.ok) throw new Error(typeof answer.error === "string" ? answer.error : "Something went wrong");
  return answer;
}

export function MacRemoteAccessCard() {
  const [view, setView] = React.useState<RemoteAccessView | null>(null);

  const load = React.useCallback(async () => {
    try {
      const response = await fetch(ROUTE, { cache: "no-store" });
      if (response.ok) setView(await response.json() as RemoteAccessView);
    } catch {
      // Shown again at the next look.
    }
  }, []);

  React.useEffect(() => {
    if (!isLocalEdition()) return;
    void load();
  }, [load]);

  // While it is on, the tunnel and the list change by themselves.
  React.useEffect(() => {
    if (!view?.on) return;
    const timer = window.setInterval(() => void load(), 5_000);
    return () => window.clearInterval(timer);
  }, [view?.on, load]);

  if (!view?.available) return null;
  return <MacRemoteAccessView view={view} onChange={setView} act={send} />;
}

/** The card itself, for a state given: Settings above, and the preview page. */
export function MacRemoteAccessView({ view, onChange, act }: {
  view: RemoteAccessView;
  onChange: (next: RemoteAccessView) => void;
  act: (body: Record<string, unknown>) => Promise<RemoteAccessView>;
}) {
  const t = useT();
  const { locale } = useLocale();
  const id = React.useId();
  const [busy, setBusy] = React.useState<"on" | "off" | string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmingOff, setConfirmingOff] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const run = async (what: string, body: Record<string, unknown>) => {
    setBusy(what);
    setError(null);
    try {
      onChange(await act(body));
      setConfirmingOff(false);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(null);
    }
  };

  const date = (value: string) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
  };

  // The Mac names a browser in English ("Safari on iPhone"); said again here
  // in the page's language.
  const deviceName = (name: string) => {
    const both = /^(.+) on (.+)$/.exec(name);
    if (name === "A browser") return t("A browser");
    if (both && both[1] === "A browser") return t("A browser on {system}", { system: both[2] });
    if (both) return t("{browser} on {system}", { browser: both[1], system: both[2] });
    return name;
  };

  const tunnel = (() => {
    switch (view.tunnel.state) {
      case "connected": return { text: t("Connected"), tone: "text-emerald-700 dark:text-emerald-400" };
      case "fetching": return { text: t("Getting ready (a one-time download)…"), tone: "text-muted-foreground" };
      case "connecting": return { text: t("Connecting…"), tone: "text-muted-foreground" };
      case "failed": return { text: view.tunnel.detail ? t(view.tunnel.detail) : t("Not connected"), tone: "text-destructive" };
      default: return null;
    }
  })();

  return (
    <section className="@container overflow-hidden rounded-xl border bg-card" aria-labelledby={`${id}-title`}>
      <div className="px-4 pt-4 pb-3 sm:px-5">
        <div className="flex items-center gap-2">
          <MonitorSmartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h2 id={`${id}-title`} className="text-sm font-medium">{t("Use this Mac from other devices")}</h2>
        </div>
        <p className="mt-1 pl-6 text-xs leading-5 text-muted-foreground">
          {t("Open Agent OS on this Mac from a phone or another computer, with everything you have here. Each new browser must be allowed on this Mac first. The Mac must be on and Agent OS open.")}
        </p>
      </div>

      <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pl-11">
        {!view.on && !view.linked && (
          <p className="text-xs leading-5 text-muted-foreground">
            {t("Link this Mac to an Agent OS Cloud account first, in Settings → Account. The cloud gives this Mac its address.")}
          </p>
        )}

        {!view.on && view.linked && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={busy !== null} onClick={() => void run("on", { action: "on" })}>
              {busy === "on" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              {t(busy === "on" ? "Answer on this Mac…" : "Turn on")}
            </Button>
            {busy === "on" && (
              <p className="text-xs text-muted-foreground" role="status">{t("Agent OS is asking on this Mac whether to turn it on.")}</p>
            )}
          </div>
        )}

        {view.on && view.address && (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <a href={view.address} target="_blank" rel="noreferrer" className="min-w-0 break-all font-mono text-xs underline-offset-2 hover:underline">
                {view.address.replace(/^https:\/\//, "")}
              </a>
              <Button
                type="button" size="xs" variant="ghost" className="text-muted-foreground"
                aria-label={t("Copy the address")}
                onClick={() => {
                  void navigator.clipboard?.writeText(view.address ?? "").then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }).catch(() => null);
                }}
              >
                {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              </Button>
              {tunnel && <span className={`text-xs ${tunnel.tone}`}>{tunnel.text}</span>}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {t("Open this address on another device, or find this Mac under Your Macs in the computer menu of Agent OS Cloud.")}
            </p>
            {view.waiting && (
              <p className="text-xs text-amber-700 dark:text-amber-400" role="status">{t("A browser is waiting for an answer on this Mac.")}</p>
            )}

            <div>
              <h3 className="text-xs font-medium">{t("Allowed browsers")}</h3>
              {view.devices.length === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">{t("None yet. A browser shows up here once you allow it on this Mac.")}</p>
              ) : (
                <ul className="mt-1 divide-y">
                  {view.devices.map((device) => (
                    <li key={device.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm">{deviceName(device.name)}</div>
                        <p className="truncate text-xs leading-5 text-muted-foreground">
                          {t("Allowed {date} · last used {used}", { date: date(device.approvedAt), used: date(device.lastSeen) })}
                        </p>
                      </div>
                      <Button
                        type="button" size="xs" variant="ghost" className="text-muted-foreground"
                        disabled={busy !== null}
                        aria-label={t("Remove {name}", { name: deviceName(device.name) })}
                        onClick={() => void run(device.id, { action: "remove", id: device.id })}
                      >
                        {busy === device.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : t("Remove")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("A browser unused for 30 days must be allowed again.")}</p>
            </div>

            {confirmingOff ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 p-3">
                <p className="min-w-0 flex-1 basis-48 text-xs leading-5">{t("Turn it off? Browsers on other devices lose access at once.")}</p>
                <Button type="button" size="sm" variant="destructive" disabled={busy !== null} onClick={() => void run("off", { action: "off" })}>
                  {busy === "off" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  {t("Turn off")}
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setConfirmingOff(false)}>{t("Cancel")}</Button>
              </div>
            ) : (
              <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => setConfirmingOff(true)}>{t("Turn off")}</Button>
            )}
          </>
        )}

        {error && <p role="alert" className="break-words text-xs text-destructive">{t(error)}</p>}
      </div>
    </section>
  );
}
