"use client";

import * as React from "react";

import { updateShellUrl } from "@/components/shell/navigation";

import { type ProjectTab, ProjectShell } from "./project-shell";
import { ProjectsHome } from "./projects-home";

/**
 * Top-level Projects module (read path). Renders the projects list, or a single
 * project's shell when the URL carries `/projects/<id>/…`. Navigation is
 * URL-driven via `updateShellUrl` so deep-links and the browser back button work
 * like the rest of the shell.
 */
export function ProjectsModule({
  workspaceSlug,
  projectId,
  projectTab,
  projectPath,
}: {
  workspaceSlug: string | null;
  projectId: string | null;
  projectTab: ProjectTab | null;
  projectPath: string | null;
}): React.ReactElement {
  const prefix = workspaceSlug ? `/${workspaceSlug}/projects` : "/projects";
  // Opening a project lands on Overview — its home for tasks and content.
  const openProject = React.useCallback(
    (id: string) => updateShellUrl(`${prefix}/${id}/overview`),
    [prefix],
  );

  if (!projectId) {
    return <ProjectsHome onOpen={openProject} />;
  }
  return (
    <ProjectShell
      projectId={projectId}
      tab={projectTab ?? "overview"}
      path={projectPath ?? null}
      workspaceSlug={workspaceSlug}
    />
  );
}
