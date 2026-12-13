"use client";

import { Activity, Check, CircleDashed, Clock, Folder, FolderPlus, RefreshCw } from "lucide-react";
import * as React from "react";

import type {
  ChatConversation,
  TaskAgentOption,
  TaskAssigneeMember,
  TaskAssigneeSelection,
  TaskCreatePayload,
  TaskPriority,
  TaskStatus,
  TaskTriggerKind,
} from "@/components/shell/types";
import { updateShellUrl } from "@/components/shell/navigation";
import { AssigneePicker } from "@/components/tasks/assignee-picker";
import { primaryAgentId, primaryAssigneeType } from "@/components/tasks/assignees";
import { TaskPriorityDot } from "@/components/tasks/task-badges";
import { TASK_COLUMNS, TASK_CRON_PRESETS, TASK_PRIORITIES } from "@/components/tasks/task-constants";
import { CronBuilderDialog, humanizeCron } from "@/components/tasks/cron-builder";
import { describeCron, describeFolderTrigger, formatTaskDate, priorityLabel, toDateTimeLocal } from "@/components/tasks/task-formatters";
import { useFolderTree } from "@/components/tasks/task-hooks";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useWorkspacePath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function TaskCreateDialog({
  open,
  onOpenChange,
  runtimeConversations,
  runtimeAgentsLoading,
  members,
  callerUserId,
  membersLoading,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  runtimeConversations: ChatConversation[];
  runtimeAgentsLoading: boolean;
  members: TaskAssigneeMember[];
  callerUserId: string | null;
  membersLoading: boolean;
  onCreate: (payload: TaskCreatePayload) => Promise<string | null>;
}) {
  const t = useT();
  const toWorkspacePath = useWorkspacePath();
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  // null = auto: scheduled agent tasks default to In progress (status gates
  // execution — a schedule parked in Backlog never fires), plain tasks to
  // Backlog. Picking from the dropdown makes the choice explicit.
  const [status, setStatus] = React.useState<TaskStatus | null>(null);
  const [priority, setPriority] = React.useState<TaskPriority>("medium");
  const [assignees, setAssignees] = React.useState<TaskAssigneeSelection[]>([]);
  const [startAt, setStartAt] = React.useState<string | null>(null);
  const [cronExpr, setCronExpr] = React.useState<string | null>(null);
  const [cronBuilderOpen, setCronBuilderOpen] = React.useState(false);
  const [triggerKind, setTriggerKind] = React.useState<TaskTriggerKind>("schedule");
  const [watchFolderId, setWatchFolderId] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { folders, loading: foldersLoading } = useFolderTree();

  React.useEffect(() => {
    if (!open) {
      setTitle("");
      setDescription("");
      setStatus(null);
      setPriority("medium");
      setAssignees(callerUserId ? [{ type: "user", id: callerUserId }] : []);
      setStartAt(null);
      setCronExpr(null);
      setCronBuilderOpen(false);
      setTriggerKind("schedule");
      setWatchFolderId(null);
      setSubmitting(false);
      setError(null);
    }
  }, [callerUserId, open]);

  // Default-select the caller as soon as we know who that is.
  React.useEffect(() => {
    if (assignees.length === 0 && callerUserId) setAssignees([{ type: "user", id: callerUserId }]);
  }, [assignees.length, callerUserId]);

  const agentOptions = React.useMemo(
    () =>
      runtimeConversations
        .map((conversation) =>
          conversation.runtimeAgentId
            ? { id: conversation.runtimeAgentId, label: conversation.title }
            : null,
        )
        .filter(Boolean) as TaskAgentOption[],
    [runtimeConversations],
  );
  const assigneeType = primaryAssigneeType(assignees);
  const assigneeAgentId = primaryAgentId(assignees);
  const effectiveStatus: TaskStatus =
    status ??
    (assigneeAgentId && (startAt || cronExpr || triggerKind === "drive_watch")
      ? "in_progress"
      : "backlog");
  const trimmedTitle = title.trim();
  const driveWatchValid =
    triggerKind !== "drive_watch" ||
    (Boolean(assigneeAgentId) && Boolean(watchFolderId));
  const canSubmit = trimmedTitle.length > 0 && !submitting && driveWatchValid;

  const submit = React.useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const effectiveTriggerKind: TaskTriggerKind =
        assigneeAgentId ? triggerKind : "schedule";
      await onCreate({
        title: trimmedTitle,
        description: description.trim(),
        status: effectiveStatus,
        priority,
        assignees,
        startAt:
          effectiveTriggerKind === "schedule" && assigneeAgentId ? startAt : null,
        cron:
          effectiveTriggerKind === "schedule" && assigneeAgentId ? cronExpr : null,
        triggerKind: effectiveTriggerKind,
        watchFolderId:
          effectiveTriggerKind === "drive_watch" ? watchFolderId : null,
      });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }, [
    assigneeAgentId,
    assignees,
    canSubmit,
    cronExpr,
    description,
    effectiveStatus,
    onCreate,
    onOpenChange,
    priority,
    startAt,
    triggerKind,
    trimmedTitle,
    watchFolderId,
  ]);

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void submit();
      }
    },
    [submit],
  );

  const ensureAgentForTrigger = React.useCallback(() => {
    if (primaryAgentId(assignees)) return true;
    const firstAgent = agentOptions[0];
    if (!firstAgent) return false;
    setAssignees((prev) =>
      prev.some((assignee) => assignee.type === "agent" && assignee.id === firstAgent.id)
        ? prev
        : [...prev, { type: "agent", id: firstAgent.id }],
    );
    return true;
  }, [agentOptions, assignees]);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Scrolls as a whole (the shared DialogContent caps its height): on a
          phone the form runs past the screen. */}
      <DialogContent className="overflow-y-auto p-0" onKeyDown={onKeyDown}>
        <DialogHeader className="px-5 pt-4 pb-2">
          <DialogTitle className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("New task")}
          </DialogTitle>
          <DialogDescription>
            {t("Capture work for a person or agent computer agent.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 px-5 pb-4">
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t("Task title")}
            className="w-full bg-transparent text-lg font-medium tracking-tight outline-none placeholder:text-muted-foreground"
          />
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("Add description...")}
            className="min-h-[120px] w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
          />
          <div className="space-y-3 border-t pt-3">
            <div>
              <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("Properties")}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
              <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2 text-xs hover:bg-muted"
                  />
                }
              >
                <CircleDashed className="size-3.5" />
                {t(TASK_COLUMNS.find((column) => column.id === effectiveStatus)?.label ?? effectiveStatus)}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {TASK_COLUMNS.map((column) => (
                  <DropdownMenuItem key={column.id} onClick={() => setStatus(column.id)}>
                    {t(column.label)}
                    {column.id === effectiveStatus ? <Check className="ml-auto size-3.5" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

              <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2 text-xs hover:bg-muted"
                  />
                }
              >
                <TaskPriorityDot priority={priority} />
                {t(priorityLabel(priority))}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {TASK_PRIORITIES.map((option) => (
                  <DropdownMenuItem key={option} onClick={() => setPriority(option)}>
                    <TaskPriorityDot priority={option} />
                    {t(priorityLabel(option))}
                    {option === priority ? <Check className="ml-auto size-3.5" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

              <AssigneePicker
                assignees={assignees}
                onChange={(next) => {
                  const hadAgent = Boolean(primaryAgentId(next));
                  setAssignees(next);
                  if (!hadAgent) {
                    setStartAt(null);
                    setCronExpr(null);
                    setTriggerKind("schedule");
                    setWatchFolderId(null);
                  }
                }}
                members={members}
                agentOptions={agentOptions}
                callerUserId={callerUserId}
                membersLoading={membersLoading}
                agentsLoading={runtimeAgentsLoading}
              />
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("Trigger")}
              </p>
              <div className="space-y-2">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-2.5 text-xs hover:bg-muted"
                      />
                    }
                  >
                    {triggerKind === "drive_watch" ? (
                      <Folder className="size-3.5" />
                    ) : (
                      <Clock className="size-3.5" />
                    )}
                    <span>{t(triggerKind === "drive_watch" ? "Drive watch" : "Schedule")}</span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-72">
                    <TriggerOptionItem
                      icon={<Clock className="size-4 text-muted-foreground" />}
                      title={t("Schedule")}
                      hint={t("Run at a start time, or on a recurring schedule")}
                      selected={triggerKind === "schedule"}
                      onSelect={() => {
                        setTriggerKind("schedule");
                        setWatchFolderId(null);
                      }}
                    />
                    <TriggerOptionItem
                      icon={<Folder className="size-4 text-muted-foreground" />}
                      title={t("Drive watch")}
                      hint={t("Run when new files appear in a folder")}
                      selected={triggerKind === "drive_watch"}
                      disabled={foldersLoading || folders.length === 0}
                      onSelect={() => {
                        if (!ensureAgentForTrigger()) return;
                        const firstFolder = folders[0];
                        if (!firstFolder) return;
                        setTriggerKind("drive_watch");
                        setWatchFolderId(watchFolderId ?? firstFolder.id);
                        setStartAt(null);
                        setCronExpr(null);
                      }}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>

                {triggerKind === "schedule" ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <button
                            type="button"
                            disabled={assigneeType !== "agent" && agentOptions.length === 0}
                            onClick={(event) => {
                              if (assigneeType === "agent") return;
                              if (!ensureAgentForTrigger()) event.preventDefault();
                            }}
                            className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2 text-xs hover:bg-muted disabled:opacity-60"
                          />
                        }
                      >
                        <Clock className="size-3.5" />
                        {startAt ? formatTaskDate(startAt) : t("Start date")}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="p-2">
                        <div className="space-y-2">
                          <Input
                            type="datetime-local"
                            value={toDateTimeLocal(startAt)}
                            onChange={(event) => {
                              const value = event.target.value
                                ? new Date(event.target.value).toISOString()
                                : null;
                              setStartAt(value);
                            }}
                          />
                          {startAt ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="w-full"
                              onClick={() => setStartAt(null)}
                            >
                              {t("Clear")}
                            </Button>
                          ) : null}
                          {assigneeType === "agent" ? (
                            <p className="text-[11px] text-muted-foreground">
                              {t("Cron picks up the ticket once the start date passes.")}
                            </p>
                          ) : null}
                        </div>
                      </DropdownMenuContent>
                    </DropdownMenu>

                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <button
                            type="button"
                            className={cn(
                              "inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2 text-xs hover:bg-muted",
                              assigneeType !== "agent" && "text-muted-foreground",
                            )}
                          />
                        }
                      >
                        <Activity className="size-3.5" />
                        {cronExpr && !TASK_CRON_PRESETS.some((preset) => preset.expr === cronExpr)
                          ? humanizeCron(cronExpr, t)
                          : t(describeCron(cronExpr))}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-64 p-1">
                        {assigneeType !== "agent" ? (
                          <>
                            <div className="max-w-64 px-2 py-1.5 text-[11px] leading-4 text-muted-foreground">
                              {t("Schedules run through an agent. Pick a schedule and we'll assign the first agent for you.")}
                            </div>
                            <DropdownMenuSeparator />
                          </>
                        ) : null}
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>{t("Schedule")}</DropdownMenuLabel>
                          {TASK_CRON_PRESETS.map((preset) => (
                            <DropdownMenuItem
                              key={preset.id}
                              disabled={preset.expr !== null && assigneeType !== "agent" && agentOptions.length === 0}
                              onClick={() => {
                                if (preset.expr && !ensureAgentForTrigger()) return;
                                setTriggerKind("schedule");
                                setWatchFolderId(null);
                                setCronExpr(preset.expr);
                              }}
                            >
                              <Activity className="size-3.5" />
                              <span className="truncate">{t(preset.label)}</span>
                              {cronExpr === preset.expr ? <Check className="ml-auto size-3.5" /> : null}
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuItem
                            disabled={assigneeType !== "agent" && agentOptions.length === 0}
                            onClick={() => {
                              if (!ensureAgentForTrigger()) return;
                              setTriggerKind("schedule");
                              setWatchFolderId(null);
                              setTimeout(() => setCronBuilderOpen(true), 0);
                            }}
                          >
                            <Activity className="size-3.5" />
                            <span className="truncate">{t("Custom…")}</span>
                            {cronExpr && !TASK_CRON_PRESETS.some((preset) => preset.expr === cronExpr) ? (
                              <Check className="ml-auto size-3.5" />
                            ) : null}
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <button
                            type="button"
                            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-sidebar-primary/40 bg-sidebar-primary/10 px-2 text-xs text-foreground hover:bg-sidebar-primary/15"
                          />
                        }
                      >
                        <Folder className="size-3.5" />
                        {describeFolderTrigger(folders, watchFolderId, t)}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="max-h-[320px] w-72 p-1">
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>{t("Watched folder")}</DropdownMenuLabel>
                          {foldersLoading ? (
                            <div
                              role="status"
                              aria-live="polite"
                              className="flex items-center justify-center gap-2 px-2 py-3 text-xs text-muted-foreground"
                            >
                              <RefreshCw className="size-3.5 animate-spin" />
                              {t("Loading folders…")}
                            </div>
                          ) : folders.length === 0 ? (
                            <div className="px-1 pt-1 pb-1">
                              <div className="flex flex-col items-center gap-1.5 rounded-md bg-muted/40 px-3 py-3 text-center">
                                <div className="flex size-8 items-center justify-center rounded-full bg-background text-muted-foreground ring-1 ring-border">
                                  <FolderPlus className="size-4" />
                                </div>
                                <p className="text-xs font-medium text-foreground">{t("No folders yet")}</p>
                                <p className="text-[11px] leading-4 text-muted-foreground">
                                  {t("Create one in Drive to start a watch.")}
                                </p>
                              </div>
                              <DropdownMenuItem
                                onClick={() => {
                                  updateShellUrl(toWorkspacePath("/drive/new-folder"));
                                  onOpenChange(false);
                                }}
                                className="mt-1 justify-center text-xs font-medium"
                              >
                                <FolderPlus className="size-3.5" />
                                {t("Open Drive")}
                              </DropdownMenuItem>
                            </div>
                          ) : (
                            folders.map((folder) => (
                              <DropdownMenuItem
                                key={folder.id}
                                onClick={() => {
                                  if (!ensureAgentForTrigger()) return;
                                  setTriggerKind("drive_watch");
                                  setWatchFolderId(folder.id);
                                  setStartAt(null);
                                  setCronExpr(null);
                                }}
                              >
                                <Folder className="size-3.5" />
                                <span className="truncate" title={folder.path}>
                                  {folder.path}
                                </span>
                                {watchFolderId === folder.id ? (
                                  <Check className="ml-auto size-3.5" />
                                ) : null}
                              </DropdownMenuItem>
                            ))
                          )}
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>

                  </div>
                )}
              </div>
            </div>
          </div>
          {error ? (
            <p className="rounded-md bg-destructive/5 p-2 text-xs text-destructive">{error}</p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => void submit()} disabled={!canSubmit} className="gap-1.5">
            {submitting ? <RefreshCw className="size-3.5 animate-spin" /> : null}
            {t("Create task")}
            <kbd className="ml-1 hidden rounded border border-foreground/20 bg-foreground/10 px-1 text-[10px] sm:inline-flex">
              {"\u2318\u21B5"}
            </kbd>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <CronBuilderDialog
      open={cronBuilderOpen}
      initialCron={cronExpr}
      onOpenChange={setCronBuilderOpen}
      onCommit={(next) => {
        setTriggerKind("schedule");
        setWatchFolderId(null);
        setCronExpr(next);
      }}
    />
    </>
  );
}

function TriggerOptionItem({
  icon,
  title,
  hint,
  selected,
  disabled,
  onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      disabled={disabled}
      onClick={onSelect}
      className="items-start gap-2 py-1.5"
    >
      <span className="mt-0.5 flex shrink-0 items-center">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{title}</span>
        <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span>
      </span>
      {selected ? <Check className="mt-1 size-3.5 shrink-0 text-muted-foreground" /> : null}
    </DropdownMenuItem>
  );
}
