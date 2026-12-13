"use client";

import * as React from "react";
import { Archive, ArchiveRestore, ChevronDown, Loader2, Trash2 } from "lucide-react";

import { isLocalEdition } from "@/lib/local-edition";
import { SettingsPage } from "@/components/settings/settings-page";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Badge } from "@/components/ui/badge";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { IconSwatches, ProjectMark } from "./icon-swatches";
import { useDeleteProject, useUpdateProject } from "./project-hooks";
import { ProjectMembersView } from "./project-members-view";
import type { ProjectRow } from "./types";

/** Typed literally into the confirm dialog — untranslated on purpose, like the
 * workspace destroy phrase, so screenshots and support docs stay one phrase. */
const DELETE_CONFIRM_PHRASE = "delete project";

/**
 * The Settings surface — reached from the gear on the sidebar's project-name
 * row rather than a nav row of its own. Uses the shared settings layout for
 * identity, the member roster, and project actions. Non-managers
 * still land here: the roster is readable by every member, and the manager-only
 * cards simply don't render for them.
 */
export function ProjectSettingsView({
  project,
  canManage,
}: {
  /** `null` while the project detail is still loading. */
  project: ProjectRow | null;
  canManage: boolean;
}): React.ReactElement {
  const t = useT();
  const archived = Boolean(project?.archived_at);
  return (
    <SettingsPage
      title={t("Project settings")}
      description={t(
        isLocalEdition()
          ? "Manage this project's identity, agents, and archive."
          : "Manage this project's identity, members, and archive.",
      )}
      width="content"
      actions={archived ? (
        <Badge variant="outline" className="border-amber-500/30 text-amber-700 dark:text-amber-300">
          {t("Archived")}
        </Badge>
      ) : undefined}
    >
      {!project ? (
        <>
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </>
      ) : (
        <>
          {/* Each form resets when switching projects; sibling keys stay distinct. */}
          {canManage && <GeneralSection key={`general:${project.id}`} project={project} />}
          <ProjectMembersView projectId={project.id} canManage={canManage} />
          {canManage && <ArchiveSection key={`archive:${project.id}`} project={project} />}
          {canManage && <DangerSection key={`danger:${project.id}`} project={project} />}
        </>
      )}
    </SettingsPage>
  );
}

/** Keep the icon picker out of the form's reading flow; the description gets
 * the full width and can contain line breaks. Nothing persists until Save. */
function GeneralSection({ project }: { project: ProjectRow }): React.ReactElement {
  const t = useT();
  const { updateProject, updating } = useUpdateProject(project.id);
  const [name, setName] = React.useState(project.name);
  const [description, setDescription] = React.useState(project.description ?? "");
  const [icon, setIcon] = React.useState<string | null>(project.icon);
  const [iconPickerOpen, setIconPickerOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const dirty =
    name.trim() !== project.name ||
    (description.trim() || null) !== (project.description || null) ||
    icon !== project.icon;
  const savable = dirty && name.trim().length > 0;

  const save = async () => {
    setError(null);
    try {
      await updateProject({ name: name.trim(), description: description.trim() || null, icon });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to update project."));
    }
  };
  return (
    <form
      aria-label={t("General")}
      className="overflow-hidden rounded-xl border bg-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (savable && !updating) void save();
      }}
    >
      <div className="space-y-5 p-5 @xl/agent:p-6">
        <h2 className="text-sm font-semibold">{t("General")}</h2>
        <div className="flex items-end gap-3">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium">{t("Icon")}</span>
            <Popover open={iconPickerOpen} onOpenChange={setIconPickerOpen}>
              <PopoverTrigger render={
                <Button
                  type="button"
                  variant="outline"
                  aria-label={t("Change icon")}
                  disabled={updating}
                  className="h-10 gap-2 px-3"
                >
                  <ProjectMark icon={icon} color={project.color} className={icon ? "text-xl" : undefined} />
                  <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
                </Button>
              } />
              <PopoverContent side="bottom" align="start" className="w-64">
                <p className="mb-2 text-xs font-medium text-muted-foreground">{t("Change icon")}</p>
                <IconSwatches value={icon} onChange={(next) => {
                  setIcon(next);
                  setIconPickerOpen(false);
                }} />
              </PopoverContent>
            </Popover>
          </div>
          <label className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-xs font-medium">
              {t("Project name")}
            </span>
            <Input value={name} onChange={(e) => setName(e.target.value)} disabled={updating} className="h-10" />
          </label>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium">{t("Description (optional)")}</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={updating}
            rows={3}
            className="min-h-24 w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-base leading-relaxed outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:bg-input/30"
          />
        </label>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-3 border-t bg-muted/15 px-5 py-3 @xl/agent:px-6">
        <span role={error ? "alert" : "status"} className={cn("mr-auto text-xs text-muted-foreground", error && "text-destructive")}>
          {error ?? (dirty ? t("Unsaved changes") : null)}
        </span>
        {dirty && (
          <Button type="button" size="sm" variant="ghost" disabled={updating} onClick={() => {
            setName(project.name);
            setDescription(project.description ?? "");
            setIcon(project.icon);
            setError(null);
          }}>
            {t("Cancel")}
          </Button>
        )}
        <Button type="submit" size="sm" variant={dirty ? "default" : "outline"} disabled={updating || !savable}>
          {updating && <Loader2 className="size-3.5 animate-spin" />}
          {updating ? t("Saving…") : t("Save changes")}
        </Button>
      </footer>
    </form>
  );
}

