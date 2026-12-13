"use client";

import * as React from "react";
import toast from "react-hot-toast";

import { AgentAvatarStackButton } from "@/components/agent-art/agent-avatar-stack-button";
import type { ComposerPromptPreview } from "@/components/chat/composer-prompt-preview";
import { useT } from "@/lib/i18n";
import { useRuntimeAgents } from "@/components/chat/hooks";

import { DiscussionToggleButton, useDiscussionUrlParam } from "./anchor-discussion";
import { AnchorDiscussionWindow } from "./anchor-discussion-window";
import { useDockAgents } from "./discussion-hooks";
import { ProjectAgentEntry, type ProjectAgentEntryOptions } from "./project-agent-entry";
import { useProject, useProjectManagerHandoff } from "./project-hooks";
import { projectCreationAgent } from "./project-creation-agent";
import type { SelectionAgent, SelectionQuote, SelectionQuoteSeed } from "@/lib/discussion/selection-quotes";

type DockAgent = { slug: string; name: string };
type ConversationStarter = { recipient: DockAgent; promptPreview?: ComposerPromptPreview };

/** One conversation, one button. The faces identify who can help; picking an
 * individual recipient happens inside the discussion's composer. */
export function DiscussionAvatarButton({
  agents,
  open,
  onToggle,
}: {
  agents: DockAgent[];
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  const t = useT();
  if (agents.length === 0) return <DiscussionToggleButton open={open} onToggle={onToggle} />;

  return (
    <AgentAvatarStackButton
      agents={agents}
      label={open ? t("Close discussion") : t("Open discussion")}
      tooltipTitle={t("Discussion")}
      open={open}
      onClick={onToggle}
    />
  );
}

/** Shared entry point for pages, tables, apps, tasks, and the project overview. */
export function useAnchorDiscussionDock({
  projectId,
  anchor,
  hidden = false,
  entry: entryOptions,
}: {
  projectId: string;
  /** The conversation this surface opens; null hides its entry point. */
  anchor: { kind: string; ref: string; label?: string | null } | null;
  /** Keep the toolbar clear while its artifact is loading or unavailable. */
  hidden?: boolean;
  entry?: ProjectAgentEntryOptions;
}): {
  toggle: React.ReactNode;
  entry: React.ReactNode;
  window: React.ReactNode;
  startConversation: (starter: ConversationStarter) => void;
  addSelection: ((quote: Omit<SelectionQuote, "id">, recipient?: SelectionAgent) => void) | null;
} {
  const t = useT();
  const scope = JSON.stringify([projectId, anchor?.kind, anchor?.ref]);
  const [open, setOpen] = useDiscussionUrlParam(entryOptions?.sidebar, scope);
  const [inlineHost, setInlineHost] = React.useState<HTMLDivElement | null>(null);
  const [starter, setStarter] = React.useState<(ConversationStarter & { scope: string; key: string }) | null>(null);
  const startConversation = React.useCallback((next: ConversationStarter) => {
    setStarter({ ...next, scope, key: crypto.randomUUID() });
    setOpen(true);
  }, [scope, setOpen]);
  const [selection, setSelection] = React.useState<{ scope: string; quote: NonNullable<SelectionQuoteSeed["seedSelection"]> } | null>(null);
  const addSelection = React.useCallback((quote: Omit<SelectionQuote, "id">, recipient?: SelectionAgent) => {
    setSelection({ scope, quote: { ...quote, recipient, id: crypto.randomUUID() } });
    setOpen(true);
  }, [scope, setOpen]);
  const consumeSelection = React.useCallback((id: string) => {
    setSelection(current => current?.quote.id === id ? null : current);
  }, []);
  const agents = useDockAgents(anchor ? projectId : null);
  const { agents: runtimeAgents } = useRuntimeAgents();
  const ownManager = projectCreationAgent(runtimeAgents);
  const { detail } = useProject(projectId);
  const { resolveProjectManager, resolving } = useProjectManagerHandoff(projectId);
  const addManager = async () => {
    if (resolving) return;
    try { startConversation({ recipient: await resolveProjectManager() }); }
    catch { toast.error(t("Could not reach your Project Manager.")); }
  };

  const currentStarter = starter?.scope === scope ? starter : null;
  if (!anchor) return { toggle: null, entry: null, window: null, addSelection: null, startConversation };
  return {
    startConversation,
    addSelection: hidden ? null : addSelection,
    entry: entryOptions && !hidden ? (
      <ProjectAgentEntry {...entryOptions} open={open} onOpen={() => setOpen(true)} hostRef={setInlineHost}>
        {ownManager && detail?.can_write && !agents.some((agent) => agent.slug === ownManager.slug) && (
          <button type="button" disabled={resolving} onClick={() => void addManager()} className="mt-3 rounded-md px-2 py-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50">
            {t("Add my Project Manager")}
          </button>
        )}
      </ProjectAgentEntry>
    ) : null,
    toggle: hidden ? null : (
      <DiscussionAvatarButton agents={agents} open={open} onToggle={() => setOpen(!open)} />
    ),
    window: (
      <AnchorDiscussionWindow
        inlineHost={entryOptions && !hidden ? inlineHost : undefined}
        onOpen={() => setOpen(true)}
        suggestions={entryOptions?.suggestions}
        open={open && !hidden}
        onClose={() => setOpen(false)}
        projectId={projectId}
        anchorKind={anchor.kind}
        anchorRef={anchor.ref}
        anchorLabel={anchor.label}
        title={anchor.label}
        seedMention={currentStarter ? { kind: "agent", ref: currentStarter.recipient.slug, label: currentStarter.recipient.name } : null}
        seedKey={currentStarter?.key ?? null}
        promptPreview={currentStarter?.promptPreview ?? null}
        seedSelection={selection?.scope === scope ? selection.quote : null}
        onSelectionConsumed={consumeSelection}
      />
    ),
  };
}
