"use client";

import * as React from "react";
import { ArrowUpRight, ChevronRight, Pencil, Plus } from "lucide-react";

import { AssetsIcon, MembersIcon, PagesIcon, TablesIcon } from "@/components/icons/emblems";
import { updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { INTRO_PAGE_PATH, introPageSeed } from "@/lib/projects/intro-page";

import { useAnchorDiscussionDock } from "./anchor-discussion-dock";
import { useProjectChannel } from "./discussion-hooks";
import { LoadErrorPane } from "./load-error";
import { useDateLabel } from "./project-authorship";
import { projectHomeContent } from "./project-home";
import { ProjectWriteConflict, useCreateIntroPage, useDbTables, useProject, useProjectAssets, useProjects, useProjectTree } from "./project-hooks";
import { AddProjectMembers } from "./project-members-view";
import { projectUrl, type ProjectTab } from "./project-paths";

const CONTENT = {
  pages: { icon: PagesIcon, label: "Page" },
  tables: { icon: TablesIcon, label: "Table" },
  dashboards: { icon: AssetsIcon, label: "Page" },
} as const;

/** Keep native link behavior for copying/opening in a new tab; ordinary clicks use the shell. */
function HomeLink({ href, ...props }: React.ComponentProps<"a"> & { href: string }) {
  return <a {...props} href={href} onClick={(event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    updateShellUrl(href);
  }} />;
}

function LoadingRows() {
  return <div className="space-y-3 p-4" aria-busy="true"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-4/5" /></div>;
}

/** A project home. The introduction remains a regular, editable Page. */
export function ProjectOverviewView({ projectId, canWrite }: {
  projectId: string;
  canWrite: boolean;
}): React.ReactElement {
  const t = useT();
  const dateLabel = useDateLabel();
  const workspaceSlug = useWorkspaceSlug();
  const href = (tab: ProjectTab, path?: string) => projectUrl(workspaceSlug, projectId, tab, path);
  const { detail } = useProject(projectId);
  const { projects, loading: projectsLoading } = useProjects();
  const summary = projects.find((project) => project.id === projectId);
  const localEdition = isLocalEdition();
  const addLabel = t(localEdition ? "Add agents" : "Add people or agents");
  const treeQuery = useProjectTree(projectId);
  const tablesQuery = useDbTables(projectId);
  const assetsQuery = useProjectAssets(projectId);
  const content = projectHomeContent(treeQuery.tree?.entries ?? [], tablesQuery.tables, assetsQuery.assets);
  const contentLoading = treeQuery.loading || tablesQuery.loading || assetsQuery.loading;
  const contentErrors = [
    { label: "Pages", error: treeQuery.error || assetsQuery.error, retry: () => { treeQuery.retry(); assetsQuery.retry(); } },
    { label: "Tables", ...tablesQuery },
  ].filter((source) => source.error);
  const { createIntro, creating } = useCreateIntroPage(projectId);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const { channel: projectChannel } = useProjectChannel(projectId);
  const { entry: discussionEntry, window: discussionWindow } = useAnchorDiscussionDock({
    projectId,
    entry: {
      title: t("Move this project forward"),
      suggestions: [t("Summarize this project's progress."), t("Help me plan the next steps."), t("Organize this project's research.")],
    },
    anchor: projectChannel
      ? { kind: "topic", ref: projectChannel.id, label: detail?.project.name || t("Project") }
      : null,
  });

  const writeIntro = async () => {
    setCreateError(null);
    try {
      await createIntro(introPageSeed({ name: detail?.project.name, description: detail?.project.description }));
      updateShellUrl(href("pages", INTRO_PAGE_PATH));
    } catch (err) {
      // Another author won the create race: open their page without overwriting it.
      if (err instanceof ProjectWriteConflict) {
        treeQuery.retry();
        updateShellUrl(href("pages", INTRO_PAGE_PATH));
        return;
      }
      setCreateError(err instanceof Error ? err.message : t("Failed to create page."));
    }
  };

  const destinations = [
    { tab: "pages", label: "Pages", icon: PagesIcon, count: String(content.pages.length + content.widgets.length) + (assetsQuery.truncated ? "+" : ""), loading: treeQuery.loading || assetsQuery.loading, error: treeQuery.error || assetsQuery.error },
    { tab: "tables", label: "Tables", icon: TablesIcon, count: tablesQuery.tables.length, loading: tablesQuery.loading, error: tablesQuery.error },
    { tab: "members", label: localEdition ? "Agents" : "Members", icon: MembersIcon, count: localEdition ? summary?.agent_count : summary?.member_count, loading: projectsLoading, error: !summary },
  ] as const;

  return (
    <div className="@container/project-home mx-auto max-w-5xl space-y-6 p-4 md:p-6" data-project-home>
      <header>
        <h1 className="sr-only text-xl font-semibold tracking-tight md:not-sr-only">{detail?.project.name || t("Project")}</h1>
        {detail?.project.description && <p className="line-clamp-2 text-sm text-muted-foreground md:mt-1">{detail.project.description}</p>}
        {content.hasIntro ? (
          <HomeLink href={href("pages", INTRO_PAGE_PATH)} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline focus-visible:outline-primary">
            {t("About this project")}<ArrowUpRight className="size-4" />
          </HomeLink>
        ) : treeQuery.loading ? <Skeleton className="my-3 h-5 w-36" /> : !treeQuery.error && canWrite ? (
          <Button variant="ghost" className="min-h-11 px-0" onClick={() => void writeIntro()} disabled={creating}>
            <Pencil className="size-4" />{creating ? t("Creating…") : t("Write the intro")}
          </Button>
        ) : null}
        {createError && <p role="alert" className="text-sm text-destructive">{createError}</p>}
      </header>

      {discussionEntry}

      <nav aria-label={t("Project content")} className="grid grid-cols-2 gap-3 @2xl/project-home:grid-cols-3">
        {destinations.map(({ tab, label, icon: Icon, count, loading, error }) => (
          <div key={tab} className="relative min-w-0">
            <HomeLink href={tab === "members" ? `${href("settings")}#members` : href(tab)} className="flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary">
              <span className="flex items-center justify-between gap-2"><Icon className="size-5 text-muted-foreground" /><ChevronRight className="size-4 text-muted-foreground" /></span>
              <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-sm font-medium">{t(label)}</span>
                {loading ? <Skeleton className="h-6 w-8" /> : <span className="text-xl font-semibold tabular-nums" aria-label={error ? t("Count unavailable") : undefined}>{error ? "—" : count}</span>}
              </span>
            </HomeLink>
            {tab === "members" && detail?.can_manage && !detail.project.archived_at && (
              <AddProjectMembers
                projectId={projectId}
                trigger={
                  <Button type="button" size="icon-sm" variant="outline" aria-label={addLabel} title={addLabel} className="absolute top-3 end-10 rounded-full">
                    <Plus aria-hidden />
                  </Button>
                }
              />
            )}
          </div>
        ))}
      </nav>

      <section aria-labelledby="project-home-recent">
        <h2 id="project-home-recent" className="mb-3 text-sm font-semibold">{t("Recent updates")}</h2>
        <div className="overflow-hidden rounded-xl border bg-card">
          {content.recent.length > 0 ? <ul className="divide-y">
            {content.recent.map((item) => {
              const { icon: Icon, label } = CONTENT[item.tab];
              const date = dateLabel(item.updatedAt);
              return <li key={`${item.tab}:${item.path}`}><HomeLink href={href(item.tab, item.path)} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-muted/40 focus-visible:outline-primary">
                <Icon className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{item.title || t("Untitled")}</span><span className="mt-0.5 block text-xs text-muted-foreground">{t(label)}{date && <> · {date}</>}</span></span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </HomeLink></li>;
            })}
          </ul> : contentLoading ? <LoadingRows /> : !contentErrors.length ? <p className="p-4 text-sm text-muted-foreground">{t("Your pages and tables will appear here.")}</p> : null}
          {contentErrors.map((source) => <div key={source.label} className="border-t first:border-t-0 p-4">
            <p className="mb-2 text-sm font-medium">{t(source.label)}</p>
            <LoadErrorPane className="space-y-2" onRetry={source.retry} />
          </div>)}
        </div>
      </section>
      {discussionWindow}
    </div>
  );
}
