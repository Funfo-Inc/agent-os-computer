"use client";

import * as React from "react";

import { OrgChartCanvas } from "@/components/agents/canvas/org-chart-canvas";
import type { WorkspaceMember } from "@/components/agents/canvas/use-workspace-members";
import type { Agent } from "@/components/shell/types";
import type { AgentLinks } from "@/lib/agents/agent-links";
import { LocaleProvider } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/locales";

// The HQ org chart with a made-up team, for checking its layout without an
// agent computer. Query string:
//   ?n=10        how many agents the first person has (default 10)
//   ?team=4      how many other people there are, each with a few agents
//   ?shared      one agent is shared with the second person, and one is public
//   ?busy        a few agents are working
//   ?links       agents show the channels and connections they have
//   ?lang=en     en | ja | zh-CN (default ja)
// The order you drag cards into is kept in this tab only.

const ORDER_KEY = "hq-chart-preview-order";

const SPECIALISTS: Array<[template: string, name: string]> = [
  ["agent-manager", "エージェントマネージャー"],
  ["ai-visibility", "AI検索分析 Ivy"],
  ["claude-code", "Claude Code Cody"],
  ["codex", "Codex Ada"],
  ["facebook", "Facebook Fiona"],
  ["google-analytics", "Google アナリティクス ＆ Search Console Ana"],
  ["landing-page", "ランディングページ Lea"],
  ["project-manager", "プロジェクトマネージャー"],
  ["sns-mira", "SNS Mira"],
  ["x", "X Xavi"],
  ["browser", "Browser Ben"],
  ["lark", "Lark Leo"],
  ["line", "LINE りん"],
  ["google-workspace", "Google Workspace Sam"],
  ["meeting-minutes", "議事録 Emma"],
  ["voice", "Voice Kai"],
];
const PEOPLE = ["Wei", "Mika", "Sawa", "Molly", "Ken", "Yui", "Aoi", "Ren"];

function agent(owner: string, index: number, over: Partial<Agent> = {}): Agent {
  const [template, name] = SPECIALISTS[index % SPECIALISTS.length]!;
  const round = Math.floor(index / SPECIALISTS.length);
  const id = `${template}${round > 0 ? `-${round + 1}` : ""}-${owner}`;
  return {
    id,
    templateId: template,
    name: round > 0 ? `${name} ${round + 1}` : name,
    handle: `@${id}`,
    ownerUserId: owner,
    status: "running",
    runVisibility: "private",
    resumeLatencyMs: 0,
    storageUsedGb: 0,
    storageCapGb: 0,
    burnPerHour: 0,
    costPerRun: 0,
    llmProvider: "",
    channels: [],
    skills: 0,
    ...over,
  };
}

function person(index: number): WorkspaceMember {
  const name = PEOPLE[index % PEOPLE.length]!;
  return {
    userId: index === 0 ? "c639fcc9" : `${name.toLowerCase()}${index}`,
    name,
    avatarUrl: null,
    role: index === 0 ? "owner" : "member",
    email: null,
    joinedAt: null,
  };
}

