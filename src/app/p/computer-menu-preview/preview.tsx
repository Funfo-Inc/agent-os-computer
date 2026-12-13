"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import type { WorkspaceSummary } from "@/components/settings/use-active-workspace";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { MAC_PLACE_MARK, MAC_PLACES_MARK, MAC_WINDOWS_MARK, type MacLocalComputerList } from "@/lib/mac-app";

// Design preview for the computer menu as the Mac app's window shows it: the
// real menu, over a made-up Mac app. The page is marked the way the window
// marks it and given stand-ins for the window's handlers, so the menu draws
// what it would there: this Mac's computers in the cloud's view, the cloud's
// in this Mac's, and "Open in a new window" on each row. Nothing leaves the
// tab: what the menu asks of the window is listed beside it, and a row that
// would send the window to the other copy only changes this page's address
// after the `#`.

const MAC: WorkspaceSummary[] = [
  { id: "mac-1", slug: "studio", name: "Studio Mac", status: "active", sleeping: false },
  { id: "mac-2", slug: "side-project", name: "Side project", status: "active", sleeping: false },
];
const CLOUD: WorkspaceSummary[] = [
  { id: "cloud-1", slug: "acme-hq", name: "Acme HQ", status: "active", sleeping: false },
  { id: "cloud-2", slug: "acme-dev", name: "Acme Dev", status: "active", sleeping: true },
  { id: "cloud-3", slug: "acme-lab", name: "Acme Lab", status: "provisioning", sleeping: false },
];

const VIEWS = {
  cloud: "Agent OS Cloud, in the Mac app",
  mac: "This Mac, in the Mac app",
  browser: "A browser",
} as const;
const APPS = { new: "Opens more than one window", older: "From before (one window)" } as const;
const MACS = {
  ready: "Running, one computer",
  two: "Running, two computers",
  starting: "Starting",
  stopped: "Stopped",
  none: "Running, no computer yet",
} as const;

type View = keyof typeof VIEWS;
type App = keyof typeof APPS;
type Mac = keyof typeof MACS;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** The other copy's address, kept inside this page: `#cloud/acme-hq/hq`. */
function copyAddress(copy: "mac" | "cloud"): string {
  return `${window.location.origin}${window.location.pathname}#${copy}`;
}

function macAnswer(mac: Mac): MacLocalComputerList {
  if (mac === "starting" || mac === "stopped") return { state: mac, computers: MAC.slice(0, 1) };
  const computers = mac === "two" ? MAC : mac === "none" ? [] : MAC.slice(0, 1);
  return { state: "ready", origin: copyAddress("mac"), computers };
}

type MacWindowStandIn = Window & { webkit?: { messageHandlers: Record<string, { postMessage: (message: unknown) => unknown }> } };

/**
 * Marks the page and stands in for the window and this app's API, as the
 * scenario says. Nothing else of the API is let through: a fixture page has no
 * agent computer in its address, and a request from it would be answered for
 * the last one this browser opened.
 */
function useMadeUpMacApp(view: View, app: App, mac: Mac, heard: (message: unknown) => void): boolean {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    const root = document.documentElement;
    const marks = ["data-mac-app", MAC_PLACES_MARK, MAC_PLACE_MARK, MAC_WINDOWS_MARK];
    const page = window as MacWindowStandIn;
    if (view !== "browser") {
      root.setAttribute("data-mac-app", "");
      root.setAttribute(MAC_PLACES_MARK, "");
      root.setAttribute(MAC_PLACE_MARK, view);
      if (app === "new") root.setAttribute(MAC_WINDOWS_MARK, "");
      const handlers: Record<string, { postMessage: (message: unknown) => unknown }> = {
        agentOSWindow: { postMessage: (message) => heard(message) },
      };
      if (view === "mac") {
        handlers.agentOSCloudComputers = {
          postMessage: async () => ({ state: "ready", origin: copyAddress("cloud"), computers: CLOUD, canCreateWorkspace: true }),
        };
      } else if (app === "new") {
        handlers.agentOSMacComputers = { postMessage: async () => macAnswer(mac) };
      }
      page.webkit = { messageHandlers: handlers };
    }

    const realFetch = window.fetch;
    const own = view === "mac" ? (mac === "two" ? MAC : mac === "none" ? [] : MAC.slice(0, 1)) : CLOUD;
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method !== "GET") return json({ error: "not in this preview" }, 403);
      if (url.pathname === "/api/admin/tenants") {
        return json({ tenants: own.map((computer) => ({ ...computer, role: "owner" })), canCreateWorkspace: true });
      }
      if (url.pathname === "/api/me/active-workspace") {
        return json(own[0] ? { tenantId: own[0].id, role: "owner" } : { tenantId: null, role: null });
      }
      return json({ error: "not in this preview" }, 404);
    };
    setReady(true);
    return () => {
      window.fetch = realFetch;
      for (const mark of marks) root.removeAttribute(mark);
      delete page.webkit;
      setReady(false);
    };
  }, [view, app, mac, heard]);
  return ready;
}

