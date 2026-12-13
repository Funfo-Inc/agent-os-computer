"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AtSign, File, SquareSlash } from "lucide-react";
import { SkillsIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { agentsKeys } from "@/lib/query/keys";
import styles from "./composer-references.module.css";
import { COMPOSER_SKILL_ORIGIN_LABELS, type ComposerSkill } from "./skill-mention";

export type ComposerReferenceKind = "skill" | "agent" | "command" | "file";

/** The isolated composer preview supplies sample instructions through this boundary. */
export const ComposerSkillInstructionsContext = React.createContext<((id: string) => Promise<string>) | null>(null);

export function ComposerReferenceIcon({ kind, className }: {
  kind: ComposerReferenceKind;
  className?: string;
}) {
  const Icon = kind === "skill" ? SkillsIcon : kind === "agent" ? AtSign : kind === "command" ? SquareSlash : File;
  return <Icon aria-hidden width={14} height={14} className={className} />;
}

/** A shared, lightweight label for an inserted skill, agent, or command. */
export function ComposerReferenceLabel({ kind, id, label, description, body, skillOrigin }: {
  kind: Exclude<ComposerReferenceKind, "file">;
  id: string;
  label: string;
  description?: string;
  body?: string;
  skillOrigin?: ComposerSkill["origin"];
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [instructionsOpen, setInstructionsOpen] = React.useState(false);
  const typeLabel = t(kind === "skill" ? (skillOrigin ? COMPOSER_SKILL_ORIGIN_LABELS[skillOrigin] : "Skill") : kind === "agent" ? "Agent" : "Command");
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          openOnHover
          delay={350}
          closeDelay={150}
          render={<button type="button" className={styles.reference} data-kind={kind} data-composer-reference aria-label={t("View {name}", { name: label })} />}
        >
          <ComposerReferenceIcon kind={kind} className={styles.icon} />
          <span className={styles.referenceName}>{label}</span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[22rem] max-w-[calc(100vw-2rem)] p-4" initialFocus={false}>
          <div className="mb-2 flex items-start justify-between gap-3">
            <h3 className="min-w-0 break-words text-sm font-semibold">{label}</h3>
            <span className="shrink-0 text-xs text-muted-foreground">{typeLabel}</span>
          </div>
          {kind === "agent" ? <p className="mb-2 break-all text-xs text-muted-foreground">@{id}</p> : null}
          <p className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
            {description || (kind === "skill" ? t("No skill description available.") : t("No description yet."))}
          </p>
          {kind === "skill" || (body && body !== description) ? (
            <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => { setOpen(false); setInstructionsOpen(true); }}>
              {kind === "skill" ? t("View instructions") : t("Show the command prompt")}
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      <Dialog open={instructionsOpen} onOpenChange={setInstructionsOpen}>
        <DialogContent>
          <DialogHeader className="pr-12">
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{kind === "skill" ? t("Skill instructions") : t("Show the command prompt")}</DialogDescription>
          </DialogHeader>
          {instructionsOpen ? <ReferenceInstructions kind={kind} id={id} body={body} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReferenceInstructions({ kind, id, body }: {
  kind: Exclude<ComposerReferenceKind, "file">;
  id: string;
  body?: string;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const readInstructions = React.useContext(ComposerSkillInstructionsContext);
  // Hovering only uses cached descriptions. Read the full file on explicit request.
  const detail = useQuery({
    queryKey: agentsKeys.workspaceSkillInstructions(workspaceSlug, id),
    enabled: kind === "skill",
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (readInstructions) return readInstructions(id);
      const response = await apiFetch(`/api/agents/skills/${encodeURIComponent(id)}`, { signal });
      if (!response.ok) throw new Error("Skill instructions unavailable");
      const result = await response.json() as { skill?: { instructions?: string; content?: string } };
      return result.skill?.instructions ?? result.skill?.content ?? "";
    },
  });
  const content = kind === "skill" ? detail.data : body;
  return (
    <div className="px-5 pb-5">
      {kind === "skill" && detail.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("Loading…")}</p> :
        kind === "skill" && detail.isError ? <div role="alert" className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("Could not load skill instructions.")}</p>
          <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>{t("Retry")}</Button>
        </div> :
        <pre className="max-h-[60svh] overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-6">{content || t("No instructions available.")}</pre>}
    </div>
  );
}
