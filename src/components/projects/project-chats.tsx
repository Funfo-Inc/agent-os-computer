"use client";

import { ArrowLeft, ArrowRight, MessageSquare, Search, Users } from "lucide-react";
import * as React from "react";
import { useSearchParams } from "next/navigation";
import { isLocalEdition } from "@/lib/local-edition";
import { DiscussionMessagesSkeleton } from "@/components/discussion/messages-skeleton";
import { AssetsIcon, PagesIcon, ProjectsIcon, TablesIcon } from "@/components/icons/emblems";
import { updateShellUrl } from "@/components/shell/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { projectChatKey, projectChatSourceUrl, projectChatUrl, validProjectChatAnchor } from "@/lib/projects/project-chats";
import { isHtmlPagePath } from "@/lib/projects/artifact-anchors";
import { PinnedPage } from "./html-page-viewer";
import { AnchorDiscussionBody } from "./anchor-discussion";
import { useProject } from "./project-hooks";
import { ProjectAccessDeniedPane } from "./load-error";
import { ProjectChatList, useProjectChats } from "./project-chat-navigation";
import { ProjectMark } from "./icon-swatches";
import { projectUrl } from "./project-paths";

function navigateChatLink(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  updateShellUrl(event.currentTarget.getAttribute("href")!);
}

/** A second view over project_comments. Sending, history, drafts, Stop/Retry
 * and live updates all use the same anchor hooks as the Page's discussion. */
export function ProjectChats({ projectId: scopedProjectId }: { projectId?: string }) {
  const t = useT();
  const params = useSearchParams();
  const workspaceSlug = useWorkspaceSlug();
  const projectId = scopedProjectId ?? params?.get("project") ?? null;
  const kind = params?.get("kind") ?? "";
  const ref = params?.get("ref") ?? "";
  const selected = projectId && validProjectChatAnchor(kind, ref) ? { projectId, kind, anchorRef: ref } : null;
  const [search, setSearch] = React.useState("");
  const data = useProjectChats({ projectId: scopedProjectId, search });
  const current = data.chats.find(chat => chat.project_id === projectId && chat.anchor_kind === kind && chat.anchor_ref === ref);
  const selectedKey = selected ? projectChatKey({ project_id: selected.projectId, anchor_kind: kind, anchor_ref: ref }) : undefined;
  const back = () => updateShellUrl(scopedProjectId
    ? `${workspaceSlug ? `/${workspaceSlug}` : ""}/projects/${scopedProjectId}/chats`
    : projectChatUrl(workspaceSlug));
  return (
    <div className="flex h-full min-h-0 min-w-0">
      {/* HQ already owns the desktop directory. Keep a full-page list on
          phones, and a local directory when browsing inside a Project. */}
      <aside className={cn("flex min-h-0 w-full shrink-0 flex-col border-r bg-background md:w-72", !scopedProjectId && "md:hidden", selected && "max-md:hidden")}>
        <div className="space-y-3 border-b p-4">
          <h1 className="text-base font-semibold">{t(scopedProjectId ? "Chat" : "Project chats")}</h1>
          <div className="relative">
            <Search aria-hidden className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input className="pl-9" aria-label={t("Search project chats")} placeholder={t("Search project chats")} value={search} onChange={event => setSearch(event.target.value)} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <ProjectChatList data={data} projectId={scopedProjectId} selectedKey={selectedKey} />
        </div>
      </aside>
      <main className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !selected && "max-md:hidden")}>
        {selected ? <ProjectChatConversation key={JSON.stringify(selected)} {...selected} title={current?.title} onBack={back} /> : (
          <div className="m-auto max-w-sm space-y-3 p-6 text-center text-muted-foreground">
            <MessageSquare aria-hidden className="mx-auto size-8" />
            <p className="font-medium text-foreground">{t("Your Project conversations, together")}</p>
            <p className="text-sm">{t("Open a discussion to read its history, see agent activity, and reply. Messages stay in sync with the original discussion.")}</p>
          </div>
        )}
      </main>
    </div>
  );
}

/** One discussion, full height: its header, the messages and the composer.
 * Also what the Inbox opens for a notification about a project discussion. */
