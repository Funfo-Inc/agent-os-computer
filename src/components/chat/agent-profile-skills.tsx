"use client";

import * as React from "react";

import type { CapabilityItem } from "@/components/agents/capability-chips";
import type { SharedSkillEntry } from "@/components/agents/types";
import { skillIdFromRef } from "@/components/agents/utils";
import { SkillsIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

export function AgentProfileSkills({ items, canReadDetails, onUseSkill }: {
  items: CapabilityItem[];
  canReadDetails: boolean;
  onUseSkill?: (skill: CapabilityItem) => void;
}) {
  const t = useT();
  const [selected, setSelected] = React.useState<CapabilityItem | null>(null);
  if (items.length === 0) return null;
  return (
    <section aria-label={t("Skills")} className="space-y-3">
      <h2 className="text-xs font-medium text-muted-foreground">{t("Skills")}<span className="ml-2 tabular-nums">{items.length}</span></h2>
      <ul className="flex flex-wrap gap-2">
        {items.map((skill) => (
          <li key={skill.id} className="min-w-0 max-w-full">
            <Button variant="outline" className="h-auto max-w-full rounded-full py-1.5 text-left text-xs font-normal text-muted-foreground hover:text-foreground" onClick={() => setSelected(skill)}>
              <SkillsIcon className="size-3.5 shrink-0" />
              <span className="break-words whitespace-normal">{skill.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent>
          {selected ? <SkillDetails key={selected.id} skill={selected} canReadDetails={canReadDetails}
            onUseSkill={onUseSkill ? () => { setSelected(null); onUseSkill(selected); } : undefined} /> : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function SkillDetails({ skill, canReadDetails, onUseSkill }: {
  skill: CapabilityItem;
  canReadDetails: boolean;
  onUseSkill?: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [detail, setDetail] = React.useState<SharedSkillEntry | null>(null);
  const [loading, setLoading] = React.useState(canReadDetails);
  React.useEffect(() => {
    if (!canReadDetails) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        const res = await apiFetch(`/api/agents/skills/${encodeURIComponent(skillIdFromRef(skill.id))}`, { signal: ctrl.signal });
        if (!res.ok) return;
        const body = await res.json() as { skill?: SharedSkillEntry };
        if (!ctrl.signal.aborted) setDetail(body.skill ?? null);
      } catch {
        // The assigned skill can still be selected when its description is unavailable.
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch, canReadDetails, skill.id]);
  return (
    <>
      <DialogHeader className="pr-12">
        <DialogTitle>{detail?.name || skill.name}</DialogTitle>
        <DialogDescription className="break-all font-mono">{skillIdFromRef(skill.id)}</DialogDescription>
      </DialogHeader>
      <div className="px-5 pb-5 pt-2">
        {loading ? <Skeleton className="h-16 w-full" /> : (
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
            {detail?.description || t("No skill description available.")}
          </p>
        )}
      </div>
      {onUseSkill ? <DialogFooter><Button onClick={onUseSkill}><SkillsIcon className="size-4" />{t("Use this skill")}</Button></DialogFooter> : null}
    </>
  );
}
