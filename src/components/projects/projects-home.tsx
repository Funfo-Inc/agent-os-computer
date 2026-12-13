"use client";

import * as React from "react";
import { ChevronRight, UserPlus } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentAvatarStack } from "@/components/agent-art/agent-avatar-stack-button";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { WorkspacePage } from "@/components/shell/page-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@/components/ui/preview-card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";

import { IconSwatches, ProjectIconTile } from "./icon-swatches";
import { useCreateProject, useProjects } from "./project-hooks";
import { AddProjectMembers } from "./project-members-view";
import { LoadErrorPane } from "./load-error";
import { projectCreationAgent } from "./project-creation-agent";
import { ProjectAgentEntry } from "./project-agent-entry";
import { ProjectsEmptyState } from "./projects-empty-state";
import { ProjectCreationMenu } from "./project-creation-menu";
import { DiscussionPanelLayout } from "./discussion-panel-layout";
import { useProjectManagerDock } from "./use-project-manager-dock";
import type { ProjectSummary } from "./types";

function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (project: ProjectSummary) => void;
}): React.ReactElement {
  const t = useT();
  const { createProject, creating } = useCreateProject();
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [icon, setIcon] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setName("");
      setDescription("");
      setIcon(null);
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    if (!name.trim()) return;
    try {
      const project = await createProject({
        name: name.trim(),
        description: description.trim() || null,
        icon,
      });
      onOpenChange(false);
      onCreated(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to create project."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("New project")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 px-5 py-3">
          <Input
            autoFocus
            placeholder={t("Project name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
          />
          <Input
            placeholder={t("Description (optional)")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs text-muted-foreground">{t("Icon")}</span>
            <IconSwatches value={icon} onChange={setIcon} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => void submit()} disabled={creating || !name.trim()}>
            {creating ? t("Creating…") : t("Create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One project on All projects. Its states are on `/p/project-cards-preview`.
 *
 * A click anywhere on the card opens the project. The card is not itself a
 * button, because it holds one (Add members): its name is the button the
 * keyboard and screen readers get.
 */
export function ProjectCard({
  project,
  agentNames,
  onOpen,
}: {
  project: ProjectSummary;
  /** Names for the agents this person can see, by slug. */
  agentNames: ReadonlyMap<string, string>;
  onOpen: (id: string) => void;
}): React.ReactElement {
  const t = useT();
  const people = project.member_count - project.agent_count;
  // Who is on the project. A count of nothing is left out.
  const team = [people === 1 ? t("1 person") : t("{count} people", { count: people })];
  if (project.agent_count > 0) {
    team.push(project.agent_count === 1 ? t("1 agent") : t("{count} agents", { count: project.agent_count }));
  }
  const listed = project.agent_slugs.map((slug) => ({ slug, name: agentNames.get(slug) ?? slug }));
  const unlisted = project.agent_count - listed.length;
  // Only an owner can change who is on a project.
  const canAddMembers = project.role === "owner" && !project.archived_at;
  // On a phone the line wraps between counts, so none is cut off.
  const counts = (
    <span className="min-w-0">
      {team.map((count, index) => (
        <React.Fragment key={count}>
          {index > 0 && " · "}
          <span className="whitespace-nowrap">{count}</span>
        </React.Fragment>
      ))}
    </span>
  );

  return (
    <div
      onClick={(event) => {
        // React also sends up the clicks made in the lists this card opens,
        // though they are drawn outside it. Only a click on the card itself,
        // and not on a control in it, opens the project.
        const target = event.target as Element;
        if (!event.currentTarget.contains(target) || target.closest("[data-card-control]")) return;
        onOpen(project.id);
      }}
      className="group flex min-w-0 cursor-pointer flex-col gap-3 rounded-xl border bg-card p-4 text-left text-card-foreground shadow-xs transition-[border-color,box-shadow] hover:border-foreground/25 hover:shadow-sm has-[[data-card-title]:focus-visible]:outline-2 has-[[data-card-title]:focus-visible]:outline-offset-2 has-[[data-card-title]:focus-visible]:outline-ring"
    >
      <span className="flex w-full items-center gap-3">
        <ProjectIconTile project={project} />
        <button type="button" data-card-title className="min-w-0 flex-1 text-left outline-none">
          <span
            className="line-clamp-2 break-words text-base font-semibold leading-snug tracking-tight"
            title={project.name}
          >
            {project.name}
          </span>
        </button>
        {/* Owning a project is the usual case, so only the other roles are named. */}
        {project.role !== "owner" && (
          <Badge variant="secondary" className="capitalize">{t(project.role)}</Badge>
        )}
        {project.archived_at && <Badge variant="outline">{t("Archived")}</Badge>}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/65 group-hover:text-foreground" />
      </span>
      {project.description && (
        <span className="line-clamp-2 break-words text-sm leading-relaxed text-muted-foreground">
          {project.description}
        </span>
      )}
      <span className="mt-auto flex w-full min-w-0 items-center gap-2 pt-1 text-xs text-muted-foreground">
        {listed.length === 0 ? (
          counts
        ) : (
          <PreviewCard>
            {/* The faces and the counts open the list together: the counts are
                the bigger thing to point at, and the one people read. */}
            <PreviewCardTrigger
              delay={120}
              closeDelay={120}
              render={<span className="flex min-w-0 items-center gap-2" />}
            >
              <AgentAvatarStack agents={listed} total={project.agent_count} size="sm" />
              {counts}
            </PreviewCardTrigger>
            <PreviewCardContent side="top" align="start" className="w-64 p-2">
              <p className="px-1.5 pb-1.5 pt-0.5 text-xs font-medium text-muted-foreground">{t("Agents")}</p>
              <ul className="flex flex-col">
                {listed.map((agent) => (
                  <li key={agent.slug} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1">
                    <AgentAvatar slug={agent.slug} name={agent.name} px={24} className="size-6 shrink-0" />
                    <span className="flex min-w-0 flex-col leading-tight">
                      {/* An agent this person can't see has no name here, only its slug. */}
                      {agent.name !== agent.slug && <span className="truncate text-sm font-medium">{agent.name}</span>}
                      <span className="truncate text-xs text-muted-foreground">@{agent.slug}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {unlisted > 0 && (
                <p className="px-1.5 pb-0.5 pt-1.5 text-xs text-muted-foreground">
                  {t("and {count} more", { count: unlisted })}
                </p>
              )}
            </PreviewCardContent>
          </PreviewCard>
        )}
        {canAddMembers && (
          <span data-card-control className="-my-1 ml-auto shrink-0">
            <AddProjectMembers
              projectId={project.id}
              side="top"
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(isLocalEdition() ? "Add agents" : "Add members")}
                  title={t(isLocalEdition() ? "Add agents" : "Add members")}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <UserPlus className="size-4" aria-hidden />
                </Button>
              }
            />
          </span>
        )}
      </span>
    </div>
  );
}

// Let a pair use the available width, and keep a lone card readable on wide screens.
export function projectGrid(count: number) {
  return cn(
    "grid grid-cols-1 gap-3",
    count === 1 ? "max-w-md" : "@2xl/agent:grid-cols-2",
    count >= 3 && "@5xl/agent:grid-cols-3",
  );
}

export function ProjectsHome({ onOpen }: { onOpen: (id: string) => void }): React.ReactElement {
  const t = useT();
  const { projects, loading, error, refresh } = useProjects();
  const { agents, loading: agentsLoading, refreshing, refreshAgents } = useRuntimeAgents();
  const manager = projectCreationAgent(agents);
  const agentNames = React.useMemo(
    () => new Map(agents.map((agent) => [agent.slug, agent.name])),
    [agents],
  );
  const empty = !loading && !error && projects.length === 0;
  const managerDock = useProjectManagerDock(manager, empty);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [showArchived, setShowArchived] = React.useState(false);

  const active = projects.filter((p) => !p.archived_at);
  const archived = projects.filter((p) => p.archived_at);
  const unavailable = !manager && !agentsLoading && (
    <p role="status" className="text-sm text-muted-foreground">
      {t("Your Project Manager isn't available yet.")} {" "}
      <button
        type="button"
        onClick={() => void refreshAgents()}
        disabled={refreshing}
        className="rounded underline underline-offset-4 hover:text-foreground focus-visible:outline-ring disabled:opacity-50"
      >
        {t("Try again")}
      </button>
    </p>
  );

  return (
    <DiscussionPanelLayout>
    <WorkspacePage
      title="Projects"
      subtitle={empty ? undefined : "Shared pages, tables, and dashboards for you and your agents."}
      action={!empty && <ProjectCreationMenu onCreate={() => setDialogOpen(true)} />}
    >
      <NewProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreated={(p) => onOpen(p.id)} />

      {!empty && manager && (
        <ProjectAgentEntry title={t("What would you like to work on?")} open={managerDock.open} hostRef={managerDock.setInlineHost} />
      )}
      {!empty && unavailable}
      {loading ? (
        <div className={projectGrid(6)} aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-36 w-full rounded-xl" />)}
        </div>
      ) : error && projects.length === 0 ? (
        <LoadErrorPane onRetry={() => void refresh()} />
      ) : empty ? (
        <ProjectsEmptyState inlineChat={Boolean(manager) && !managerDock.open} onCreate={() => setDialogOpen(true)}>
          {manager && <div ref={managerDock.setInlineHost} hidden={managerDock.open} className="mt-7 w-full text-left" />}
          {unavailable && <div className="mt-5">{unavailable}</div>}
        </ProjectsEmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          {active.length > 0 && (
            <section aria-labelledby="active-projects-title" className="space-y-3">
              <h2 id="active-projects-title" className="flex items-center gap-2 text-sm font-semibold">
                {t("Active projects")}
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                  {active.length}
                </span>
              </h2>
              <div className={projectGrid(active.length)}>
                {active.map((project) => (
                  <ProjectCard key={project.id} project={project} agentNames={agentNames} onOpen={onOpen} />
                ))}
              </div>
            </section>
          )}

          {archived.length > 0 && (
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                aria-expanded={showArchived}
              >
                <ChevronRight
                  className={cn("size-3.5 transition-transform", showArchived && "rotate-90")}
                />
                {t("Archived projects ({count})", { count: archived.length })}
              </button>
              {showArchived && (
                <div className={projectGrid(archived.length)}>
                  {archived.map((project) => (
                    <ProjectCard key={project.id} project={project} agentNames={agentNames} onOpen={onOpen} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </WorkspacePage>
    {managerDock.dock}
    </DiscussionPanelLayout>
  );
}
