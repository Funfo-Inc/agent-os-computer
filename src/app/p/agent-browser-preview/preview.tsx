"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";

import { BrowserTakeoverDialog } from "@/components/browser/browser-takeover-dialog";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { AGENT_BROWSING_EVENT, announceAgentBrowsing, registerAgentBrowserTab } from "@/components/chat/browser/agent-browsing";
import { ChatBrowserTab } from "@/components/chat/browser/chat-browser-tab";
import { CopilotBrowserTakeoverCard } from "@/components/chat/browser-takeover-card";
import { LocaleProvider } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/locales";

/**
 * The Browser tab of a chat's Files card, with the agent's own browser, live.
 *
 * Development only, and it talks to nothing of ours: every `/api/` request
 * from this page is answered here. The live picture comes from an agent
 * computer named in the address (`?ws=ws://127.0.0.1:<port>/browser/takeover
 * &token=<a watch token for it>&agent=<slug>&thread=<id>`), which is a
 * throwaway one started for the purpose; `&takeover=<a takeover token>` is
 * what the dialog gets (the watch token, when there is none). `?state=asleep`,
 * `no-chat` or `update` answers the tab as the web app would for a sleeping
 * agent computer, a chat nobody has written in, or an agent computer too old
 * for the tab. Without any of those, the tab shows what it shows when the
 * agent computer cannot be reached.
 *
 * Above it, the card an agent posts when a step needs the person
 * (`?card=<the page it asks about>`). The Browser tab here counts as one on
 * screen, so there is no card, as in a chat with the tab beside it; `&notab`
 * makes it the card of a chat with no Browser tab beside it (Take control).
 * "The agent asks for your hands" says what the transcript says then, which
 * brings a chat's Browser tab to the front.
 */
