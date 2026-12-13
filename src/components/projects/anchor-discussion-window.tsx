"use client";

import type * as React from "react";

import { AgentAvatarStack } from "@/components/agent-art/agent-avatar-stack-button";
import type { ComposerPromptPreview } from "@/components/chat/composer-prompt-preview";
import type { MentionKind } from "@/lib/projects/mentions";
import type { SelectionQuoteSeed } from "@/lib/discussion/selection-quotes";

import { AnchorDiscussionBody, AnchorDiscussionHeader } from "./anchor-discussion";
import { useDockAgents } from "./discussion-hooks";
import { DiscussionWindow } from "./discussion-window";

/** An artifact's shared discussion in the common dock/floating window. The
 * header shows the agents who can answer here — the faces on the button
 * that opened it — under the artifact's name. */
export function AnchorDiscussionWindow({
  open, onClose, projectId, anchorKind, anchorRef, anchorLabel, title, seedMention, seedKey, promptPreview, seedSelection, onSelectionConsumed,
  inlineHost, onOpen, suggestions,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  anchorKind: string;
  anchorRef: string;
  anchorLabel?: string | null;
  title?: string | null;
  seedMention?: { kind: MentionKind; ref: string; label: string } | null;
  seedKey?: string | null;
  /** A starter request pinned above the composer (see `DiscussionComposer`). */
  promptPreview?: ComposerPromptPreview | null;
  inlineHost?: HTMLElement | null;
  onOpen?: () => void;
  suggestions?: readonly string[];
} & SelectionQuoteSeed): React.ReactElement {
  const agents = useDockAgents(projectId);
  const names = agents.map((agent) => agent.name).join(" · ");
  return (
    <DiscussionWindow open={open} storageId={anchorKind} title={title} inlineHost={inlineHost}>
      {(headerProps) => (
        <AnchorDiscussionBody
          inline={inlineHost !== undefined && !open}
          onOpen={onOpen}
          suggestions={suggestions}
          key={JSON.stringify([projectId, anchorKind, anchorRef])}
          projectId={projectId}
          anchorKind={anchorKind}
          anchorRef={anchorRef}
          anchorLabel={anchorLabel}
          seedMention={seedMention}
          seedKey={seedKey}
          promptPreview={promptPreview}
          seedSelection={seedSelection}
          onSelectionConsumed={onSelectionConsumed}
          header={(view) => (
            <AnchorDiscussionHeader
              {...headerProps}
              returnToPage={inlineHost !== undefined}
              title={title}
              avatar={agents.length > 0 ? <AgentAvatarStack agents={agents} /> : undefined}
              subtitle={names ? <span title={names}>{names}</span> : undefined}
              view={view}
              onClose={onClose}
            />
          )}
        />
      )}
    </DiscussionWindow>
  );
}
