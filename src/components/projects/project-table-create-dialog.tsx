"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";

import { useCreateDbTable } from "./project-hooks";
import type { DbTable } from "./types";

/** Standalone table creation: just name it. The schema is not designed up
 * front — the server seeds the single default `name` column, and the grid's
 * docked "New field" button grows it from there. */
export function ProjectTableCreateDialog({
  projectId,
  open,
  onOpenChange,
  onCreated,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (table: DbTable) => void;
}): React.ReactElement {
  const t = useT();
  const { createDbTable, creating } = useCreateDbTable(projectId);
  const [title, setTitle] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setTitle("");
      setError(null);
    }
  }, [open]);

  const canSubmit = Boolean(title.trim());

  const submit = async () => {
    if (!canSubmit || creating) return;
    setError(null);
    try {
      const table = await createDbTable({ title: title.trim() });
      onOpenChange(false);
      onCreated(table);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to create table."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("New table")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 px-5 py-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted-foreground">{t("Table name")}</span>
            <Input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submit();
              }}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            {t("A table starts with a single name field — you and your agents can add fields from the table view.")}
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => void submit()} disabled={!canSubmit || creating}>
            {creating ? t("Creating…") : t("Create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
