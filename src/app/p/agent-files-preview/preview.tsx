"use client";

import * as React from "react";
import { Download, FolderOpen } from "lucide-react";
import { AuditFileGroups } from "@/components/audit/audit-workspace-page";
import { FileBrowser } from "@/components/files/file-browser";
import { FileViewerCore } from "@/components/workspace-preview/file-viewer-core";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { LocaleProvider } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/locales";
import type {
  BrowserEntry,
  BrowseRequest,
  BrowseResult,
  FileAgent,
} from "@/lib/files/browser-types";
import type { WorkspaceMember } from "@/components/agents/canvas/use-workspace-members";

const agents: FileAgent[] = [
  {
    id: "research",
    slug: "exa-research-demo",
    name: "Deep Research Noa",
    ownerUserId: "wei",
    canRun: true,
  },
  {
    id: "image",
    slug: "image-gen-demo",
    name: "Image Iris",
    ownerUserId: "wei",
    canRun: true,
  },
  {
    id: "code",
    slug: "claude-code-demo",
    name: "Claude Code Cody",
    ownerUserId: "kirk",
    canRun: true,
  },
  {
    id: "manager",
    slug: "assistant-demo",
    name: "Agent Manager",
    ownerUserId: "kirk",
    canRun: false,
  },
];
const members: WorkspaceMember[] = ["wei", "kirk"].map((userId) => ({
  userId,
  name: userId === "wei" ? "Wei" : "Kirk",
  email: null,
  avatarUrl: null,
  role: "member",
  joinedAt: null,
}));
const basePath = "users/me/workspace";
const content =
  "# Autumn market research\n\nA working brief for the October launch.\n\n## Findings\n\n- Customers prefer a short introduction followed by examples.\n- Weekly reports are the most frequently requested output.\n- The new onboarding flow makes the next action clear.\n\n## Next steps\n\nReview the campaign draft with the team and publish the approved assets.";
const entries: BrowserEntry[] = [
  {
    agentSlug: agents[0]!.slug,
    path: `${basePath}/market-research.md`,
    name: "market-research.md",
    type: "file",
    area: "personal",
    size: 2450,
    modifiedAt: "2026-10-26T11:42:00Z",
  },
  {
    agentSlug: agents[0]!.slug,
    path: `${basePath}/October`,
    name: "October",
    type: "directory",
    area: "personal",
    size: null,
    modifiedAt: "2026-10-26T10:00:00Z",
  },
  {
    agentSlug: agents[0]!.slug,
    path: `${basePath}/October/launch-brief.md`,
    name: "launch-brief.md",
    type: "file",
    area: "personal",
    size: 4820,
    modifiedAt: "2026-10-26T10:00:00Z",
  },
  {
    agentSlug: agents[1]!.slug,
    path: `${basePath}/campaign-notes.md`,
    name: "campaign-notes.md",
    type: "file",
    area: "personal",
    size: 1024,
    modifiedAt: "2026-10-26T08:00:00Z",
  },
  {
    agentSlug: agents[2]!.slug,
    path: `${basePath}/release-notes.md`,
    name: "release-notes.md",
    type: "file",
    area: "personal",
    size: 840,
    modifiedAt: "2026-10-25T08:00:00Z",
  },
];

async function load(request: BrowseRequest): Promise<BrowseResult> {
  let result = entries.filter((e) =>
    !request.location
      ? e.type === "file"
      : e.agentSlug === request.location.agent &&
        e.path.slice(0, e.path.lastIndexOf("/")) === request.location.path,
  );
  if (request.location?.path === "")
    result = [
      {
        agentSlug: request.location.agent,
        path: basePath,
        name: "workspace",
        type: "directory",
        area: "personal",
        rootLabel: "personal",
        size: null,
        modifiedAt: null,
      },
    ];
  result = result.filter((e) => e.name.includes(request.query));
  result.sort(
    (a, b) =>
      Number(b.type === "directory") - Number(a.type === "directory") ||
      (request.sort === "name"
        ? a.name.localeCompare(b.name)
        : request.sort === "size"
          ? (b.size ?? 0) - (a.size ?? 0)
          : (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "")),
  );
  return {
    entries: result,
    total: result.length,
    nextOffset: null,
    partial: false,
    checkedAt: "2026-10-26T12:00:00Z",
  };
}

