"use client";

import { ArrowUp, CornerDownRight, ListOrdered, Loader2, Paperclip, Pencil, X } from "lucide-react";
import * as React from "react";

import {
  queuedMessagePreview,
  queuedRowAction,
  type QueuedAhead,
  type QueuedComposerMessage,
} from "@/lib/chat/composer-queue";
import { useT } from "@/lib/i18n";

export type ComposerQueueContextValue = {
  entries: QueuedComposerMessage[];
  /** What a queued row can do ahead of its turn right now (`queuedAhead`). */
  ahead: QueuedAhead;
  /**
   * Send this entry ahead of its turn. The row's Steer: into the reply in
   * progress when it can take the message, otherwise by stopping that reply
   * and sending. With no reply running, the row's Send now.
   */
  onSendNow: (id: string) => void;
  /** Pull the entry back into the composer. */
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
};

const ComposerQueueContext = React.createContext<ComposerQueueContextValue | null>(
  null,
);

/**
 * Publishes the thread's queued messages to whichever input slot is mounted.
 * By context, because CopilotKit's `input` slot has to be a module-level
 * component (a slot whose identity changes remounts the composer and eats
 * focus), so nothing dynamic can reach it as a prop.
 */
export function ComposerQueueProvider({
  value,
  children,
}: {
  value: ComposerQueueContextValue;
  children: React.ReactNode;
}) {
  return (
    <ComposerQueueContext.Provider value={value}>
      {children}
    </ComposerQueueContext.Provider>
  );
}

/**
 * The messages above the composer while the agent is still replying, in two
 * groups, each oldest first.
 *
 * Steering: on their way INTO the reply in progress. The agent reads each at
 * its next step, and the row leaves the moment it does (the message is in the
 * transcript then, where it was read). Nothing to do with these but wait, so
 * they carry no actions.
 *
 * Queued: waiting BEHIND the reply, in the order they will go out. Each row
 * is a receipt with three ways out: Steer (into the reply; where the reply
 * cannot take the message, it is stopped and the message sent), edit it (back
 * into the composer), or drop it.
 *
 * Renders nothing while there are none, so it costs the input slots nothing
 * to include it unconditionally.
 */
export function ComposerQueueRows() {
  const ctx = React.useContext(ComposerQueueContext);
  const t = useT();
  if (!ctx || ctx.entries.length === 0) return null;
  const steering = ctx.entries.filter((entry) => entry.steer);
  const queued = ctx.entries.filter((entry) => !entry.steer);
  return (
    <div
      className="agent-os-composer-queue pointer-events-auto"
      data-testid="agent-os-composer-queue"
    >
      <div className="@container/queue agent-os-composer-queue-surface divide-y divide-border/50 rounded-xl border border-border/60 bg-muted/35 px-2 py-1">
        {steering.length > 0 ? (
          <div className="flex items-start gap-2" data-testid="agent-os-composer-steering">
            <div
              className="flex h-8 shrink-0 items-center gap-1.5 pl-1 text-xs text-muted-foreground [@media(pointer:coarse)]:h-10"
              title={t("The agent reads this at its next step")}
            >
              <CornerDownRight aria-hidden className="size-3.5" />
              <span>{t("Steering · {count}", { count: steering.length })}</span>
            </div>
            <div role="list" aria-label={t("Messages on their way into the reply")} className="min-w-0 flex-1 divide-y divide-border/50 overflow-y-auto [max-height:6rem]">
              {steering.map((entry) => (
                <SteeringMessageRow key={entry.id} entry={entry} />
              ))}
            </div>
          </div>
        ) : null}
        {queued.length > 0 ? (
          <div className="flex items-start gap-2">
            <div
              className="flex h-8 shrink-0 items-center gap-1.5 pl-1 text-xs text-muted-foreground [@media(pointer:coarse)]:h-10"
              title={t("Sends when the agent finishes its reply")}
            >
              <ListOrdered aria-hidden className="size-3.5" />
              <span>{t("Queued · {count}", { count: queued.length })}</span>
            </div>
            <div role="list" aria-label={t("Queued messages")} className="min-w-0 flex-1 divide-y divide-border/50 overflow-y-auto [max-height:10rem]">
              {queued.map((entry) => (
                <QueuedMessageRow
                  key={entry.id}
                  entry={entry}
                  action={queuedRowAction(ctx.ahead, entry)}
                  onSendNow={() => ctx.onSendNow(entry.id)}
                  onEdit={() => ctx.onEdit(entry.id)}
                  onRemove={() => ctx.onRemove(entry.id)}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A message the reply in progress has been handed and has not read yet. */
function SteeringMessageRow({ entry }: { entry: QueuedComposerMessage }) {
  const t = useT();
  const preview = queuedMessagePreview(entry);
  return (
    <div role="listitem" className="flex h-8 min-w-0 items-center gap-1 text-sm [@media(pointer:coarse)]:h-10">
      <span className="min-w-0 flex-1 truncate px-1 text-foreground/85" title={preview}>{preview}</span>
      <span
        role="status"
        aria-label={t("Waiting for the agent to read it")}
        title={t("Waiting for the agent to read it")}
        className="inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground"
      >
        <Loader2 aria-hidden className="size-3.5 animate-spin" />
      </span>
    </div>
  );
}

const actionButtonClass =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const iconButtonClass = `${actionButtonClass} size-8 [@media(pointer:coarse)]:size-10`;

function QueuedMessageRow({
  entry,
  action,
  onSendNow,
  onEdit,
  onRemove,
}: {
  entry: QueuedComposerMessage;
  /** What the row's third button does (`QueuedAhead`); `none` leaves it out. */
  action: QueuedAhead;
  onSendNow: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const preview = queuedMessagePreview(entry);
  // Steer says what it does to the reply: joins it, or stops it and sends.
  const sendAheadLabel =
    action === "steer"
      ? t("Send this into the reply in progress")
      : action === "restart"
        ? t("Stop the current reply and send this now")
        : t("Send now");
  return (
    <div
      role="listitem"
      className="flex min-w-0 items-center gap-0.5 text-sm"
    >
      <span className="min-w-0 flex-1 truncate px-1 text-foreground/85" title={preview}>{preview}</span>
      {entry.attachments.length > 0 ? (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground"
          aria-label={t("{count} files", { count: entry.attachments.length })}
          title={entry.attachments.map((attachment) => attachment.filename).join("\n")}
        >
          <Paperclip aria-hidden className="size-3" />
          {entry.attachments.length}
        </span>
      ) : null}
      <button
        type="button"
        onClick={onEdit}
        aria-label={t("Edit")}
        title={t("Move back to the composer")}
        className={iconButtonClass}
      >
        <Pencil aria-hidden className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("Remove")}
        title={t("Remove from queue")}
        className={iconButtonClass}
      >
        <X aria-hidden className="size-3.5" />
      </button>
      {action !== "none" ? (
        <button
          type="button"
          onClick={onSendNow}
          data-queued-action={action}
          aria-label={sendAheadLabel}
          title={sendAheadLabel}
          className={`${actionButtonClass} h-8 min-w-8 gap-1 px-2 text-xs font-medium text-foreground/75 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:min-w-10`}
        >
          {action === "send" ? (
            <ArrowUp aria-hidden className="size-3.5" />
          ) : (
            <CornerDownRight aria-hidden className="size-3.5" />
          )}
          <span className="hidden @[36rem]/queue:inline">{action === "send" ? t("Send now") : t("Steer")}</span>
        </button>
      ) : null}
    </div>
  );
}
