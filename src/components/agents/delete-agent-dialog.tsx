"use client";

import * as React from "react";
import { Loader2, Trash2 } from "lucide-react";

import {
  useWorkspaceMembers,
  type WorkspaceMember,
} from "@/components/agents/canvas/use-workspace-members";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { agentDeleteConfirmMatches, agentDeleteConfirmText } from "@/lib/agents/delete-confirm";
import { useT } from "@/lib/i18n";

export type DeleteAgentTarget = {
  name: string;
  handle: string;
  isOwner?: boolean;
  ownerUserId?: string | null;
};

/**
 * The one "Delete agent?" dialog, for the agent page and the All agents list.
 * Deleting is permanent, so the agent's name has to be typed first. An agent
 * computer owner/admin may delete an agent someone else owns. When they do,
 * the dialog says whose it is, and the owner gets an `agent_deleted`
 * notification (DELETE /api/agents/[agentId]).
 */
export function DeleteAgentDialog({
  agent,
  deleting,
  onCancel,
  onConfirm,
}: {
  /** The agent to delete; null keeps the dialog closed. */
  agent: DeleteAgentTarget | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  // Loaded while the dialog is still closed, so the owner's name is there the
  // moment it opens instead of swapping in under the confirmation field.
  const { members } = useWorkspaceMembers();
  return (
    <Dialog
      open={agent !== null}
      onOpenChange={(open) => {
        if (!open && !deleting) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-md">
        {/* Keyed so the typed confirmation never carries over to another agent. */}
        {agent ? (
          <DeleteAgentDialogBody
            key={agent.handle}
            agent={agent}
            members={members}
            deleting={deleting}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DeleteAgentDialogBody({
  agent,
  members,
  deleting,
  onCancel,
  onConfirm,
}: {
  agent: DeleteAgentTarget;
  members: WorkspaceMember[];
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const [typed, setTyped] = React.useState("");
  const expected = agentDeleteConfirmText(agent);
  const confirmed = agentDeleteConfirmMatches(typed, expected);
  const othersAgent = agent.isOwner === false && Boolean(agent.ownerUserId);
  const owner = othersAgent ? members.find((m) => m.userId === agent.ownerUserId) : null;
  const ownerLabel = owner?.name || owner?.email || null;

  const submit = () => {
    if (confirmed && !deleting) onConfirm();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Delete agent?")}</DialogTitle>
        <DialogDescription>
          {t(
            "This permanently removes {name} ({handle}) from the agent computer and deletes its chat history (its observability traces are kept). This can't be undone.",
            { name: agent.name, handle: agent.handle },
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-3 px-5 pb-4">
        {othersAgent ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
            {ownerLabel
              ? t("This agent belongs to {owner}. They'll be notified that you deleted it.", {
                  owner: ownerLabel,
                })
              : t("This agent belongs to another member. They'll be notified that you deleted it.")}
          </p>
        ) : null}
        <label className="block space-y-1.5">
          <span className="text-xs text-muted-foreground">
            {t('Type "{name}" to confirm.', { name: expected })}
          </span>
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={expected}
            className="text-sm"
            disabled={deleting}
            autoFocus
            autoComplete="off"
            onKeyDown={(e) => {
              // Enter mid-composition commits the IME, not the delete.
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
      </div>

      <DialogFooter className="gap-2 sm:gap-2">
        <Button variant="outline" onClick={onCancel} disabled={deleting}>
          {t("Cancel")}
        </Button>
        <Button
          variant="destructive"
          className="gap-1.5"
          onClick={submit}
          disabled={deleting || !confirmed}
        >
          {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
          {t("Delete agent")}
        </Button>
      </DialogFooter>
    </>
  );
}