/** Reversible project action; amber is reserved for the archived state. */
function ArchiveSection({ project }: { project: ProjectRow }): React.ReactElement {
  const t = useT();
  const { updateProject, updating } = useUpdateProject(project.id);
  const [error, setError] = React.useState<string | null>(null);
  const archived = Boolean(project.archived_at);

  const toggle = async () => {
    setError(null);
    try {
      await updateProject({ archived: !archived });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to update project."));
    }
  };

  return (
    <section
      className={cn("border-t pt-6", archived && "border-amber-500/30")}
    >
      <div className="flex flex-col gap-4 @xl/agent:flex-row @xl/agent:items-start @xl/agent:justify-between">
        <div className="min-w-0 space-y-2">
          <h2 className="text-sm font-medium">{t("Archive project")}</h2>
          <p className="max-w-lg text-xs leading-relaxed text-muted-foreground">
            {archived
              ? t("This project is archived — it's hidden from the project list.")
              : t(
                  isLocalEdition()
                    ? "Archiving hides this project from the list. Its content and agents are kept, and you can restore it later."
                    : "Archiving hides this project from the list. Its content and members are kept, and you can restore it later.",
                )}
          </p>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void toggle()}
          disabled={updating}
          className="shrink-0 self-start gap-1.5"
        >
          {updating ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : archived ? (
            <ArchiveRestore className="size-3.5" />
          ) : (
            <Archive className="size-3.5" />
          )}
          {archived ? t("Restore") : t("Archive")}
        </Button>
      </div>
    </section>
  );
}

/** The final settings action: permanent delete,
 * gated behind a dialog where the confirm phrase must be typed literally. On
 * success the project is gone everywhere — runtime content included — so the
 * only place left to go is the projects list. */
function DangerSection({ project }: { project: ProjectRow }): React.ReactElement {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { deleteProject, deleting } = useDeleteProject(project.id);
  const [open, setOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const closeDialog = () => {
    if (deleting) return;
    setOpen(false);
    setConfirm("");
    setError(null);
  };

  const destroy = async () => {
    if (confirm !== DELETE_CONFIRM_PHRASE) return;
    setError(null);
    try {
      await deleteProject();
      updateShellUrl(
        workspaceSlug ? buildModuleUrl(workspaceSlug, "projects") : buildModuleUrl("projects"),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to delete project."));
    }
  };

  return (
    <section className="border-t pt-6">
      <div className="flex flex-col gap-4 @xl/agent:flex-row @xl/agent:items-start @xl/agent:justify-between">
        <div className="min-w-0 space-y-2">
          <h2 className="text-sm font-medium">{t("Delete project")}</h2>
          <p className="max-w-lg text-xs leading-relaxed text-muted-foreground">
            {t(
              "Permanently deletes this project and everything in it — pages, tables, dashboards, and discussions. This action is irreversible.",
            )}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setError(null);
            setConfirm("");
            setOpen(true);
          }}
          disabled={deleting}
          className="shrink-0 self-start gap-1.5 text-rose-600 hover:border-rose-500/30 hover:bg-rose-500/5 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
        >
          <Trash2 className="size-3.5" />
          {t("Delete project")}
        </Button>
      </div>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setOpen(true);
            return;
          }
          closeDialog();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Delete this project?")}</DialogTitle>
            <DialogDescription>
              {t(
                'This permanently deletes "{name}" and all of its pages, tables, dashboards, and discussions. This action cannot be undone.',
                { name: project.name },
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 px-5 pb-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-muted-foreground">
                {t('Type "{DELETE_CONFIRM_PHRASE}" to confirm.', { DELETE_CONFIRM_PHRASE })}
              </span>
              <Input
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={DELETE_CONFIRM_PHRASE}
                className="font-mono text-xs"
                disabled={deleting}
                autoFocus
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && confirm === DELETE_CONFIRM_PHRASE && !deleting) {
                    e.preventDefault();
                    void destroy();
                  }
                }}
              />
            </label>

            {error ? (
              <p className="rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDialog} disabled={deleting}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void destroy()}
              disabled={confirm !== DELETE_CONFIRM_PHRASE || deleting}
              className="gap-1.5"
            >
              {deleting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {deleting ? t("Deleting…") : t("Delete project")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
