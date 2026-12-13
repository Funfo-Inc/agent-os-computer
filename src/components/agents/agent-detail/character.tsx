"use client";

import { FolderOpen } from "lucide-react";
import { MemoryIcon, SkillsIcon, ToolsIcon } from "@/components/icons/emblems";
import * as React from "react";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import type { AgentEditorSave } from "../types";
import { stripCommunicationRulesFromWorkflow } from "../utils";
import { AgentEditorError } from "./editor-error";

export function AgentCharacter({ agent, onSave }: { agent: Agent; onSave: AgentEditorSave }) {
  const t = useT();
  const communicationRules =
    agent.communicationRules?.trim() ??
    [
      "Before starting a tool-heavy or multi-step task, briefly tell the user what you are about to do.",
      "Before long-running commands or batches of tool calls, send a one-sentence progress update explaining the current phase and why it is needed.",
      "Do not silently chain tool calls when the user would otherwise see only tool cards; keep updates concise and avoid narrating obvious single-step actions.",
    ].join("\n");
  const storedWorkflow = stripCommunicationRulesFromWorkflow(
    agent.instructions ?? "",
    communicationRules,
  );
  const [name, setName] = React.useState(agent.name);
  const [description, setDescription] = React.useState(agent.description ?? "");
  const [instructions, setInstructions] = React.useState(storedWorkflow);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setName(agent.name);
    setDescription(agent.description ?? "");
    setInstructions(storedWorkflow);
  }, [agent, storedWorkflow]);

  // Identity only. The lists this tab does not edit are left OUT of the patch
  // — see the note on `AgentEditorSave` — so an edit here cannot revert them.
  const save = React.useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave({
        name: name.trim(),
        description,
        instructions,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [description, instructions, name, onSave]);

  const dirty =
    name !== agent.name ||
    description !== (agent.description ?? "") ||
    instructions !== storedWorkflow;
  const systemPrompt = communicationRules
    ? `${communicationRules}\n\n${instructions}`
    : instructions;

  return (
    <SectionCard
      title={t("Character")}
      action={
        <div className="flex items-center gap-2">
          {dirty ? (
            <span className="text-xs text-muted-foreground">{t("Unsaved changes")}</span>
          ) : null}
          <Button size="sm" onClick={save} disabled={saving || !name.trim() || !dirty}>
            {saving ? t("Saving...") : t("Save character")}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <AgentEditorError error={error} />

        <div className="space-y-3">
          <h3 className="text-sm font-medium">{t("Identity")}</h3>
          <label className="space-y-1.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t("Display name")}</span>
              <span
                className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
                title={t("Fixed ID used in URLs and API calls")}
              >
                <span>{t("Slug")}</span>
                <span className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
                  {agent.id}
                </span>
                <Badge variant="outline" className="h-4 px-1 text-[10px]">
                  {t("Read-only")}
                </Badge>
              </span>
            </div>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Leader"
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="text-xs font-medium text-muted-foreground">{t("Short description")}</span>
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("One sentence telling teammates when to pick this agent.")}
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              {t("Instructions")}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                workflow
              </code>
            </h3>
            <span className="text-xs text-muted-foreground">
              {t("{count} chars", { count: instructions.length })} ·{" "}
              {t("system prompt {count} chars", { count: systemPrompt.length })}
            </span>
          </div>
          <textarea
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={t("Describe this agent's role, workflow, voice, and boundaries.")}
            className="min-h-56 w-full rounded-md border bg-background px-3 py-2 text-sm leading-6 shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <p className="text-xs text-muted-foreground">
            {t("Saved as this agent's editable instructions. The agent computer prepends shared communication rules to form the final system prompt.")}
          </p>
        </div>

        <div className="rounded-md border bg-muted/10 p-3">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {t("Always available")}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge variant="secondary" className="gap-1.5">
              <MemoryIcon className="size-3" /> {t("Observational memory")}
            </Badge>
            <Badge variant="secondary" className="gap-1.5">
              <FolderOpen className="size-3" /> {t("Per-user workspace")}
            </Badge>
            <Badge variant="secondary" className="gap-1.5">
              <ToolsIcon className="size-3" /> {t("{count} tools", { count: agent.toolNames?.length ?? 0 })}
            </Badge>
            <Badge variant="secondary" className="gap-1.5">
              <SkillsIcon className="size-3" /> {t("{count} skills", { count: agent.skillNames?.length ?? 0 })}
            </Badge>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}