export function AgentFilesPreview() {
  const [locale, setLocale] = React.useState<Locale>("en");
  const [view, setView] = React.useState("files");
  const [open, setOpen] = React.useState(false);
  const [initialAgent, setInitialAgent] = React.useState<string>();
  const [blob, setBlob] = React.useState("");
  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("lang") === "ja" || q.get("lang") === "zh-CN")
      setLocale(q.get("lang") as Locale);
    document.documentElement.classList.toggle(
      "dark",
      q.get("theme") === "dark",
    );
    if (q.get("view") === "audit") setView("audit");
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/markdown" }),
    );
    setBlob(url);
    return () => URL.revokeObjectURL(url);
  }, []);
  const browser = (agent?: string) => (
    <FileBrowser
      key={agent ?? "recent"}
      agents={agents.filter((a) => a.canRun)}
      callerUserId="wei"
      initialAgentSlug={agent}
      queryScope="files-design-fixture"
      load={load}
      renderPreview={(file) => (
        <FileViewerCore
          name={file.name}
          path={file.path}
          content={content}
          inlineUrl={blob}
          downloadUrl={blob}
        />
      )}
      renderActions={(file) => (
        <Button
          size="icon-sm"
          variant="ghost"
          nativeButton={false}
          render={
            <a href={blob} download={file.name} aria-label="Download sample" />
          }
        >
          <Download className="size-3.5" />
        </Button>
      )}
    />
  );
  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <main className="min-h-dvh bg-background p-3 sm:p-6">
        <div className="mx-auto max-w-[1400px]">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <span className="mr-auto text-xs text-muted-foreground">
              Development preview · Sample files and sizes
            </span>
            <select
              aria-label="Language"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="rounded border bg-background px-2 py-1 text-xs"
            >
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh-CN">简体中文</option>
            </select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setView(view === "files" ? "audit" : "files")}
            >
              {view === "files" ? "Audit view" : "Personal files"}
            </Button>
          </div>
          {view === "files" ? (
            <>
              <div className="mb-5 flex w-fit items-center gap-4 rounded-xl border bg-card px-5 py-4 shadow-sm">
                <div>
                  <p className="font-medium">Wei</p>
                  <p className="text-xs text-muted-foreground">
                    2 agents · 1 shared
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setInitialAgent(undefined);
                    setOpen(true);
                  }}
                >
                  <FolderOpen className="size-3.5" />
                  Files
                </Button>
              </div>
              <section className="flex h-[680px] flex-col overflow-hidden rounded-xl border">
                <div className="shrink-0 border-b px-4 py-3 text-sm font-medium">
                  My files
                </div>
                {browser()}
              </section>
            </>
          ) : (
            <>
              <h1 className="mb-5 text-2xl font-semibold">Files</h1>
              <AuditFileGroups
                agents={agents}
                members={members}
                callerUserId="wei"
                storage={{
                  agents: agents.map((a, i) => ({
                    slug: a.slug,
                    bytes: [620, 812, 396, 16][i]! * 1024 ** 2,
                  })),
                  checkedAt: "2026-10-26T12:00:00Z",
                  partial: false,
                }}
                onOpenAgent={(slug) => {
                  setInitialAgent(slug);
                  setOpen(true);
                }}
              />
            </>
          )}
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="flex h-[86dvh] w-[96vw] max-w-[1400px] flex-col overflow-hidden p-0">
            <DialogHeader className="shrink-0 border-b px-4 py-3 pr-12">
              <DialogTitle>Files</DialogTitle>
              <DialogDescription>
                Sample data · No private files are loaded
              </DialogDescription>
            </DialogHeader>
            {browser(initialAgent)}
          </DialogContent>
        </Dialog>
      </main>
    </LocaleProvider>
  );
}
