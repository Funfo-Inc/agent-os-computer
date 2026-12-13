"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Bot, Folder, Inbox, Settings } from "lucide-react";
import * as React from "react";

import { LocalUpdatePanel } from "@/components/local/local-update-panel";
import { LocalUpdateRailButton } from "@/components/local/local-update-rail-button";
import {
  LocalUpdateCheckButton,
  LocalUpdateDetails,
  LocalUpdateLine,
} from "@/components/local/local-update-settings";
import { useLocalUpdate } from "@/components/local/use-local-update";
import { Sidebar, SidebarContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider } from "@/components/ui/sidebar";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import type { LocalUpdateAnswer, LocalUpdateStatus } from "@/lib/local/update-status";

// Design preview for the Mac app's update: the real rail button, the real
// panel and the real Settings → Overview pieces, over a made-up Mac. Every
// request they make is answered here, in the tab, so the buttons can be
// pressed: "Restart and update" restarts nothing.
//
// The components only draw in a local edition. Start the preview's server
// with RUNTIME_VM_PROVIDER=local, or the page says so.

const NOTES = [
  { id: "computer-0.333.0", date: "2026-12-02", title: { en: "Agents answer in LINE groups faster", ja: "LINE グループでの返信が速くなりました", "zh-CN": "智能体在 LINE 群组中回复更快" } },
  { id: "2026-12-01-project-export", date: "2026-12-01", title: { en: "Export a Project as one file", ja: "プロジェクトを 1 つのファイルに書き出し", "zh-CN": "将项目导出为单个文件" } },
  { id: "2026-11-30-rail", date: "2026-11-30", title: { en: "Update Agent OS with one button", ja: "ボタン 1 つで Agent OS を更新", "zh-CN": "一键更新 Agent OS" } },
];

const INSTALLED = { version: "0.332.0", build: 202611290646 };
const LATEST = { version: "0.333.0", build: 202612020910, bytes: 47_888_531, notes: NOTES };
const BASE: LocalUpdateStatus = { phase: "idle", installed: INSTALLED, automatic: true, needsApp: false, applyRequested: false };

const STATES: Record<string, { label: string; answer: LocalUpdateAnswer }> = {
  idle: { label: "Up to date", answer: { update: { ...BASE, checkedAt: new Date().toISOString() }, activeWork: null } },
  ready: {
    label: "Ready to install",
    answer: { update: { ...BASE, phase: "ready", latest: { ...LATEST, bytes: 0 } }, activeWork: { runs: 0, tasks: 0, onBox: 0 } },
  },
  readyBusy: {
    label: "Ready, 2 runs in progress",
    answer: { update: { ...BASE, phase: "ready", latest: { ...LATEST, bytes: 0 } }, activeWork: { runs: 1, tasks: 1, onBox: 2 } },
  },
  available: {
    label: "Available (automatic off)",
    answer: { update: { ...BASE, phase: "available", automatic: false, latest: LATEST }, activeWork: { runs: 0, tasks: 0, onBox: 0 } },
  },
  downloading: {
    label: "Downloading (asked for)",
    answer: {
      update: { ...BASE, phase: "downloading", applyRequested: true, latest: LATEST, progress: { done: 19_000_000, total: 47_888_531 } },
      activeWork: null,
    },
  },
  preparing: {
    label: "Unpacking (asked for)",
    answer: { update: { ...BASE, phase: "preparing", applyRequested: true, latest: { ...LATEST, bytes: 0 } }, activeWork: null },
  },
  quiet: {
    label: "Downloading behind the app",
    answer: { update: { ...BASE, phase: "downloading", latest: LATEST, progress: { done: 19_000_000, total: 47_888_531 } }, activeWork: null },
  },
  applying: { label: "Restarting", answer: { update: { ...BASE, phase: "applying", latest: { ...LATEST, bytes: 0 } }, activeWork: null } },
  failed: {
    label: "Taken back",
    answer: {
      update: {
        ...BASE,
        phase: "failed",
        attention: true,
        latest: LATEST,
        error: "the web app did not come up",
        last: { kind: "rolledBack", version: "0.333.0", build: LATEST.build, from: "0.332.0", at: new Date().toISOString(), error: "the web app did not come up" },
      },
      activeWork: { runs: 0, tasks: 0, onBox: 0 },
    },
  },
  needsApp: {
    label: "Needs a newer app",
    answer: { update: { ...BASE, phase: "available", needsApp: true, latest: { ...LATEST, bytes: 0 } }, activeWork: null },
  },
  updated: {
    label: "Just updated",
    answer: {
      update: {
        ...BASE,
        installed: { version: "0.333.0", build: LATEST.build },
        last: { kind: "updated", version: "0.333.0", build: LATEST.build, from: "0.332.0", at: new Date().toISOString() },
      },
      activeWork: null,
    },
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * Answer the update's own requests from `current`. Nothing else of this app's
 * API is let through: a fixture page has no agent computer in its address, and
 * a request from it would be answered for the last one this browser opened.
 */
function useFixtureBackend(current: React.RefObject<LocalUpdateAnswer>, changed: () => void): boolean {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.pathname !== "/api/local/update") return json({ error: "not in this preview" }, method === "GET" ? 404 : 403);
      if (method === "GET") return json(current.current);
      const body = JSON.parse(String(init?.body ?? "{}")) as { action?: string; force?: boolean; automatic?: boolean };
      const now = current.current;
      if (body.action === "automatic") {
        current.current = { ...now, update: { ...now.update, automatic: body.automatic === true } };
      } else if (body.action === "check") {
        await new Promise((resolve) => setTimeout(resolve, 900));
        current.current = { ...now, update: { ...now.update, checkedAt: new Date().toISOString() } };
      } else if (body.action === "apply") {
        const running = Math.max((now.activeWork?.runs ?? 0) + (now.activeWork?.tasks ?? 0), now.activeWork?.onBox ?? 0);
        if (running > 0 && !body.force) return json({ error: "Agents are working.", activeWork: now.activeWork }, 409);
        current.current =
          now.update.phase === "ready"
            ? STATES.applying.answer
            : { ...STATES.downloading.answer, update: { ...STATES.downloading.answer.update, automatic: now.update.automatic } };
      }
      changed();
      return json(current.current);
    };
    setReady(true);
    return () => {
      window.fetch = realFetch;
    };
  }, [current, changed]);
  return ready;
}

