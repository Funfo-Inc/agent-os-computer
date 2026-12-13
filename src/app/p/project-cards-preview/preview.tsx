"use client";

import * as React from "react";

import { ProjectNavRow } from "@/components/projects/project-sidebar-nav";
import { ProjectCard, projectGrid } from "@/components/projects/projects-home";
import type { ProjectSummary } from "@/components/projects/types";
import { LocaleProvider, type Locale } from "@/lib/i18n";

/**
 * The All projects cards and their sidebar rows on made-up projects, with no
 * sign-in and no backend. It holds the states one person's real list rarely
 * has together: a project they don't own, an archived one, a long name, no
 * description, no icon, no agents, more agents than the card draws, more than
 * its hover list names, an agent this person can't see.
 *
 * Add members opens the real picker on made-up people: its requests are
 * answered here, and picking someone saves nothing. The picker's agents and
 * its row to Settings → Members both need an agent computer in the address,
 * so neither shows on this page.
 */

const NAMES = new Map([
  ["receptionist-c639fcc9", "受付 Rosa"],
  ["project-manager-c639fcc9", "プロジェクトマネージャー"],
  ["linkedin-c639fcc9", "LinkedIn Lena"],
  ["note-c639fcc9", "note Nao"],
  ["x-xavi-c639fcc9", "X Xavi"],
  ["youtube-yara-c639fcc9", "YouTube Yara"],
  ["image-maker-c639fcc9", "Image Maker with a name long enough to be cut off"],
  ["sales-analyst-c639fcc9", "Sales Analyst"],
  ["researcher-c639fcc9", "Researcher"],
]);

const ME = "preview-user-me";

const PEOPLE = [
  { userId: ME, name: "You", email: "you@example.com", avatarUrl: null },
  { userId: "preview-user-2", name: "Aya Tanaka", email: "aya@example.com", avatarUrl: null },
  { userId: "preview-user-3", name: "Ken Sato", email: "ken@example.com", avatarUrl: null },
  { userId: "preview-user-4", name: null, email: "no.name.yet@example.com", avatarUrl: null },
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

let fetchInstalled = false;

/**
 * Answers the member picker's requests from the made-up data above and
 * refuses every other request to this app's API.
 *
 * Nothing may get through: this page has no agent computer in its address, so
 * the server would answer for whichever one the signed-in browser used last,
 * and the picker would list that computer's real people, one click from
 * adding them to a project that doesn't exist.
 */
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
    if (method !== "GET") return json({ error: "This is a preview: nothing is saved." }, 403);
    const roster = /^\/api\/projects\/([^/]+)\/members$/.exec(url.pathname);
    if (roster) {
      const found = PROJECTS.find((item) => item.id === roster[1]);
      const member = (kind: "user" | "agent", key: string) => ({
        id: `${roster[1]}:${key}`,
        project_id: roster[1],
        tenant_id: "preview",
        member_kind: kind,
        user_id: kind === "user" ? key : null,
        agent_slug: kind === "agent" ? key : null,
        role: kind === "user" ? "owner" : "viewer",
        member_key: key,
        created_at: "2026-11-04T03:00:00.000Z",
        label: kind === "user" ? "You" : (NAMES.get(key) ?? key),
      });
      return json({
        members: [member("user", ME), ...(found?.agent_slugs ?? []).map((slug) => member("agent", slug))],
      });
    }
    if (url.pathname === "/api/agents/access/members") return json({ members: PEOPLE });
    return json({ error: "Not available in this preview." }, 404);
  };
}

function project(index: number, over: Partial<ProjectSummary>): ProjectSummary {
  return {
    id: `00000000-0000-4000-8000-00000000000${index}`,
    tenant_id: "preview",
    name: "Project",
    description: null,
    color: null,
    icon: null,
    always_on: false,
    archived_at: null,
    created_by: "preview",
    created_at: "2026-11-04T03:00:00.000Z",
    updated_at: "2026-11-04T03:00:00.000Z",
    member_count: 1,
    agent_count: 0,
    agent_slugs: [],
    role: "owner",
    ticket_count: 0,
    is_mine: true,
    ...over,
  };
}