export function AgentBrowserPreview() {
  const [client] = React.useState(() => new QueryClient());
  const [ready, setReady] = React.useState(false);
  const [locale, setLocale] = React.useState<Locale>("en");
  const [width, setWidth] = React.useState(560);
  const [dark, setDark] = React.useState(false);
  const [target, setTarget] = React.useState({ agent: "demo", thread: "chat-1" });
  const [dialog, setDialog] = React.useState(false);
  const [handedBack, setHandedBack] = React.useState("");
  const [card, setCard] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState("");
  const [shown, setShown] = React.useState(0);
  const [asks, setAsks] = React.useState(0);
  const [tabBeside, setTabBeside] = React.useState(true);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ws = params.get("ws");
    const token = params.get("token");
    const real = window.fetch.bind(window);
    /** The listed server "started" 47 minutes before this page opened. */
    const startedAt = Date.now() - 47 * 60_000;
    const stopped = new Set<number>();
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, window.location.href);
      if (path.origin !== window.location.origin || !path.pathname.startsWith("/api/")) return real(input, init);
      const method = (init?.method ?? "GET").toUpperCase();
      if (path.pathname.endsWith("/browser/takeover-token") && method === "POST") {
        const asked = JSON.parse(String(init?.body ?? "{}")) as { intent?: string; wake?: boolean };
        const state = params.get("state");
        // `wake`: "Open the browser" on a sleeping computer wakes it; here it is the agent computer named.
        if (asked.intent === "watch" && state && !(state === "asleep" && asked.wake)) return Response.json({ state });
        if (!ws || !token) return Response.json({ error: "no agent computer was named in this page's address" }, { status: 409 });
        if (asked.intent === "watch") return Response.json({ state: "ready", wsUrl: ws, token });
        return Response.json({ wsUrl: ws, token: params.get("takeover") ?? token });
      }
      if (path.pathname === "/api/local/preview" && method === "GET") {
        // `?program=5599`: a server an agent is running, listed beside the address.
        // Several (`?program=3091,3001,3082`) are servers on the Mac from the
        // agent's folders, and `&mine=3091` says this chat's work started that one.
        const ports = (params.get("program") ?? "").split(",").map(Number).filter((port) => port > 0);
        const onMac = ports.length > 1;
        const programs = ports
          .filter((port) => !stopped.has(port))
          .map((port, index) => ({
            port,
            macPort: port,
            name: onMac ? "next-server (v16.1.6)" : "node",
            command: onMac ? "next-server (v16.1.6)" : "node server.mjs",
            cwd: onMac ? `/Users/me/Dev/site-${index + 1}` : null,
            agentSlug: "demo",
            agentName: "Cody",
            onMac,
            startedAt: startedAt - index * 97 * 60_000,
            threadId: String(port) === params.get("mine") ? (params.get("thread") ?? "chat-1") : null,
          }));
        return Response.json({ supported: true, programs });
      }
      if (path.pathname === "/api/local/preview/stop" && method === "POST") {
        // Nothing is stopped: the row leaves this page's list, as a stopped server's would.
        // `?stop=stuck` answers as a server that would not stop.
        const asked = JSON.parse(String(init?.body ?? "{}")) as { port?: number };
        if (params.get("stop") === "stuck") return Response.json({ stopped: false });
        // What the newest Mac app says of a server macOS keeps running, and of one that came back.
        if (params.get("stop") === "supervised") {
          return Response.json({ stopped: false, supported: true, reason: "supervised", label: "local.agentos.preview.site-3418" });
        }
        if (params.get("stop") === "restarted") return Response.json({ stopped: false, supported: true, reason: "restarted" });
        if (typeof asked.port === "number") stopped.add(asked.port);
        return Response.json({ stopped: true });
      }
      return Response.json({ error: "this page answers nothing else" }, { status: method === "GET" ? 404 : 403 });
    };
    const agent = params.get("agent") ?? "demo";
    setTarget({ agent, thread: params.get("thread") ?? "chat-1" });
    setCard(params.get("card"));
    setReady(true);
    // The tab below is on screen: what the card asks of a chat's Files card.
    setTabBeside(!params.has("notab"));
    const leave = params.has("notab") ? () => undefined : registerAgentBrowserTab(agent, () => true);
    // In a chat the Files card brings its Browser tab forward when it hears this. Here the tab is always in front.
    const heard = () => setShown((n) => n + 1);
    window.addEventListener(AGENT_BROWSING_EVENT, heard);
    return () => {
      window.fetch = real;
      window.removeEventListener(AGENT_BROWSING_EVENT, heard);
      leave();
    };
  }, []);

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  return (
    <LocaleProvider key={locale} initialLocale={locale}>
      <QueryClientProvider client={client}>
        <div className="flex h-svh flex-col gap-3 bg-muted/40 p-4">
          <div className="flex shrink-0 items-center gap-3 text-xs">
            <select value={locale} onChange={(event) => setLocale(event.target.value as Locale)} className="rounded border bg-background px-1 py-0.5">
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh-CN">中文</option>
            </select>
            <select value={width} onChange={(event) => setWidth(Number(event.target.value))} className="rounded border bg-background px-1 py-0.5">
              <option value={560}>560 wide (the tab as it opens)</option>
              <option value={420}>420 wide</option>
              <option value={900}>900 wide</option>
              <option value={1300}>1300 wide</option>
            </select>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)} />
              dark
            </label>
            <button type="button" className="rounded border bg-background px-2 py-0.5" onClick={() => setDialog(true)}>
              Open the Take control dialog
            </button>
            <button
              type="button"
              className="rounded border bg-background px-2 py-0.5"
              onClick={() => {
                announceAgentBrowsing(`takeover:preview-${asks}`);
                setAsks((n) => n + 1);
              }}
            >
              The agent asks for your hands
            </button>
            <span data-handed-back>{handedBack}</span>
          </div>
          <BrowserTakeoverDialog
            agentSlug={target.agent}
            reason="Finish the sign-in, then hand the browser back."
            open={dialog}
            onOpenChange={setDialog}
            onHandedBack={(page) => setHandedBack(`handed back at ${page.url}`)}
          />
          {card !== null ? (
            <div className="shrink-0">
              <ChatComposerContext.Provider
                value={async (text) => {
                  setSent(text);
                }}
              >
                <CopilotBrowserTakeoverCard
                  parameters={{ reason: "Type the code your phone received, then press Continue.", url: card }}
                  result={JSON.stringify({ ok: true, agent_slug: target.agent, url: card })}
                />
              </ChatComposerContext.Provider>
              <div className="text-xs text-muted-foreground" data-card-sent>
                {tabBeside ? "No card: the Browser tab is beside the chat. " : ""}
                {sent ? `next message: ${sent}` : shown ? `the Browser tab was brought to the front (${shown})` : ""}
              </div>
            </div>
          ) : null}
          <aside
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card"
            style={{ width, maxWidth: "100%" }}
          >
            <div className="shrink-0 border-b px-3 py-2 text-sm font-medium">Files · Browser · Terminal</div>
            {ready ? <ChatBrowserTab active agentSlug={target.agent} threadId={target.thread} /> : null}
          </aside>
        </div>
      </QueryClientProvider>
    </LocaleProvider>
  );
}
