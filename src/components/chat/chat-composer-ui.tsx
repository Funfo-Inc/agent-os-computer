"use client";

import type { Attachment as CopilotAttachment } from "@copilotkit/react-core/v2";
import { CircleDashed, Plus } from "lucide-react";
import type { ReactNode } from "react";

import { AttachmentSourcePopover } from "@/components/chat/attachment-source-popover";
import type { ChatMessageAttachment } from "@/components/shell/types";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type AgentOsAddMenuButtonProps = {
  onAddFile?: () => void;
  /** Slug of the agent the chat is with — excluded from workspace sources. */
  currentAgentSlug?: string | null;
  attachContext?: "chat" | "feed";
  /** Drive object ids already attached to the draft (shown as "Added"). */
  selectedDriveIds?: Set<string>;
  onSelectAttachment?: (attachment: ChatMessageAttachment) => void;
  /** Programmatic popup-open request (slash menu); see AttachmentSourcePopover. */
  requestView?: "drive" | "workspace" | null;
  onRequestHandled?: () => void;
  /** Optional composer preferences beneath the attachment sources. */
  menuFooter?: ReactNode;
  /** Opens the meeting recorder; omit to hide "Record a meeting". */
  onRecordMeeting?: () => void;
  toolsMenu?: unknown;
  disabled?: boolean;
  className?: string;
};

/**
 * The composer's "+" button. Opens the two-layer attachment popup
 * (`AttachmentSourcePopover`): layer 1 = sources, layer 2 = the picked
 * source's file browser, in the same popup.
 */
export function AgentOsAddMenuButton({
  onAddFile,
  currentAgentSlug,
  attachContext,
  selectedDriveIds,
  onSelectAttachment,
  requestView,
  onRequestHandled,
  menuFooter,
  onRecordMeeting,
  toolsMenu,
  disabled,
  className,
}: AgentOsAddMenuButtonProps) {
  const t = useT();
  const hasTools = Array.isArray(toolsMenu) && toolsMenu.length > 0;
  const hasActions = Boolean(onAddFile || onSelectAttachment || hasTools || menuFooter || onRecordMeeting);
  const isDisabled = disabled || !hasActions;
  const label = t(menuFooter ? "Add files and more" : "Add attachment");
  return (
    <AttachmentSourcePopover
      attachContext={attachContext}
      onAddFile={onAddFile}
      currentAgentSlug={currentAgentSlug}
      selectedDriveIds={selectedDriveIds ?? new Set()}
      onSelect={(attachment) => onSelectAttachment?.(attachment)}
      requestView={requestView}
      onRequestHandled={onRequestHandled}
      menuFooter={menuFooter}
      onRecordMeeting={onRecordMeeting}
      tooltip={label}
      trigger={
        <button
          type="button"
          data-testid="copilot-add-menu-button"
          data-slot="copilot-add-menu-button"
          disabled={isDisabled}
          aria-label={label}
          className={cn(
            "agent-os-copilot-add-button inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
            className,
          )}
        >
          <Plus className="size-4" aria-hidden />
        </button>
      }
    />
  );
}

export function formatAgentWorkingName(value: string | null | undefined): string {
  const cleaned = (value ?? "")
    .replace(/^@/, "")
    .replace(/^cv_agent_/, "")
    .trim();
  if (!cleaned || cleaned === "chat") return "Agent";
  return cleaned
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function attachmentDisplayName(attachment: CopilotAttachment): string {
  const item = attachment as CopilotAttachment & {
    file?: { name?: unknown };
    filename?: unknown;
    metadata?: { filename?: unknown; name?: unknown };
    name?: unknown;
  };
  const candidate =
    item.metadata?.filename ??
    item.metadata?.name ??
    item.filename ??
    item.name ??
    item.file?.name;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : "File";
}

export function attachmentStableKey(attachment: CopilotAttachment, index: number): string {
  const item = attachment as CopilotAttachment & { id?: unknown };
  return typeof item.id === "string" && item.id ? item.id : `uploading-${index}`;
}

export function ChatPanelSkeleton() {
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      role="status"
      aria-label="Loading chat messages"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-hidden px-6 py-8">
        <div className="flex justify-end">
          <Skeleton className="h-11 w-64 max-w-[72%] rounded-3xl" />
        </div>
        <div className="max-w-[82%] space-y-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
        <div className="flex justify-end">
          <Skeleton className="h-16 w-80 max-w-[78%] rounded-3xl" />
        </div>
        <div className="max-w-[76%] space-y-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      </div>
      <div className="px-6 pb-5">
        <Skeleton className="h-14 w-full rounded-3xl" />
      </div>
    </div>
  );
}

// Square badge for an attachment that is still uploading. The whole tile
// breathes from 30% → 100% opacity (`animate-agent-os-upload-pulse`) so a batch
// of dropped files reads as "loading" at a glance; it settles to full opacity
// once the file is ready and the badge is swapped for the real chip.
function UploadingBadgeShell({ filename }: { filename: string }) {
  const t = useT();
  return (
    <div
      className="agent-os-uploading-badge pointer-events-auto flex size-[104px] shrink-0 flex-col rounded-xl border bg-background/95 p-2 text-xs shadow-sm backdrop-blur animate-agent-os-upload-pulse motion-reduce:animate-none motion-reduce:opacity-70"
      role="status"
      title={`${filename} • ${t("Uploading…")}`}
    >
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="line-clamp-4 break-all text-left font-medium leading-[1.3] text-foreground">
          {filename}
        </div>
      </div>
      <div className="mt-1 inline-flex w-fit max-w-full items-center gap-1 rounded-md border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
        <CircleDashed className="size-3 shrink-0 animate-spin" />
        {t("Uploading…")}
      </div>
    </div>
  );
}

export function UploadingAttachmentBadge({
  attachment,
}: {
  attachment: CopilotAttachment;
}) {
  return <UploadingBadgeShell filename={attachmentDisplayName(attachment)} />;
}

// Optimistic badge rendered the instant files are dropped/selected, before the
// attachments hook has finished reading each file into its state (which would
// otherwise make the badges pop in one-by-one). Looks identical to the real
// uploading badge, so the swap-over is seamless.
export function PlaceholderAttachmentBadge({ filename }: { filename: string }) {
  return <UploadingBadgeShell filename={filename} />;
}
