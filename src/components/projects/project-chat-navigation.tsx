"use client";

import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";

import { useFeedLocation } from "@/components/feed/feed-location";
import { ProjectsIcon } from "@/components/icons/emblems";
import { buildModuleUrl, parseShellPath, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { projectChatKey, projectChatUrl, type ProjectChat } from "@/lib/projects/project-chats";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";
import { ProjectMark } from "./icon-swatches";
import { useProjects } from "./project-hooks";

export function useProjectChats({ projectId, search = "", enabled = true }: {
  projectId?: string;
  search?: string;
  enabled?: boolean;
} = {}) {
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const [querySearch, setQuerySearch] = React.useState("");
  React.useEffect(() => {
    const timer = setTimeout(() => setQuerySearch(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const query = useInfiniteQuery({
    queryKey: ["project-chats", workspaceSlug, projectId ?? "all", querySearch],
    enabled,
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => fetchJson<{ chats: ProjectChat[]; has_more: boolean }>(
      `/api/project-chats?offset=${pageParam}&search=${encodeURIComponent(querySearch)}${projectId ? `&project=${encodeURIComponent(projectId)}` : ""}`, { signal },
    ),
    getNextPageParam: (page, pages) => page.has_more ? pages.length * 50 : undefined,
    refetchInterval: 20_000,
  });
  const chats = [...new Map((query.data?.pages.flatMap(page => page.chats) ?? []).map(chat => [projectChatKey(chat), chat])).values()];
  return { query, chats, querySearch };
}

/** Shared by the HQ directory and the Project's own chat list. */
export function ProjectChatList({ data, projectId, selectedKey, showBrowseProjects = false, onNavigate }: {
  data: ReturnType<typeof useProjectChats>;
  projectId?: string;
  selectedKey?: string;
  showBrowseProjects?: boolean;
  onNavigate?: () => void;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { query, chats, querySearch } = data;
  // Reuse the Projects directory cache for each chat's project identity.
  // History and navigation remain available while those marks are loading.
  const { projects, loading: projectsLoading } = useProjects(chats.length > 0);
  const projectsById = new Map(projects.map(project => [project.id, project]));
  function navigate(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    updateShellUrl(event.currentTarget.getAttribute("href")!);
    onNavigate?.();
  }
  return (
    <nav aria-label={t("Project chats")} aria-busy={query.isLoading} className="min-w-0 space-y-1">
      {query.isLoading && (
        <div role="status" aria-label={t("Loading…")} className="space-y-1">
          {["w-24", "w-16", "w-28", "w-20"].map(width => (
            <div key={width} aria-hidden="true" className="flex items-center gap-2.5 px-2 py-2.5">
              <Skeleton className="size-8 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className={cn("h-4 max-w-full", width)} />
                <Skeleton className="h-3 w-32 max-w-full" />
              </div>
            </div>
          ))}
        </div>
      )}
      {query.isError && <div role="alert" className="space-y-2 px-2 py-3 text-xs"><p>{t("Couldn't load project chats.")}</p><Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t("Retry")}</Button></div>}
      {query.isSuccess && chats.length === 0 && (
        <div className="space-y-2 px-2 py-3 text-xs">
          <p role="status" className="whitespace-pre-line leading-relaxed text-muted-foreground">
            {t(querySearch ? "No matching project chats." : showBrowseProjects ? "Chats started in projects appear here." : "Discussions on your Projects appear here after the first message.")}
          </p>
          {showBrowseProjects && !querySearch && (
            <a href={buildModuleUrl(workspaceSlug, "projects", "all")} onClick={navigate}
              className="inline-flex min-h-7 items-center gap-1 rounded-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring">
              {t("Browse projects")} <ArrowRight aria-hidden="true" className="size-3.5" />
            </a>
          )}
        </div>
      )}
      {chats.map(chat => {
        const key = projectChatKey(chat);
        const project = projectsById.get(chat.project_id);
        const selected = key === selectedKey;
        const href = projectId
          ? `${workspaceSlug ? `/${workspaceSlug}` : ""}/projects/${projectId}/chats?${new URLSearchParams({ kind: chat.anchor_kind, ref: chat.anchor_ref })}`
          : projectChatUrl(workspaceSlug, chat.project_id, chat.anchor_kind, chat.anchor_ref);
        const title = chat.title || t("Discussion");
        const context = `${chat.project_name} · ${t(chat.anchor_kind === "page" ? "Page discussion" : chat.anchor_kind === "table" ? "Table discussion" : chat.anchor_kind === "app" ? "Dashboard discussion" : "Project discussion")}`;
        return (
          <a key={key} href={href} aria-current={selected ? "page" : undefined} title={`${title} — ${context}`}
            onClick={navigate}
            className={cn("flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring", selected && "bg-sidebar-accent text-sidebar-accent-foreground")}>
            {projectsLoading ? <Skeleton aria-hidden="true" className="size-8 shrink-0 rounded-lg" /> : (
              <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/70">
                {project?.icon || project?.color
                  ? <ProjectMark icon={project.icon} color={project.color} />
                  : <ProjectsIcon className="size-4 text-muted-foreground" />}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium leading-5">{title}</div>
              <div className="mt-0.5 truncate text-xs leading-4 text-muted-foreground">{chat.project_name}</div>
            </div>
          </a>
        );
      })}
      {query.hasNextPage && <Button variant="ghost" className="w-full" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t("Load more")}</Button>}
    </nav>
  );
}

export function ProjectChatNavigation({ searchQuery = "", enabled = true, showBrowseProjects = false, onNavigate }: {
  searchQuery?: string;
  enabled?: boolean;
  showBrowseProjects?: boolean;
  onNavigate?: () => void;
}) {
  const workspaceSlug = useWorkspaceSlug();
  const { pathname, params } = useFeedLocation();
  const route = parseShellPath(pathname, workspaceSlug);
  const selectedKey = route.moduleId === "chat" && route.itemLabel === "project-chats"
    ? projectChatKey({ project_id: params.get("project") ?? "", anchor_kind: params.get("kind") ?? "", anchor_ref: params.get("ref") ?? "" })
    : undefined;
  const data = useProjectChats({ search: searchQuery, enabled });
  return <ProjectChatList data={data} selectedKey={selectedKey} showBrowseProjects={showBrowseProjects} onNavigate={onNavigate} />;
}
