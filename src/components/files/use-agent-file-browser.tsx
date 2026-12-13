"use client";

import * as React from "react";
import { Download, Maximize2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { WorkspaceFileViewer } from "@/components/workspace-preview/viewer";
import {
  useWorkspaceApi,
  useWorkspaceSlug,
  workspaceApiPath,
  workspacePath,
} from "@/lib/api/workspace-fetch";
import type {
  BrowserEntry,
  BrowseRequest,
  BrowseResult,
} from "@/lib/files/browser-types";
import { useT } from "@/lib/i18n";

/**
 * What `FileBrowser` needs to show the agent computer's real files: the
 * listing call, the preview and a file's actions (download, open the preview
 * on its own). Shared by the files dialog and by the Mac edition's Drive
 * page, so both show the same files the same way.
 *
 * `ownerFilter` narrows the agents to another member's, as the dialog does
 * from that member's card. It never switches whose files are read.
 */
export function useAgentFileBrowser(ownerFilter?: string) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const slug = useWorkspaceSlug();

  const load = React.useCallback(
    async (
      request: BrowseRequest,
      signal: AbortSignal,
    ): Promise<BrowseResult> => {
      const params = new URLSearchParams({
        sort: request.sort,
        q: request.query,
        offset: String(request.offset),
      });
      if (ownerFilter) params.set("owner", ownerFilter);
      if (request.location) {
        params.set("agent", request.location.agent);
        params.set("path", request.location.path);
      }
      const response = await apiFetch(`/api/workspace/browse?${params}`, {
        signal,
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok)
        throw Object.assign(new Error(body.error ?? "Could not load files."), {
          asleep: body.asleep === true,
        });
      return body as BrowseResult;
    },
    [apiFetch, ownerFilter],
  );

  function renderActions(file: BrowserEntry) {
    const search = new URLSearchParams({
      agent: file.agentSlug,
      path: file.path,
      name: file.name,
    });
    return (
      <div className="flex shrink-0 items-center">
        <Button
          size="icon-sm"
          variant="ghost"
          nativeButton={false}
          render={
            <a
              href={workspaceApiPath(
                slug,
                `/api/workspace/file?${search}&mode=download`,
              )}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("Download")}
              title={t("Download")}
            />
          }
        >
          <Download className="size-3.5" />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          nativeButton={false}
          render={
            <a
              href={workspacePath(slug, `/workspace/preview?${search}`)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("Expand preview")}
              title={t("Expand preview")}
            />
          }
        >
          <Maximize2 className="size-3.5" />
        </Button>
      </div>
    );
  }

  function renderPreview(file: BrowserEntry) {
    return (
      <WorkspaceFileViewer
        key={`${file.agentSlug}:${file.path}`}
        agentSlug={file.agentSlug}
        path={file.path}
        name={file.name}
      />
    );
  }

  return { load, renderActions, renderPreview };
}