function team(search: URLSearchParams) {
  const count = Math.max(0, Number(search.get("n") ?? 10));
  const others = Math.max(search.has("shared") ? 1 : 0, Number(search.get("team") ?? 0));
  const members = Array.from({ length: 1 + others }, (_, i) => person(i));
  const agents: Agent[] = [
    agent("administrator", 0, { id: "administrator", handle: "@administrator", name: "管理者" }),
  ];
  members.forEach((member, m) => {
    // Other people get 0 to 7 agents, so lanes of every shape show up.
    const own = m === 0 ? count : [2, 5, 0, 3, 7, 1, 4][(m - 1) % 7]!;
    for (let i = 0; i < own; i += 1) agents.push(agent(member.userId, i));
  });
  const mine = agents.filter((a) => a.ownerUserId === members[0]!.userId);
  const grants: Record<string, string[]> = {};
  const recent: Record<string, string[]> = {};
  if (search.has("shared") && mine.length > 2) {
    grants[mine[2]!.id] = [members[1]!.userId];
    mine[1]!.runVisibility = "public";
    recent[mine[1]!.id] = members.slice(1, 4).map((m) => m.userId);
  }
  const running: Record<string, "running" | "queued"> = {};
  if (search.has("busy")) {
    if (mine[2]) running[mine[2].id] = "running";
    if (mine[5]) running[mine[5].id] = "queued";
  }
  const links: Record<string, AgentLinks> = {};
  if (search.has("links")) {
    // What each specialist would plausibly be plugged into, by template.
    const byTemplate: Record<string, AgentLinks> = {
      lark: { channels: [{ platform: "lark", state: "ok" }], connections: [] },
      line: { channels: [{ platform: "line", state: "ok" }], connections: [] },
      "google-workspace": {
        channels: [{ platform: "slack", state: "ok" }],
        connections: [{ kind: "lane", id: "gws", state: "ok" }],
      },
      "claude-code": {
        channels: [],
        connections: [{ kind: "lane", id: "github", state: "ok" }, { kind: "lane", id: "claude-code", state: "ok" }],
      },
      "google-analytics": {
        channels: [],
        connections: [{ kind: "lane", id: "google-analytics", state: "attention" }],
      },
      "agent-manager": {
        channels: [{ platform: "lark", state: "ok" }, { platform: "line", state: "attention" }],
        connections: [
          { kind: "lane", id: "gws", state: "ok" },
          { kind: "lane", id: "gbp", state: "ok" },
          { kind: "lane", id: "freee", state: "ok" },
          { kind: "mcp", id: "linear", name: "Linear", state: "ok" },
          { kind: "lane", id: "github", state: "ok" },
        ],
      },
    };
    for (const a of agents) {
      const found = a.templateId ? byTemplate[a.templateId] : undefined;
      if (found) links[a.id] = found;
    }
  }
  return { members, agents, grants, recent, running, links };
}

/** Keep the dragged order in this tab, and let no other request leave the page. */
function useFixtureFetch(): boolean {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, location.origin).pathname;
      if (path === "/api/agents/canvas-layout") {
        if (init?.method === "PUT") sessionStorage.setItem(ORDER_KEY, String(init.body));
        return Promise.resolve(
          Response.json(JSON.parse(sessionStorage.getItem(ORDER_KEY) || '{"offsets":{}}')),
        );
      }
      // A fixture has no agent computer in its address: anything else would be
      // answered for the signed-in browser's last one.
      if (path.startsWith("/api/")) {
        return Promise.resolve(Response.json({ error: "fixture" }, { status: 403 }));
      }
      return original(input, init);
    };
    setReady(true);
    return () => {
      window.fetch = original;
    };
  }, []);
  return ready;
}

export function HqChartPreview() {
  const ready = useFixtureFetch();
  const [search, setSearch] = React.useState<URLSearchParams | null>(null);
  const [action, setAction] = React.useState("");
  React.useEffect(() => setSearch(new URLSearchParams(location.search)), []);
  const data = React.useMemo(() => (search ? team(search) : null), [search]);
  const locale = (search?.get("lang") ?? "ja") as Locale;
  if (!ready || !data) return null;
  return (
    <LocaleProvider initialLocale={locale}>
      <main className="flex h-dvh flex-col bg-background p-3 md:p-4">
        <style>{`nextjs-portal,.tsqd-open-btn-container {display:none!important}`}</style>
        <header className="mb-4 text-sm font-medium">エージェント本部</header>
        <div className="relative min-h-0 flex-1 overflow-hidden md:rounded-2xl md:border">
          <OrgChartCanvas
            agents={data.agents}
            members={data.members}
            grantedUsersBySlug={data.grants}
            recentUsersBySlug={data.recent}
            activeRunsBySlug={data.running}
            activeRunsState="ready"
            linksBySlug={data.links}
            callerUserId={data.members[0]!.userId}
            onOpenAgent={(id) => setAction(`Chat · ${id}`)}
            onOpenAgentPage={(id) => setAction(`Profile · ${id}`)}
          />
        </div>
        {action ? (
          <button
            type="button"
            onClick={() => setAction("")}
            className="fixed left-1/2 top-4 z-30 -translate-x-1/2 rounded-lg border bg-card px-3 py-2 text-xs shadow-sm"
          >
            {action} ×
          </button>
        ) : null}
      </main>
    </LocaleProvider>
  );
}
