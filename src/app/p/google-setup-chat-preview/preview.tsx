"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";

import { MemberOAuthConnectionCard } from "@/components/chat/member-oauth-card";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import type { GoogleOwnAppView } from "@/lib/connections/google-own-app";
import { googleSetupAsk } from "@/lib/connections/google-setup-chat";
import { CONNECTION_LANES } from "@/lib/connections/lanes";
import { LocaleProvider, useT, type Locale } from "@/lib/i18n";

/**
 * The Google Workspace card where its agent can walk the person through
 * setting up the agent computer's own Google Cloud project
 * (docs/integrations/google-own-app.md, "Guided setup in chat"), on made-up
 * data, with no sign-in and no backend:
 *
 * - on the agent's page (the Connections row), which offers "Set it up in
 *   chat" wherever the setup guide shows;
 * - in a chat (the `request_connection` card at its real width), where the
 *   card leads with the client step and a refused save can be handed to the
 *   agent.
 *
 * The states are the three an agent computer can be in: the Mac app with no
 * project (the guide is the card), the cloud with no project (one click
 * through Agent OS's project; the guide opens by choice), and a saved project
 * (no guide, so no offer).
 *
 * The card loads its own status, so its requests are answered here and every
 * other request to this app's API is refused: this page has no agent computer
 * in its address, and nothing on it may reach a real one. A save is refused
 * the way the server would refuse it, which is what "Ask the agent about this"
 * needs to show.
 */

const WORKSPACE = "preview";
const TENANT = "00000000-0000-4000-8000-000000000001";
const AGENT = "google-workspace-sam-preview";
const CALLBACK = "https://www.agent-os.sh/api/gws/oauth/callback";
// The shape of a real client id, with made-up values.
const SAVED = "123456789012-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6.apps.googleusercontent.com";

const STATES = {
  mac: "Mac app, no project yet",
  cloud: "Cloud, no project yet (owner or admin)",
  saved: "A project is saved",
} as const;
type State = keyof typeof STATES;

function status(state: State) {
  const saved = state === "saved";
  const mac = state === "mac";
  const googleApp: GoogleOwnAppView = {
    apps: saved ? [{ clientId: SAVED, name: "Acme Workspace" }] : [],
    clientId: saved ? SAVED : null,
    connectedClientId: null,
    apisOff: [],
    enableUrl: null,
    optional: !mac,
    canChange: true,
    callbackUrl: mac ? null : CALLBACK,
  };
  return {
    status: "disconnected",
    accountEmail: null,
    error: null,
    source: null,
    canManage: true,
    shared: false,
    aiTrainingConfirm: false,
    googleApp,
    granted: null,
  };
}

function json(body: unknown, code = 200): Response {
  return new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } });
}

// What the card is told next: read by the one fetch below.
const shown: { state: State } = { state: "mac" };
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
    // Nothing is saved: a save answers what Google's check answers for keys it does not know.
    if (method !== "GET") return json({ error: "Google does not recognise this client ID and secret pair." }, 400);
    if (url.pathname.endsWith("/admin/tenants")) return json({ tenants: [{ id: TENANT, slug: WORKSPACE }] });
    if (url.pathname.endsWith(`/admin/tenants/${TENANT}/connections/gws`)) return json(status(shown.state));
    return json({ error: "Not available in this preview." }, 404);
  };
}

/** The `request_connection` card's frame (connection-request-card.tsx), around the real card body. */
function ChatCard({ onAskAgent }: { onAskAgent: (message: string) => void }) {
  const t = useT();
  const lane = CONNECTION_LANES.find((item) => item.id === "gws");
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
        <MemberOAuthConnectionCard provider="gws" agentSlug={AGENT} variant="row" surface="chat" onAskAgent={onAskAgent} />
      </div>
    </div>
  );
}

/** What "Set it up in chat" types into the agent's chat, in the page's language. */
function TypedAsk() {
  const t = useT();
  return (
    <p data-preview="typed-ask" className="max-w-prose pt-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Where the card offers Set it up in chat, the button types:</span>{" "}
      {googleSetupAsk(undefined, t)}
    </p>
  );
}

function param<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const value = new URLSearchParams(window.location.search).get(name);
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function GoogleSetupChatPreview(): React.ReactElement | null {
  // Nothing is drawn until the requests are answered here: a card drawn
  // earlier would ask the real backend for its status.
  const [ready, setReady] = React.useState(false);
  const [state, setState] = React.useState<State>("mac");
  const [locale, setLocale] = React.useState<Locale>("en");
  const [dark, setDark] = React.useState(false);
  const [asked, setAsked] = React.useState<string | null>(null);
  React.useEffect(() => {
    installFetch();
    // The address can start the page in a state: ?state=cloud&locale=ja&dark=1
    setState(param("state", Object.keys(STATES) as State[], "mac"));
    setLocale(param("locale", ["en", "ja", "zh-CN"] as const, "en"));
    setDark(new URLSearchParams(window.location.search).get("dark") === "1");
    setReady(true);
  }, []);
  // A new client per state, so each card reads its status again.
  const client = React.useMemo(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state],
  );
  if (!ready) return null;
  shown.state = state;
  const controls = "rounded border bg-background p-2";
  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <div className={dark ? "dark" : ""}>
        <main className="min-h-screen bg-background p-5 text-foreground sm:p-8">
          <div className="flex flex-wrap items-center gap-3 pb-6 text-sm">
            <h1 className="text-lg font-semibold">Google Workspace setup in chat</h1>
            <select
              aria-label="State"
              value={state}
              onChange={(event) => {
                setAsked(null);
                setState(event.target.value as State);
              }}
              className={controls}
            >
              {Object.entries(STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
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
          <QueryClientProvider client={client} key={state}>
            <WorkspaceFetchProvider value={{ workspaceSlug: WORKSPACE }}>
              <div className="grid gap-8">
                <section data-preview="page" className="max-w-2xl">
                  <h2 className="pb-2 text-xs font-medium text-muted-foreground">On the agent&apos;s page (Connections)</h2>
                  <div className="rounded-xl border bg-card p-4">
                    <MemberOAuthConnectionCard provider="gws" agentSlug={AGENT} variant="row" surface="page" />
                  </div>
                  <TypedAsk />
                </section>
                <section data-preview="chat">
                  <h2 className="pb-1 text-xs font-medium text-muted-foreground">In a chat</h2>
                  <ChatCard onAskAgent={setAsked} />
                  {asked ? (
                    <p data-preview="asked" className="max-w-md rounded-lg border bg-muted/40 px-3 py-2 text-xs">
                      <span className="font-medium">Sent to the agent:</span> {asked}
                    </p>
                  ) : null}
                </section>
              </div>
            </WorkspaceFetchProvider>
          </QueryClientProvider>
          <p className="pt-6 text-xs text-muted-foreground">Sample data only. Nothing here is saved, and every save or sign-in is refused.</p>
        </main>
      </div>
    </LocaleProvider>
  );
}
