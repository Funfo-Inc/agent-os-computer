"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";

import { MemberOAuthConnectionCard } from "@/components/chat/member-oauth-card";
import { WorkspaceGoogleAppDetail, type WorkspaceGoogleAppView } from "@/components/settings/workspace-google-app";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import type { GoogleOwnAppView } from "@/lib/connections/google-own-app";
import { CONNECTION_LANES } from "@/lib/connections/lanes";
import { LocaleProvider, useT, type Locale } from "@/lib/i18n";

/**
 * A Google agent's sign-in card on made-up data, with no sign-in and no
 * backend: in a chat (the `request_connection` card, at its real width), on
 * the agent's page (narrow and wide) and as the inline reconnect. It holds the
 * states one agent computer rarely has together: no Google Cloud project yet
 * (the setup form, with its optional name), a saved one with no name of its
 * own, a named one, several to choose from, two that would read alike, and a
 * card connected through a project that is saved, or was since removed. The
 * same saved projects are listed as Settings → Keychain lists them.
 *
 * The card loads its own status, so its requests are answered here and every
 * other request to this app's API is refused: this page has no agent computer
 * in its address, and nothing on it may reach a real one.
 */

const WORKSPACE = "preview";
const TENANT = "00000000-0000-4000-8000-000000000001";
const AGENT = "google-workspace-sam-preview";

// The shape of a real client id, with made-up values.
const FIRST = "123456789012-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6.apps.googleusercontent.com";
const SECOND = "987654321098-q7r8s9t0u1v2w3x4y5z6a7b8c9d0e1f2.apps.googleusercontent.com";
// A second client in the first one's project.
const TWIN = "123456789012-z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4.apps.googleusercontent.com";
// A project an agent is still connected through, no longer in Keychain.
const REMOVED = "555555555555-m1n2b3v4c5x6z7l8k9j0h1g2f3d4s5a6.apps.googleusercontent.com";

const STATES = {
  unnamed: "One project, no name",
  named: "One project, named",
  several: "Several projects",
  twins: "Several that read alike",
  connected: "Connected",
  removed: "Connected, project since removed",
  setup: "No project yet (first setup, Mac)",
} as const;
type State = keyof typeof STATES;

/** The saved projects of a state. One with no name answers its client id as its name, as the server does. */
function savedApps(state: State): { clientId: string; name: string }[] {
  if (state === "setup") return [];
  if (state === "named" || state === "connected" || state === "removed") return [{ clientId: FIRST, name: "Acme Workspace" }];
  if (state === "unnamed") return [{ clientId: FIRST, name: FIRST }];
  if (state === "twins") {
    return [
      { clientId: FIRST, name: FIRST },
      { clientId: TWIN, name: TWIN },
      { clientId: SECOND, name: "Acme Workspace" },
      { clientId: REMOVED, name: "Acme Workspace" },
    ];
  }
  return [
    { clientId: FIRST, name: "Acme Workspace" },
    { clientId: SECOND, name: SECOND },
  ];
}

const PROVIDERS = { gws: "Google Workspace", "google-analytics": "Google Analytics & Search Console" } as const;
type Provider = keyof typeof PROVIDERS;

function status(state: State, provider: Provider) {
  const apps = savedApps(state);
  const connected = state === "connected" || state === "removed";
  // The first setup is shown as the Mac app shows it: no project of ours to
  // fall back on, so the card is the guide and its form.
  const mac = state === "setup";
  const googleApp: GoogleOwnAppView = {
    apps,
    clientId: apps[0]?.clientId ?? null,
    connectedClientId: state === "removed" ? REMOVED : connected ? FIRST : null,
    apisOff: [],
    enableUrl: null,
    optional: provider === "gws" && !mac,
    canChange: true,
    callbackUrl: mac ? null : "https://www.agent-os.sh/api/gws/oauth/callback",
    purpose: provider === "gws" ? "workspace" : "analytics",
  };
  return {
    status: connected ? "active" : "disconnected",
    accountEmail: connected ? "sam@example.com" : null,
    error: null,
    source: connected ? "agent" : null,
    canManage: true,
    shared: false,
    aiTrainingConfirm: true,
    googleApp,
    granted: connected && provider === "google-analytics" ? { analytics: true, searchConsole: true } : null,
  };
}

function json(body: unknown, code = 200): Response {
  return new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
}

// What the card is told next: read by the one fetch below.
const shown: { state: State } = { state: "unnamed" };
let fetchInstalled = false;

/** Answers the card's status reads from the made-up data and refuses every other request to this app's API. */
function installFetch(): void {
  if (fetchInstalled) return;
  fetchInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
      return original(input, init);
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET") return json({ error: "This is a preview: nothing is saved or signed in." }, 403);
    if (url.pathname.endsWith("/admin/tenants")) return json({ tenants: [{ id: TENANT, slug: WORKSPACE }] });
    const lane = new RegExp(`/admin/tenants/${TENANT}/connections/(gws|google-analytics)$`).exec(url.pathname);
    if (lane) return json(status(shown.state, lane[1] as Provider));
    return json({ error: "Not available in this preview." }, 404);
  };
}