export function ProjectChatConversation({ projectId, kind, anchorRef, title, heading = "discussion", onBack }: {
  projectId: string; kind: string; anchorRef: string; title?: string; onBack: () => void;
  /** The Inbox needs the project name first; its list mixes many sources. */
  heading?: "discussion" | "source";
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { detail, denied, loading } = useProject(projectId);
  if (denied) return <ProjectAccessDeniedPane onBack={onBack} />;
  if (loading) return (
    <div aria-busy="true" className="flex min-h-0 flex-1 flex-col">
      <div aria-hidden="true" className="flex min-h-16 shrink-0 items-center gap-2 border-b border-border/70 px-4 py-2.5 sm:gap-3">
        <Skeleton className="size-8 shrink-0 md:hidden" />
        <Skeleton className="size-9 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-32 max-w-full" />
          <Skeleton className="h-3 w-40 max-w-full" />
        </div>
        <Skeleton className="h-8 w-8 shrink-0 sm:w-28" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden pt-4">
        <div className="mx-auto w-full max-w-4xl"><DiscussionMessagesSkeleton /></div>
      </div>
      <div aria-hidden="true" className="mx-auto w-full max-w-4xl shrink-0 space-y-3 px-3.5 pb-3.5 pt-2">
        <Skeleton className="mx-auto h-8 w-28 rounded-full" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </div>
  );
  if (!detail) return <p role="alert" className="p-6 text-sm">{t("Couldn't load project chats.")}</p>;
  const projectFirst = heading === "source" && kind === "topic";
  const name = title || (kind === "topic" ? (projectFirst ? detail.project.name : t("Project discussion")) : "") || anchorRef.split("/").pop()?.replace(/\.(md|html?)$/i, "") || t("Discussion");
  const sourceLabel = t(kind === "page" ? "Open page" : kind === "table" ? "Open table" : kind === "app" ? "Open dashboard" : "Open project");
  const SourceIcon = kind === "page" ? PagesIcon : kind === "table" ? TablesIcon : kind === "app" ? AssetsIcon : ProjectsIcon;
  const sourceUrl = projectChatSourceUrl(workspaceSlug, projectId, kind, anchorRef);
  const discussion = (
    <AnchorDiscussionBody projectId={projectId} anchorKind={kind} anchorRef={anchorRef} anchorLabel={name}
      contentClassName="mx-auto w-full max-w-4xl"
      header={view => <header className="flex min-h-16 shrink-0 items-center gap-2 border-b border-border/70 px-4 py-2.5 sm:gap-3">
        {view.thread || heading !== "source" ? <Button variant="ghost" size="icon" className={cn("shrink-0", !view.thread && "md:hidden")} aria-label={t(view.thread ? "Back to the discussion" : "Back to project chats")} onClick={view.thread ? view.closeThread : onBack}><ArrowLeft className="size-4" /></Button> : null}
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-muted/30">
          {detail.project.icon || detail.project.color
            ? <ProjectMark icon={detail.project.icon} color={detail.project.color} className="text-lg" />
            : <ProjectsIcon className="size-4 text-muted-foreground" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold leading-5 tracking-tight" title={view.thread ? `${t("Thread")} · ${name}` : name}>
            {view.thread ? `${t("Thread")} · ${name}` : name}
          </h2>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
            <a href={projectUrl(workspaceSlug, projectId, "overview")} onClick={navigateChatLink}
              title={detail.project.name}
              className="min-w-0 truncate rounded-sm transition-colors hover:text-foreground hover:underline hover:underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring">
              {projectFirst ? t("Project discussion") : detail.project.name}
            </a>
{isLocalEdition() ? null : (<>
            <span aria-hidden="true" className="shrink-0 text-border">·</span>
            <Tooltip>
              <TooltipTrigger render={<span tabIndex={0} role="img" aria-label={t("Shared with project members")} className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" />}>
                <Users aria-hidden="true" className="size-3" />
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("Shared with project members")}</TooltipContent>
            </Tooltip>
            </>)}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger render={<a href={sourceUrl} onClick={navigateChatLink} aria-label={sourceLabel} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-8 text-xs text-muted-foreground max-sm:w-8 max-sm:px-0")} />}>
            <SourceIcon aria-hidden="true" className="size-4 sm:hidden" />
            <span className="max-sm:hidden">{sourceLabel}</span>
            <ArrowRight aria-hidden="true" className="size-3.5 max-sm:hidden" />
          </TooltipTrigger>
          <TooltipContent side="bottom">{sourceLabel}</TooltipContent>
        </Tooltip>
      </header>} />
  );
  if (kind !== "page" || !isHtmlPagePath(anchorRef)) return discussion;
  return <div className="@container/conversation flex min-h-0 min-w-0 flex-1">
    <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl/conversation:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{discussion}</div>
      <PinnedPage projectId={projectId} path={anchorRef} />
    </div>
  </div>;
}
