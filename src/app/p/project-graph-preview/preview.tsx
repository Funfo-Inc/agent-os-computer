"use client";

import * as React from "react";

import { ProjectGraphView } from "@/components/projects/project-graph-view";
import type { ProjectGraphEdge, ProjectGraphNode } from "@/components/projects/types";

/**
 * The real graph view on sample Projects of three sizes, with no agent computer
 * behind it: the view's two requests are answered here, and nothing else in this
 * Project's API is reachable. `?size=small|medium|large`.
 */

type Size = "small" | "medium" | "large";

const SIZES: Record<Size, { folders: number[]; loose: number; tables: [string, string, number][]; links: number }> = {
  small: { folders: [3], loose: 3, tables: [["sales", "売上", 5]], links: 6 },
  medium: { folders: [24, 18, 9], loose: 8, tables: [["sales", "売上", 40], ["leads", "Leads", 12]], links: 60 },
  large: {
    folders: [120, 48, 36, 24, 18, 9, 6, 3],
    loose: 14,
    tables: [["sales", "売上", 400], ["stock", "在庫", 60], ["leads", "Leads", 12]],
    links: 420,
  },
};

const FOLDER_NAMES = ["顧客", "請求書", "月次レポート", "Meeting notes", "Vendors", "Runbooks", "採用", "Legal"];

function fixture(size: Size): { nodes: ProjectGraphNode[]; edges: ProjectGraphEdge[] } {
  const spec = SIZES[size];
  const nodes: ProjectGraphNode[] = [];
  const edges: ProjectGraphEdge[] = [];
  const add = (path: string, title: string, type = "Page", pinned = false) =>
    nodes.push({ path, title, type, ...(pinned ? { pinned: true } : {}) });

  add("pages/intro.md", "このプロジェクトについて", "Page", true);
  add("pages/glossary.md", "用語集", "Page", true);
  add("pages/refund-policy.md", "Refund policy and exceptions", "Policy");
  spec.folders.forEach((count, index) => {
    const name = FOLDER_NAMES[index] ?? `Folder ${index}`;
    add(`pages/t${index}.md`, name);
    for (let item = 0; item < count; item += 1) add(`pages/t${index}/p${item}.md`, `${name} ${item + 1}`);
  });
  for (let item = 0; item < spec.loose; item += 1) add(`pages/note-${item}.md`, `メモ ${item + 1}`);
  for (const [id, title, rows] of spec.tables) {
    add(`~${id}`, title, "Table");
    for (let row = 0; row < rows; row += 1) {
      add(`~${id}/r${row}`, `${title} ${row + 1}`, "Row");
      edges.push({ from: `~${id}/r${row}`, to: `~${id}`, rel: "row" });
    }
  }

  const pages = nodes.filter((node) => !node.path.startsWith("~")).map((node) => node.path);
  // Same links every load, so the layout can be compared between edits.
  let seed = 7;
  const next = (max: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % max;
  };
  for (let link = 0; link < spec.links; link += 1) {
    const from = pages[next(pages.length)]!;
    const to = pages[next(Math.min(30, pages.length))]!;
    if (from !== to) edges.push({ from, to, rel: "link" });
  }
  edges.push({ from: "pages/refund-policy.md", to: `~${spec.tables[0]![0]}`, rel: "embed" });
  return { nodes, edges };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

const projectIdFor = (size: Size) => `project-graph-preview-${size}`;

/** Answers only this preview's own Project id; everything else goes through. */
function installFetch(): void {
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const size = (Object.keys(SIZES) as Size[]).find((candidate) => url.includes(projectIdFor(candidate)));
    if (!size) return original(input, init);
    if (url.includes("/graph")) {
      const { nodes, edges } = fixture(size);
      return json({
        project_id: projectIdFor(size),
        nodes,
        edges,
        truncated: { nodes: false, edges: false },
        totals: { nodes: nodes.length, edges: edges.length },
      });
    }
    const path = decodeURIComponent(url.split("/pages/").slice(1).join("/pages/"));
    return json({
      project_id: projectIdFor(size),
      path,
      type: "Page",
      title: path,
      hash: "preview",
      frontmatter: {},
      body: "このページの冒頭の文章がここに表示されます。The opening of the page shows here, so you can tell what it says before opening it.",
      outgoing: [],
      incoming: [],
    });
  };
}

export function ProjectGraphPreview(): React.ReactElement | null {
  const [size, setSize] = React.useState<Size | null>(null);
  React.useEffect(() => {
    installFetch();
    const asked = new URLSearchParams(window.location.search).get("size");
    setSize(asked === "small" || asked === "large" ? asked : "medium");
  }, []);
  if (!size) return null;
  return (
    <div className="h-svh">
      <ProjectGraphView
        key={size}
        projectId={projectIdFor(size)}
        projectName="営業チームの知識ベース"
        canManage={false}
        onOpenNode={(path) => window.alert(`Open ${path}`)}
        viewToggle={
          <nav className="flex gap-1 text-xs">
            {(Object.keys(SIZES) as Size[]).map((option) => (
              <a key={option} href={`?size=${option}`} className={option === size ? "font-medium underline" : "text-muted-foreground"}>
                {option}
              </a>
            ))}
          </nav>
        }
      />
    </div>
  );
}
