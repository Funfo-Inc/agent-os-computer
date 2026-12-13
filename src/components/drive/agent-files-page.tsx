"use client";

import { Loader2 } from "lucide-react";

import { useWorkspaceMembers } from "@/components/agents/canvas/use-workspace-members";
import { FileBrowser } from "@/components/files/file-browser";
import { useAgentFileBrowser } from "@/components/files/use-agent-file-browser";
import { useFileRoster } from "@/components/files/use-file-roster";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Drive's agent files. The agents are listed in the shell's nav (the Drive
 * module's "Agent files" section), so the page is all files: the open agent
 * comes from the address and a change of agent goes back through it.
 */
export function AgentFilesPage({
  agentSlug = null,
  onOpenAgent,
}: {
  agentSlug?: string | null;
  onOpenAgent?: (agentSlug: string | null) => void;
}) {
  const t = useT();
  const slug = useWorkspaceSlug();
  const { callerUserId, loading: membersLoading } = useWorkspaceMembers();
  const roster = useFileRoster();
  const { load, renderActions, renderPreview } = useAgentFileBrowser();
  const agents = (roster.data ?? []).filter((agent) => agent.canRun);

  if (roster.isPending || membersLoading) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("Loading files…")} />
      </div>
    );
  }
  if (roster.error) {
    return (
      <div className="p-8 text-center text-sm">
        <p>{t("Could not load agents.")}</p>
        <Button className="mt-3" variant="outline" size="sm" onClick={() => void roster.refetch()}>
          {t("Retry")}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
      <FileBrowser
        key={slug}
        agents={agents}
        agentSlug={agentSlug}
        onOpenAgent={onOpenAgent ?? (() => {})}
        callerUserId={callerUserId}
        queryScope={`${slug}:${callerUserId}:drive`}
        load={load}
        renderPreview={renderPreview}
        renderActions={renderActions}
      />
    </div>
  );
}