/** The `request_connection` card's frame (connection-request-card.tsx), around the real card body. */
function ChatCard({ provider }: { provider: Provider }) {
  const t = useT();
  const lane = CONNECTION_LANES.find((item) => item.id === provider);
  if (!lane) return null;
  return (
    <div className="my-2 max-w-md overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex items-center gap-2.5 border-b bg-muted/40 px-3 py-2">
        <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-background">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {lane.logo ? <img src={lane.logo} alt="" className="size-5 object-contain" /> : null}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">{t(lane.brand)}</div>
          {lane.subtitle ? (
            <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">{t(lane.subtitle)}</div>
          ) : null}
        </div>
      </div>
      <div className="space-y-2 px-3 py-2.5">
        <MemberOAuthConnectionCard provider={provider} agentSlug={AGENT} variant="row" surface="chat" />
      </div>
    </div>
  );
}

/** Settings → Keychain → Google Cloud projects, over the same saved projects. Nothing it offers is carried out. */
function KeychainSection({ state }: { state: State }) {
  const apps = savedApps(state).map((app, index) => ({
    ...app,
    savedAt: "2026-11-25T03:00:00.000Z",
    savedByEmail: "owner@example.com",
    connectedAgents: index === 0 ? 2 : 0,
  }));
  const view: WorkspaceGoogleAppView = {
    apps,
    clientId: apps[0]?.clientId ?? null,
    savedAt: apps[0]?.savedAt ?? null,
    savedByEmail: apps[0]?.savedByEmail ?? null,
    connectedAgents: apps[0]?.connectedAgents ?? 0,
    optional: state !== "setup",
    callbackUrl: state === "setup" ? null : "https://www.agent-os.sh/api/gws/oauth/callback",
  };
  const refuse = async () => false;
  return (
    <div className="rounded-xl border bg-card p-4">
      <WorkspaceGoogleAppDetail
        canEdit
        app={{ view, loading: false, busy: false, error: null, notice: null, save: refuse, remove: refuse, update: refuse }}
      />
    </div>
  );
}

function param<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const value = new URLSearchParams(window.location.search).get(name);
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function GoogleCardPreview(): React.ReactElement | null {
  // Nothing is drawn until the requests are answered here: a card drawn
  // earlier would ask the real backend for its status.
  const [ready, setReady] = React.useState(false);
  const [state, setState] = React.useState<State>("unnamed");
  const [provider, setProvider] = React.useState<Provider>("gws");
  const [locale, setLocale] = React.useState<Locale>("en");
  const [dark, setDark] = React.useState(false);
  React.useEffect(() => {
    installFetch();
    // The address can start the page in a state: ?state=named&provider=gws&locale=ja&dark=1
    setState(param("state", Object.keys(STATES) as State[], "unnamed"));
    setProvider(param("provider", Object.keys(PROVIDERS) as Provider[], "gws"));
    setLocale(param("locale", ["en", "ja", "zh-CN"] as const, "en"));
    setDark(new URLSearchParams(window.location.search).get("dark") === "1");
    setReady(true);
  }, []);
  // Dark goes on <html>, as in the app (docs/dark-mode.md): the picker's list
  // opens in a layer outside this page's own elements, and a class on a
  // wrapper here would leave that list light.
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  // A new client per state, so each card reads its status again.
  const client = React.useMemo(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, provider],
  );
  if (!ready) return null;
  shown.state = state;
  const controls = "rounded border bg-background p-2";
  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <main className="min-h-screen bg-background p-5 text-foreground sm:p-8">
        <div className="flex flex-wrap items-center gap-3 pb-6 text-sm">
          <h1 className="text-lg font-semibold">Google card preview</h1>
          <select aria-label="State" value={state} onChange={(event) => setState(event.target.value as State)} className={controls}>
            {Object.entries(STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select aria-label="Agent" value={provider} onChange={(event) => setProvider(event.target.value as Provider)} className={controls}>
            {Object.entries(PROVIDERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select aria-label="Language" value={locale} onChange={(event) => setLocale(event.target.value as Locale)} className={controls}>
            <option value="en">English</option>
            <option value="ja">日本語</option>
            <option value="zh-CN">中文</option>
          </select>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)} />
            Dark
          </label>
        </div>
        <QueryClientProvider client={client} key={`${state}:${provider}`}>
          <WorkspaceFetchProvider value={{ workspaceSlug: WORKSPACE }}>
            <div className="grid gap-8">
              <section data-preview="chat">
                <h2 className="pb-1 text-xs font-medium text-muted-foreground">In a chat</h2>
                <ChatCard provider={provider} />
              </section>
              <section data-preview="page-narrow" className="max-w-md">
                <h2 className="pb-2 text-xs font-medium text-muted-foreground">On the agent&apos;s page, narrow</h2>
                <MemberOAuthConnectionCard provider={provider} agentSlug={AGENT} variant="section" />
              </section>
              <section data-preview="page-wide" className="max-w-4xl">
                <h2 className="pb-2 text-xs font-medium text-muted-foreground">On the agent&apos;s page, wide</h2>
                <MemberOAuthConnectionCard provider={provider} agentSlug={AGENT} variant="section" />
              </section>
              <section data-preview="reconnect" className="max-w-md">
                <h2 className="pb-2 text-xs font-medium text-muted-foreground">Inline reconnect</h2>
                <MemberOAuthConnectionCard provider={provider} agentSlug={AGENT} variant="reconnect" />
              </section>
              <section data-preview="keychain" className="max-w-2xl">
                <h2 className="pb-2 text-xs font-medium text-muted-foreground">In Settings → Keychain</h2>
                <KeychainSection state={state} />
              </section>
            </div>
          </WorkspaceFetchProvider>
        </QueryClientProvider>
        <p className="pt-6 text-xs text-muted-foreground">Sample data only. Nothing here is saved, and the sign-in buttons are refused.</p>
      </main>
    </LocaleProvider>
  );
}
