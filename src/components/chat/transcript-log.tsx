"use client";

import { Paperclip } from "lucide-react";

import { ToolsIcon } from "@/components/icons/emblems";
import { TaskFeedMarkdown } from "@/components/tasks/task-activity-feed";
import { useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * The read-only transcript rows the agent page's Run history draws, shared
 * with the chat page's view of another person's chat under "Share chat
 * history" — one look for "a chat you can read but not take part in".
 * Fed by `GET /api/chat/sessions/<id>/messages?limit=…&lazyAttachments=1`.
 */

export type LogAttachment = {
  driveObjectId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
  downloadUrl?: string;
};

export type LogMessage = {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  created_at: string;
  sender_label?: string | null;
  tool_call?: { name: string } | null;
  attachments?: LogAttachment[];
};

export function formatLogTimestamp(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function LogTranscriptRow({
  message,
  agentName,
  userName,
}: {
  message: LogMessage;
  agentName: string;
  /**
   * Who wrote the user messages that carry no sender label. The transcript
   * labels only a message from someone other than the chat's owner, so
   * another person's chat names its owner here instead of "User".
   */
  userName?: string;
}) {
  const t = useT();

  if (message.tool_call) {
    return (
      <div className="flex items-center gap-1.5 pl-1 text-[11px] text-muted-foreground">
        <ToolsIcon className="size-3 shrink-0" />
        <span className="truncate">
          {t("Used tool: {name}", { name: message.tool_call.name })}
        </span>
      </div>
    );
  }

  const attachments = (message.attachments ?? []).filter((a) =>
    Boolean(a.downloadUrl),
  );

  // Drop empty assistant placeholders (e.g. tool-only turns already rendered
  // above) so the transcript doesn't show blank bubbles — but keep turns that
  // carry an attachment even when their text is empty.
  if (!message.content.trim() && attachments.length === 0) return null;

  const isUser = message.role === "user";
  const author = isUser
    ? message.sender_label?.trim() || userName || t("User")
    : message.role === "assistant"
      ? agentName
      : t("System");

  return (
    <div className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
      <span className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {author}
      </span>
      <div
        className={cn(
          "flex max-w-[85%] flex-col gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed",
          isUser
            ? "bg-primary/10 text-foreground"
            : "border bg-card text-foreground",
        )}
      >
        {message.content.trim() ? (
          message.role === "assistant" ? (
            // Same convention as the discussion surface: an agent's reply is
            // Markdown it authored, so render it (with `projects/…` citations
            // linkified); a human's message stays verbatim plain text.
            <TaskFeedMarkdown text={message.content} />
          ) : (
            <span className="whitespace-pre-wrap break-words">
              {message.content}
            </span>
          )
        ) : null}
        {attachments.map((attachment, index) => (
          <LogAttachmentView
            key={`${attachment.driveObjectId || attachment.filename}-${index}`}
            attachment={attachment}
          />
        ))}
      </div>
      <span className="px-1 text-[10px] text-muted-foreground/70">
        {formatLogTimestamp(message.created_at)}
      </span>
    </div>
  );
}

function LogAttachmentView({ attachment }: { attachment: LogAttachment }) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const raw = attachment.downloadUrl;
  if (!raw) return null;

  // Lazy attachment refs come back as workspace-relative API paths; give them
  // the `/api/w/<slug>` prefix the workspace API expects. Cookie auth rides
  // along, so plain <img>/<a> requests work without fetch headers.
  const url = raw.startsWith("/api/") ? workspaceApiPath(workspaceSlug, raw) : raw;

  if (attachment.mimeType.startsWith("image/")) {
    // Transcript images can be data URLs or lazy same-origin fetches, which
    // next/image rejects/can't optimize — render a plain <img>.
    return (
      <img // eslint-disable-line @next/next/no-img-element
        src={url}
        alt={attachment.filename || t("Attached image")}
        loading="lazy"
        className="max-h-64 w-auto max-w-full rounded-md border object-contain"
      />
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-[11px] text-foreground hover:bg-muted/60"
    >
      <Paperclip className="size-3 shrink-0" />
      <span className="truncate">{attachment.filename || t("Attachment")}</span>
    </a>
  );
}