const PROJECTS: ProjectSummary[] = [
  project(1, {
    name: "受付 · 受付 Rosa",
    icon: "📞",
    description: "受付 Rosa への電話の伝言と対応依頼、そして通話中に参照する受付ガイドです。",
    member_count: 2,
    agent_count: 1,
    agent_slugs: ["receptionist-c639fcc9"],
  }),
  project(2, {
    name: "Social Media Content",
    icon: "📝",
    description: "Plan, draft, review, and coordinate content across note, LinkedIn, and X.",
    member_count: 7,
    agent_count: 6,
    agent_slugs: [
      "project-manager-c639fcc9",
      "linkedin-c639fcc9",
      "note-c639fcc9",
      "x-xavi-c639fcc9",
      "youtube-yara-c639fcc9",
      "image-maker-c639fcc9",
    ],
    ticket_count: 12,
  }),
  project(3, {
    name: "2026年度 第4四半期 営業パイプラインと見込み客フォローアップの管理",
    icon: "📈",
    description: "A project someone else owns, with a name long enough to wrap onto a second line.",
    member_count: 9,
    agent_count: 2,
    agent_slugs: ["sales-analyst-c639fcc9", "someone-elses-private-agent-4f1a22b7"],
    ticket_count: 1,
    role: "viewer",
    is_mine: false,
  }),
  project(4, {
    name: "Hiring",
    description: "No icon chosen, and you can edit it but don't own it.",
    member_count: 3,
    role: "contributor",
    is_mine: false,
  }),
  project(5, { name: "Just me, nothing else", icon: "🗒️" }),
  project(6, {
    name: "Last year's launch",
    icon: "🚀",
    description: "Archived, and shared with you to read.",
    archived_at: "2026-10-01T00:00:00.000Z",
    member_count: 14,
    agent_count: 11,
    agent_slugs: [
      "project-manager-c639fcc9",
      "researcher-c639fcc9",
      "sales-analyst-c639fcc9",
      "linkedin-c639fcc9",
      "note-c639fcc9",
      "x-xavi-c639fcc9",
      "youtube-yara-c639fcc9",
      "image-maker-c639fcc9",
    ],
    role: "viewer",
    is_mine: false,
  }),
];

export function ProjectCardsPreview(): React.ReactElement | null {
  // Nothing is drawn until the requests are answered here: a card drawn
  // earlier could open its picker onto the real backend.
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    installFetch();
    setReady(true);
  }, []);
  const [locale, setLocale] = React.useState<Locale>("en");
  const [dark, setDark] = React.useState(false);
  const [count, setCount] = React.useState(PROJECTS.length);
  const shown = PROJECTS.slice(0, count);
  if (!ready) return null;
  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <div className={dark ? "dark" : ""}>
        <main className="min-h-screen bg-background p-5 text-foreground sm:p-8">
          <div className="flex flex-wrap items-center gap-3 pb-6 text-sm">
            <h1 className="text-lg font-semibold">Project cards preview</h1>
            <select
              aria-label="Language"
              value={locale}
              onChange={(event) => setLocale(event.target.value as Locale)}
              className="rounded border bg-background p-2"
            >
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh-CN">中文</option>
            </select>
            <select
              aria-label="Projects"
              value={count}
              onChange={(event) => setCount(Number(event.target.value))}
              className="rounded border bg-background p-2"
            >
              {PROJECTS.map((_, index) => (
                <option key={index} value={index + 1}>{index + 1}</option>
              ))}
            </select>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)} />
              Dark
            </label>
          </div>
          <div className="flex flex-col gap-6 md:flex-row">
            <div className="w-[220px] shrink-0 space-y-0.5 rounded-lg border bg-sidebar px-3 py-3 text-sidebar-foreground">
              {shown.map((item) => (
                <ProjectNavRow key={item.id} project={item} onOpen={() => window.alert(`Open ${item.name}`)} />
              ))}
            </div>
            <div className="@container/agent min-w-0 flex-1">
              <div className={projectGrid(shown.length)}>
                {shown.map((item) => (
                  <ProjectCard
                    key={item.id}
                    project={item}
                    agentNames={NAMES}
                    onOpen={() => window.alert(`Open ${item.name}`)}
                  />
                ))}
              </div>
            </div>
          </div>
        </main>
      </div>
    </LocaleProvider>
  );
}
