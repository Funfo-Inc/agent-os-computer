"use client";

import * as React from "react";
import { FolderOpen, Loader2 } from "lucide-react";
import { isLocalEdition } from "@/lib/local-edition";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceMembers } from "@/components/agents/canvas/use-workspace-members";
import { useT } from "@/lib/i18n";
import { useAgentFileBrowser } from "./use-agent-file-browser";
import { useFileRoster } from "./use-file-roster";
import { FileBrowser } from "./file-browser";

export function AgentFilesDialog({
  onClose,
  ownerUserId,
  ownerName,
  initialAgentSlug,
}: {
  onClose: () => void;
  ownerUserId?: string;
  ownerName?: string;
  initialAgentSlug?: string;
}) {
  const t = useT();
  const slug = useWorkspaceSlug();
  const { callerUserId, loading: membersLoading } = useWorkspaceMembers();
  const roster = useFileRoster();
  // Your card opens all your accessible outputs, including agents shared by
  // teammates. Another person's card scopes the AGENTS, never impersonates
  // that person or switches the per-user file scope.
  const ownerFilter =
    ownerUserId && ownerUserId !== callerUserId ? ownerUserId : undefined;
  const agents = (roster.data ?? []).filter(
    (a) => a.canRun && (!ownerFilter || a.ownerUserId === ownerFilter),
  );
  const { load, renderActions, renderPreview } = useAgentFileBrowser(ownerFilter);
  const title = initialAgentSlug
    ? (roster.data?.find((a) => a.slug === initialAgentSlug)?.name ??
      t("Files"))
    : ownerFilter
      ? t("{name}’s agents · Files", { name: ownerName ?? t("Member") })
      : t("My files");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex h-[86dvh] w-[96vw] max-w-[1400px] flex-col overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b px-4 py-3 pr-12">
          <DialogTitle className="flex items-center gap-2 text-sm">
            <FolderOpen className="size-4 text-muted-foreground" />
            {title}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {t(
              isLocalEdition()
                ? "Your files with each agent, and what the agent keeps for itself."
                : "Your files and shared resources. Other members’ folders stay private.",
            )}
          </DialogDescription>
        </DialogHeader>
        {roster.isPending || membersLoading ? (
          <div className="grid flex-1 place-items-center">
            <Loader2
              className="size-5 animate-spin text-muted-foreground"
              aria-label={t("Loading files…")}
            />
          </div>
        ) : roster.error ? (
          <div className="p-8 text-center text-sm">
            <p>{t("Could not load agents.")}</p>
            <Button
              className="mt-3"
              variant="outline"
              size="sm"
              onClick={() => void roster.refetch()}
            >
              {t("Retry")}
            </Button>
          </div>
        ) : (
          <FileBrowser
            key={`${slug}:${ownerFilter ?? "mine"}`}
            agents={agents}
            callerUserId={callerUserId}
            initialAgentSlug={initialAgentSlug}
            queryScope={`${slug}:${callerUserId}:${ownerFilter ?? "all"}`}
            load={load}
            renderPreview={renderPreview}
            renderActions={renderActions}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