export function LocalUpdatePreview() {
  const queryClient = useQueryClient();
  const [locale, setLocale] = React.useState<Locale>("en");
  const [state, setState] = React.useState<keyof typeof STATES>("ready");
  const [dark, setDark] = React.useState(false);
  const current = React.useRef<LocalUpdateAnswer>(STATES.ready.answer);
  const changed = React.useCallback(() => void queryClient.invalidateQueries({ queryKey: ["local-update"] }), [queryClient]);
  const ready = useFixtureBackend(current, changed);

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const pick = (next: keyof typeof STATES) => {
    setState(next);
    current.current = STATES[next].answer;
    try {
      // "Just updated" shows once per build: let it show again here.
      window.localStorage.removeItem("agent-os:update-seen");
    } catch {
      // Nothing to forget.
    }
    changed();
  };

  if (!isLocalEdition()) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        The update only draws in a local edition. Start this preview with RUNTIME_VM_PROVIDER=local.
      </p>
    );
  }
  if (!ready) return null;

  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <div className="min-h-screen bg-background text-foreground">
        <div className="flex flex-wrap items-center gap-3 border-b px-6 py-3 text-xs">
          <label className="flex items-center gap-1.5">
            State
            <select className="rounded border bg-background px-1.5 py-1" value={state} onChange={(event) => pick(event.target.value as keyof typeof STATES)}>
              {Object.entries(STATES).map(([key, value]) => (
                <option key={key} value={key}>{value.label}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            Language
            <select className="rounded border bg-background px-1.5 py-1" value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh-CN">中文</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)} />
            Dark
          </label>
        </div>

        <div className="flex">
          {/* The icon rail, with the update at its foot as in the app. */}
          <SidebarProvider className="min-h-0 w-auto" style={{ "--sidebar-width": "3.25rem" } as React.CSSProperties}>
            <Sidebar collapsible="none" className="h-[calc(100vh-49px)] w-[calc(var(--sidebar-width-icon)+1px)]! border-r">
              <SidebarContent>
                <SidebarMenu className="p-1.5 md:px-0">
                  {[Inbox, Bot, Folder, Settings].map((Icon, index) => (
                    <SidebarMenuItem key={index}>
                      <SidebarMenuButton className="justify-center px-2.5 md:px-2"><Icon className="size-4" /></SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarContent>
              <LocalUpdateRailButton onOpenSettings={() => window.alert("Settings → Overview opens here.")} />
            </Sidebar>
          </SidebarProvider>

          <div className="grid flex-1 gap-8 p-8 @container/agent lg:grid-cols-2">
            <section className="space-y-3">
              <h2 className="text-xs font-medium text-muted-foreground">The rail&apos;s popover (press the button at the foot of the rail)</h2>
              <div className="w-80 rounded-xl border bg-popover p-3.5 shadow-md">
                <PanelAlone />
              </div>
            </section>
            <section className="space-y-3">
              <h2 className="text-xs font-medium text-muted-foreground">Settings → Overview</h2>
              <div className="space-y-4 rounded-xl border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                      Agent OS <span className="font-normal text-muted-foreground">{current.current.update.installed.version}</span>
                    </h3>
                    <LocalUpdateLine />
                  </div>
                  <LocalUpdateCheckButton />
                </div>
                <LocalUpdateDetails />
              </div>
            </section>
          </div>
        </div>
      </div>
    </LocaleProvider>
  );
}

/** The panel as the popover shows it, kept open so every state can be looked at. */
function PanelAlone() {
  const state = useLocalUpdate();
  return (
    <>
      <LocalUpdatePanel state={state} onLater={() => undefined} />
      {state.update.phase === "idle" || state.update.phase === "off" ? (
        <p className="text-xs text-muted-foreground">Nothing to show: the rail has no button in this state.</p>
      ) : null}
    </>
  );
}