export function ComputerMenuPreview() {
  const queryClient = useQueryClient();
  const [locale, setLocale] = React.useState<Locale>("en");
  const [view, setView] = React.useState<View>("cloud");
  const [app, setApp] = React.useState<App>("new");
  const [mac, setMac] = React.useState<Mac>("ready");
  const [dark, setDark] = React.useState(false);
  const [asked, setAsked] = React.useState<string[]>([]);
  const [sentTo, setSentTo] = React.useState("");
  const heard = React.useCallback((message: unknown) => setAsked((list) => [...list, JSON.stringify(message)]), []);
  const ready = useMadeUpMacApp(view, app, mac, heard);

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  React.useEffect(() => {
    const read = () => setSentTo(window.location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  // Another scenario is another account's list.
  React.useEffect(() => {
    if (ready) void queryClient.invalidateQueries();
  }, [ready, view, mac, queryClient]);

  const choice = <Value extends string>(
    label: string, value: Value, options: Record<Value, string>, change: (next: Value) => void, off = false,
  ) => (
    <label className="flex items-center gap-1.5">
      {label}
      <select
        className="rounded border bg-background px-1.5 py-1 disabled:opacity-50"
        value={value}
        disabled={off}
        onChange={(event) => change(event.target.value as Value)}
      >
        {(Object.entries(options) as [Value, string][]).map(([key, text]) => (
          <option key={key} value={key}>{text}</option>
        ))}
      </select>
    </label>
  );

  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <div className="min-h-screen bg-background text-foreground">
        <div className="flex flex-wrap items-center gap-3 border-b px-6 py-3 text-xs">
          {choice("Page", view, VIEWS, setView)}
          {choice("Mac app", app, APPS, setApp, view === "browser")}
          {choice("This Mac", mac, MACS, setMac, view === "browser")}
          {choice("Language", locale, { en: "English", ja: "日本語", "zh-CN": "中文" }, setLocale)}
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)} />
            Dark
          </label>
        </div>
        <div className="flex">
          <div className="min-h-[36rem] w-80 shrink-0 border-r bg-sidebar p-2">
            {ready ? <WorkspaceSwitcher key={`${view}-${app}-${mac}`} /> : null}
          </div>
          <div className="min-w-0 flex-1 space-y-4 p-6 text-sm">
            <p className="text-muted-foreground">
              Open the menu on the left. Point at a row for “Open in a new window”, or ⌘-click the row. A row
              for another computer of the copy this page shows opens that computer, so it leaves this page.
            </p>
            <div>
              <div className="text-xs font-semibold">What the menu asked of the window</div>
              {asked.length ? (
                <ol className="mt-1 space-y-1 font-mono text-xs">
                  {asked.map((message, index) => <li key={index}>{message}</li>)}
                </ol>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">Nothing yet.</p>
              )}
            </div>
            <div>
              <div className="text-xs font-semibold">Where a row sent this window</div>
              <p className="mt-1 font-mono text-xs">{sentTo || "Nowhere yet."}</p>
            </div>
          </div>
        </div>
      </div>
    </LocaleProvider>
  );
}
