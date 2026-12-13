"use client";

import { HardDrive, Loader2 } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { DriveFolderTree } from "@/components/drive/drive-pages-extra";
import { DRIVE_CHANGED_EVENT } from "@/components/drive/use-drive";
import { buildModuleUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { useT } from "@/lib/i18n";

/**
 * "Add to Drive" for a file in an agent's workspace. The user picks a folder
 * in their Drive and the control plane copies the file there
 * (`POST /api/workspace/file/save-to-drive`). The copy is an ordinary Drive
 * object — it outlives the thread, can be shared, and lands in drive-watch
 * folders like any upload — while the workspace original stays untouched.
 *
 * It's a dropdown anchored at the button rather than a centered dialog: the
 * choice is small and transient, and a popover keeps the file it's about
 * visible underneath instead of covering it. The popup unmounts on close, so
 * every open starts fresh at the Drive root.
 *
 * Rendered by both the preview modal and the standalone preview page. Inside
 * the modal this is a popup nested in a dialog — the same shape as the
 * selects in the task-create dialog, so the outer dialog neither steals
 * focus from it nor treats a click inside it as an outside press.
 */
export function AddToDriveButton({
  agentSlug,
  path,
  name,
  compact = false,
}: {
  agentSlug: string;
  path: string;
  name: string;
  compact?: boolean;
}): React.ReactElement {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size={compact ? "icon-sm" : "sm"}
            variant="ghost"
            aria-label={t("Add to Drive")}
            title={t("Add to Drive")}
          >
            <HardDrive className="size-3.5" /> {!compact && t("Add to Drive")}
          </Button>
        }
      />
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-80 p-0">
        <AddToDriveMenu
          agentSlug={agentSlug}
          path={path}
          name={name}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

const NO_EXCLUDED_FOLDERS = new Set<string>();

function AddToDriveMenu({
  agentSlug,
  path,
  name,
  onDone,
}: {
  agentSlug: string;
  path: string;
  name: string;
  onDone: () => void;
}): React.ReactElement {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  // The embed's bearer session can't follow a link into the Drive module, so
  // the success toast only offers "Open in Drive" from the app itself.
  const inEmbed = Boolean(useWorkspaceFetchContext()?.getAuthHeaders);
  const [pickedId, setPickedId] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const save = React.useCallback(async () => {
    setSaving(true);
    const toastId = toast.loading(t("Saving to Drive…"));
    try {
      const res = await apiFetch("/api/workspace/file/save-to-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent: agentSlug, path, parentId: pickedId }),
      });
      const body = (await res.json().catch(() => null)) as {
        object?: { id: string; parentId: string | null; filename: string };
        error?: string;
      } | null;
      if (!res.ok || !body?.object) {
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      // Any open Drive listing (the shell's Drive module, the composer's
      // Drive picker) refreshes itself off this event.
      window.dispatchEvent(new Event(DRIVE_CHANGED_EVENT));
      const href = inEmbed ? null : driveObjectHref(workspaceSlug, body.object);
      toast.success(
        <span className="inline-flex items-center gap-2">
          <span>{t("Saved to Drive")}</span>
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-2"
            >
              {t("Open in Drive")}
            </a>
          ) : null}
        </span>,
        { id: toastId, duration: 6000 },
      );
      onDone();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(t("Could not save to Drive: {error}", { error: message }), {
        id: toastId,
      });
      setSaving(false);
    }
  }, [agentSlug, apiFetch, inEmbed, onDone, path, pickedId, t, workspaceSlug]);

  return (
    <>
      <div className="border-b px-3 py-2">
        <div className="text-xs text-muted-foreground">
          {t("Choose a folder in your Drive for the copy.")}
        </div>
        <div
          className="truncate font-mono text-[11px] text-muted-foreground"
          title={name}
        >
          {name}
        </div>
      </div>
      <div className="max-h-64 overflow-y-auto p-1.5">
        <DriveFolderTree
          excludeIds={NO_EXCLUDED_FOLDERS}
          pickedId={pickedId}
          onPick={setPickedId}
        />
      </div>
      <div className="flex items-center justify-end border-t px-3 py-2">
        <Button size="sm" onClick={() => void save()} disabled={saving}>
          {saving ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <HardDrive className="size-3.5" />
          )}{" "}
          {t("Save here")}
        </Button>
      </div>
    </>
  );
}

/**
 * Deep link that opens the Drive module on the copy's folder with the file
 * selected — the same `?folder=&object=` contract the drive_upload tool card
 * uses for its "Open in Drive".
 */
function driveObjectHref(
  workspaceSlug: string,
  object: { id: string; parentId: string | null },
): string {
  const params = new URLSearchParams();
  if (object.parentId) params.set("folder", object.parentId);
  params.set("object", object.id);
  return `${buildModuleUrl(workspaceSlug, "drive")}?${params.toString()}`;
}
