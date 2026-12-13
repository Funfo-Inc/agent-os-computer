"use client";

import { ArrowLeft, ChevronRight, CircleDot, FileUp, FolderOpen } from "lucide-react";
import * as React from "react";

import { DriveAttachmentBrowser } from "@/components/chat/drive-attachment-picker";
import { AgentIcon, ProjectsIcon } from "@/components/icons/emblems";
import { ProjectAttachmentBrowser } from "@/components/chat/project-attachment-picker";
import { WorkspaceAttachmentBrowser } from "@/components/chat/workspace-attachment-picker";
import type { ChatMessageAttachment } from "@/components/shell/types";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * The composer's unified attachment popup. Layer 1 lists the four sources
 * (device upload / Drive / a project's files / another agent's workspace);
 * picking one swaps the SAME popup to that source's file browser (layer 2)
 * with a Back header. Replaces the former right-side sheets so attaching
 * never covers the conversation.
 *
 * Host-agnostic on purpose: every browser resolves its pick to a
 * `ChatMessageAttachment` (a Drive object), so any composer that can take a
 * Drive pick — the agent chat's, the feed's — hosts this popup unchanged.
 * `attachContext` names the surface so copies land in its Drive folder.
 *
 * The popup anchors to whatever `trigger` element the host composer renders
 * (the "+" button in a thread, the paperclip chip on the start page).
 */

type SourceView = "menu" | "drive" | "projects" | "workspace";

export function AttachmentSourcePopover({
  trigger,
  tooltip,
  onAddFile,
  currentAgentSlug,
  selectedDriveIds,
  onSelect,
  attachContext,
  requestView,
  onRequestHandled,
  menuFooter,
  onRecordMeeting,
}: {
  /** Element the popup anchors to; receives the trigger props. */
  trigger: React.ReactElement<Record<string, unknown>>;
  /** Optional tooltip text shown on the trigger. */
  tooltip?: string;
  /** Opens the native file dialog (device upload). Omit to hide the row. */
  onAddFile?: () => void;
  /** Slug of the agent the chat is with — excluded from workspace sources. */
  currentAgentSlug?: string | null;
  /** Drive object ids already attached to the draft (shown as "Added"). */
  selectedDriveIds: Set<string>;
  onSelect: (attachment: ChatMessageAttachment) => void;
  /**
   * Which surface's Drive folder receives copied-in files (project assets,
   * agent-workspace lifts): "Chat uploads" by default, the feed's dedicated
   * "Feed uploads" when the feed composer hosts the popup.
   */
  attachContext?: "chat" | "feed";
  /**
   * Programmatic open request (e.g. the composer's slash menu): when set,
   * the popup opens straight on that source's browser. Acknowledge via
   * `onRequestHandled` so the same request can fire again later.
   */
  requestView?: Exclude<SourceView, "menu"> | null;
  onRequestHandled?: () => void;
  /** Additional controls shown only beneath the source menu, never a file browser. */
  menuFooter?: React.ReactNode;
  /**
   * Opens the meeting recorder. Only agents that can transcribe a meeting get
   * it (`canRecordMeetings`); omit to hide the row.
   */
  onRecordMeeting?: () => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<SourceView>("menu");
  // The active browser reports whether it's showing a file preview beside its
  // list; the popup grows to make room for it (see `attachment-picker-preview`).
  const [previewOpen, setPreviewOpen] = React.useState(false);

  React.useEffect(() => {
    if (!requestView) return;
    setView(requestView);
    setOpen(true);
    onRequestHandled?.();
  }, [onRequestHandled, requestView]);

  // Each source browser owns its own preview state, so leaving one shrinks
  // the popup back to list width.
  React.useEffect(() => {
    setPreviewOpen(false);
  }, [view]);

  const handleOpenChange = React.useCallback((next: boolean) => {
    setOpen(next);
    // Reopening always starts at the source menu.
    if (!next) setView("menu");
  }, []);

  const close = React.useCallback(() => handleOpenChange(false), [handleOpenChange]);

  const sourceTitle =
    view === "drive"
      ? t("Load from Drive")
      : view === "projects"
        ? t("Attach from project")
        : t("Attach from agent workspace");

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger render={<PopoverTrigger render={trigger} />} />
          <TooltipContent side="top" sideOffset={6}>
            {tooltip}
          </TooltipContent>
        </Tooltip>
      ) : (
        <PopoverTrigger render={trigger} />
      )}
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className={cn(
          "p-0 transition-[width,height] duration-150",
          view === "menu"
            ? "w-64"
            : previewOpen
              ? "flex h-[min(560px,80vh)] w-[min(880px,calc(100vw-2rem))] flex-col"
              : "flex h-[min(440px,70vh)] w-[380px] flex-col",
        )}
      >
        {/*
          The popup DOM lives in a portal, but this component tree is
          rendered INSIDE the composer (CopilotKit's input container), and
          React synthetic events bubble through the REACT tree, not the DOM.
          Without this fence, clicking the search <input> bubbles into
          CopilotKit's container onClick — which focuses the chat textarea
          for any click that isn't on a <button> — so focus is yanked out of
          the popup and keystrokes land in the composer. Kill all pointer /
          key / focus bubbling at the popup boundary.
        */}
        <div
          className="contents"
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onKeyUp={(event) => event.stopPropagation()}
          onFocus={(event) => event.stopPropagation()}
        >
        {view === "menu" ? (
          <div className="p-1">
            {onAddFile ? (
              <SourceRow
                icon={<FileUp className="size-3.5" />}
                label={t("Upload from device")}
                onClick={() => {
                  close();
                  onAddFile();
                }}
              />
            ) : null}
            <SourceRow
              icon={<FolderOpen className="size-3.5" />}
              label={t("Load from Drive")}
              chevron
              onClick={() => setView("drive")}
            />
            <SourceRow
              icon={<ProjectsIcon className="size-3.5 shrink-0" />}
              label={t("Attach from project")}
              chevron
              onClick={() => setView("projects")}
            />
            <SourceRow
              icon={<AgentIcon className="size-3.5 shrink-0" />}
              label={t("Attach from agent workspace")}
              chevron
              onClick={() => setView("workspace")}
            />
            {onRecordMeeting ? (
              <div className="mt-1 border-t pt-1">
                <SourceRow
                  icon={<CircleDot className="size-3.5 text-destructive" />}
                  label={t("Record a meeting")}
                  onClick={() => {
                    close();
                    onRecordMeeting();
                  }}
                />
              </div>
            ) : null}
            {menuFooter ? (
              <div className="mt-1 border-t pt-1">{menuFooter}</div>
            ) : null}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setView("menu")}
              >
                <ArrowLeft className="size-3" />
                {t("Back")}
              </button>
              <span className="truncate text-sm font-medium">{sourceTitle}</span>
            </div>
            {view === "drive" ? (
              <DriveAttachmentBrowser
                selectedIds={selectedDriveIds}
                onSelect={onSelect}
                onDone={close}
                onPreviewOpenChange={setPreviewOpen}
              />
            ) : view === "projects" ? (
              <ProjectAttachmentBrowser
                attachContext={attachContext}
                onSelect={onSelect}
                onDone={close}
              />
            ) : (
              <WorkspaceAttachmentBrowser
                currentAgentSlug={currentAgentSlug}
                attachContext={attachContext}
                onSelect={onSelect}
                onDone={close}
                onPreviewOpenChange={setPreviewOpen}
              />
            )}
          </>
        )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SourceRow({
  icon,
  label,
  chevron,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  chevron?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {chevron ? <ChevronRight className="size-3.5 text-muted-foreground" /> : null}
    </button>
  );
}
