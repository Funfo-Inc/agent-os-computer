"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { IntegrationsPage } from "@/components/integrations/integrations-page";
import { SpecialistUpdateQueueProvider } from "@/components/integrations/specialist-update-queue";
import type { RuntimeAgentRow, RuntimeAgentsResponse } from "@/components/shell/types";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

// Design preview for the Talent pool's update list: the real page over a
// made-up agent computer. Every request the page makes for it is answered
// here, in the tab — nothing reaches a server, so Update can be pressed.
//
//   Lark    two versions behind       → "Show more" lists both
//   LINE    one behind, prompt edited → the "you edited…" line
//   Browser one behind, update fails  → the reason and Retry
//
// "Leave the page" unmounts the page while the update line, which lives above
// it as in the app, keeps going; coming back shows where it got to.

const WORKSPACE = "talent-updates-preview";
const API = `/api/w/${WORKSPACE}`;
const UPDATE_MS = 2200;
const FAILS = "browser";

type Team = Record<string, string>;
const START: Team = {
  freee: "1.6.0",
  lark: "1.6.0",
  line: "1.4.0",
  browser: "1.17.0",
  gws: "1.6.0",
  zapier: "1.2.0",
};

function agentRows(team: Team): RuntimeAgentRow[] {
  return Object.entries(team).map(([slug, version]) => ({
    id: `preview-${slug}`,
    slug: `${slug}-1a2b3c4d`,
    name: getSpecialistTemplate(slug)?.copy.en.name ?? slug,
    status: "active",
    is_owner: true,
    template_id: slug,
    template_version: version,
  }));
}

function agentsResponse(team: Team): RuntimeAgentsResponse {
  const slugs = Object.keys(team).map((slug) => `${slug}-1a2b3c4d`);
  return {
    agents: agentRows(team),
    runtime: { ok: true, error: null, asleep: false, slugs, mountedSlugs: slugs, mismatches: { onlyInSupabase: [], onlyInRuntime: [] } },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Answer the page's own requests from `team`; everything else goes to the network untouched. */
function useFixtureBackend(team: React.RefObject<Team>): boolean {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
      if (!url.pathname.startsWith(`${API}/`)) return realFetch(input, init);
      const path = url.pathname.slice(API.length);
      const method = (init?.method ?? "GET").toUpperCase();
      if (path === "/agents") return json(agentsResponse(team.current));
      if (path === "/agents/specialists/updates") {
        return json({
          ok: true,
          specialists: Object.keys(team.current).map((slug) => ({
            agentSlug: `${slug}-1a2b3c4d`,
            toolsAdded: [],
            toolsRemoved: [],
            skillsAdded: [],
            skillsRemoved: [],
            userCustomized: slug === "line" ? ["instructions"] : [],
          })),
        });
      }
      const update = /^\/agents\/specialists\/([^/]+)\/(apply|reinstall)$/.exec(path);
      if (update && method === "POST") {
        const slug = update[1];
        await new Promise((resolve) => setTimeout(resolve, UPDATE_MS));
        if (slug === FAILS) return json({ error: "the agent computer is asleep — wake it and try again" }, 502);
        const toVersion = getSpecialistTemplate(slug)?.version ?? "0.0.0";
        team.current = { ...team.current, [slug]: toVersion };
        return json({ ok: true, toVersion });
      }
      if (path.startsWith("/integrations/runtime-tools")) return json({ tools: [], probe: { ok: true, error: null } });
      return json({ error: "not part of this preview" }, 404);
    };
    setReady(true);
    return () => {
      window.fetch = realFetch;
    };
  }, [team]);
  return ready;
}

export function TalentUpdatesPreview() {
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [narrow, setNarrow] = React.useState(false);
  const [dark, setDark] = React.useState(false);
  const [run, setRun] = React.useState(0);
  const [away, setAway] = React.useState(false);
  const team = React.useRef<Team>({ ...START });
  const queryClient = useQueryClient();
  const ready = useFixtureBackend(team);

  const reset = () => {
    team.current = { ...START };
    queryClient.setQueryData(chatKeys.runtimeAgents(WORKSPACE), agentsResponse(team.current));
    // A new key remounts the page and the update line above it, which drops
    // the finished rows they were keeping.
    setRun((value) => value + 1);
    setAway(false);
  };

  const controls = "inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <main className={`${dark ? "dark " : ""}min-h-screen bg-background px-4 py-10 text-foreground sm:px-8`}>
      <div className="mx-auto max-w-6xl">
        <div className="mb-7 flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Agent OS · Design preview</p>
            <h1 className="text-xl font-medium tracking-tight">Talent pool updates</h1>
            <p className="mt-2 max-w-lg text-sm text-muted-foreground">Three of your specialists have a newer version. Lark is two versions behind, LINE has an edited prompt, and Browser&apos;s update fails.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Preview language" className={controls} value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              <option value="en">English</option><option value="ja">日本語</option><option value="zh-CN">简体中文</option>
            </select>
            <button data-control="narrow" className={controls} aria-pressed={narrow} onClick={() => setNarrow((value) => !value)}>Narrow view</button>
            <button data-control="dark" className={controls} aria-pressed={dark} onClick={() => setDark((value) => !value)}>Dark mode</button>
            <button data-control="away" className={controls} aria-pressed={away} onClick={() => setAway((value) => !value)}>{away ? "Come back" : "Leave the page"}</button>
            <button data-control="reset" className={controls} onClick={reset}>Start over</button>
          </div>
        </div>
        {ready ? (
          <LocaleProvider key={locale} initialLocale={locale}>
            <WorkspaceFetchProvider value={{ workspaceSlug: WORKSPACE }}>
              <SpecialistUpdateQueueProvider key={run}>
                <div className={`mx-auto flex h-[820px] flex-col overflow-hidden rounded-2xl border bg-background ${narrow ? "max-w-[390px]" : "w-full"}`}>
                  {away ? (
                    <div role="status" className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
                      Another page of the app. Updates asked for in the Talent pool keep running.
                    </div>
                  ) : (
                    <IntegrationsPage />
                  )}
                </div>
              </SpecialistUpdateQueueProvider>
            </WorkspaceFetchProvider>
          </LocaleProvider>
        ) : null}
        <p className="mt-4 text-xs text-muted-foreground">Sample data only. Updates here take about two seconds and change nothing outside this tab.</p>
      </div>
    </main>
  );
}
