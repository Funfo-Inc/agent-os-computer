"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { fieldTypeLabel } from "./field-types";
import { ActorAvatar, useActorResolver } from "./project-authorship";
import type { CollectionColumn, DbRow } from "./types";

const inputClass =
  "h-8 w-full rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Commit-on-blur editor for one cell, typed like the grid's cell kinds but
 * with room to breathe (long text gets a textarea, selects list options).
 * Keyed by row+field in the panel so navigation resets the draft state. */
function FieldEditor({
  field,
  value,
  canWrite,
  onCommit,
  onAddOption,
}: {
  field: CollectionColumn;
  value: unknown;
  canWrite: boolean;
  onCommit: (next: unknown) => void;
  onAddOption?: (option: string) => void;
}): React.ReactElement {
  const t = useT();
  const text = value == null ? "" : String(value);
  const [draft, setDraft] = React.useState(text);
  const [newOption, setNewOption] = React.useState<string | null>(null);

  if (field.type === "boolean") {
    return (
      <input
        type="checkbox"
        checked={Boolean(value)}
        disabled={!canWrite}
        onChange={(e) => onCommit(e.target.checked)}
        className="size-4 accent-primary"
        aria-label={field.name}
      />
    );
  }

  if (field.type === "select") {
    const options = field.options ?? [];
    return (
      <div className="flex flex-col gap-1">
        <select
          value={options.includes(text) ? text : ""}
          disabled={!canWrite}
          onChange={(e) => onCommit(e.target.value === "" ? null : e.target.value)}
          aria-label={field.name}
          className={inputClass}
        >
          <option value="">—</option>
          {/* A value that predates the current options still shows up. */}
          {!options.includes(text) && text !== "" && <option value={text}>{text}</option>}
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        {canWrite && onAddOption && (
          newOption === null ? (
            <button
              type="button"
              onClick={() => setNewOption("")}
              className="flex w-fit items-center gap-1 rounded px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <Plus className="size-3" />
              {t("Add option")}
            </button>
          ) : (
            <input
              autoFocus
              value={newOption}
              onChange={(e) => setNewOption(e.target.value)}
              onBlur={() => setNewOption(null)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setNewOption(null);
                if (e.key === "Enter") {
                  const option = newOption.trim();
                  if (option && !options.includes(option)) onAddOption(option);
                  setNewOption(null);
                }
              }}
              placeholder={t("Add option")}
              aria-label={t("Add option")}
              className={cn(inputClass, "h-7 text-xs")}
            />
          )
        )}
      </div>
    );
  }

  if (field.type === "number") {
    return (
      <input
        type="number"
        value={draft}
        disabled={!canWrite}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === text) return;
          onCommit(draft.trim() === "" ? null : Number(draft));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        aria-label={field.name}
        className={inputClass}
      />
    );
  }

  if (field.type === "date") {
    // `type="date"` needs yyyy-mm-dd; anything else falls back to a text input.
    const isoish = /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text;
    return (
      <input
        type={isoish === text || text === "" ? "date" : "text"}
        value={draft}
        disabled={!canWrite}
        onChange={(e) => {
          setDraft(e.target.value);
          onCommit(e.target.value === "" ? null : e.target.value);
        }}
        aria-label={field.name}
        className={inputClass}
      />
    );
  }

  if (field.type === "url" || field.type === "uri" || field.type === "link") {
    return (
      <Input
        value={draft}
        disabled={!canWrite}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== text) onCommit(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        aria-label={field.name}
        className="h-8"
      />
    );
  }

  // text (and unknown types): a growing textarea — the reason the panel exists.
  return (
    <textarea
      value={draft}
      disabled={!canWrite}
      rows={Math.min(8, Math.max(2, draft.split("\n").length))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== text) onCommit(draft);
      }}
      aria-label={field.name}
      className="w-full resize-y rounded-md border bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}

/** Row detail side panel: every field as a labeled, typed editor (grid cells
 * are cramped for long text), plus prev/next navigation and delete. Reads the
 * same optimistic cache as the grid, so edits reflect in both instantly. */
export function ProjectRowPanel({
  projectId,
  fields,
  rows,
  rowId,
  canWrite,
  onClose,
  onNavigate,
  onEditCell,
  onDeleteRow,
  onAddOption,
}: {
  projectId: string;
  fields: CollectionColumn[];
  /** Rows in the grid's current visible order — drives prev/next. */
  rows: DbRow[];
  rowId: string | null;
  canWrite: boolean;
  onClose: () => void;
  onNavigate: (rowId: string) => void;
  onEditCell: (rowId: string, updates: Record<string, unknown>) => void;
  onDeleteRow: (rowId: string) => void;
  /** Append a select option to a field's schema (contributors). */
  onAddOption?: (field: CollectionColumn, option: string) => void;
}): React.ReactElement {
  const t = useT();
  const index = rows.findIndex((row) => row.id === rowId);
  const row = index >= 0 ? rows[index] : undefined;
  const [armedDelete, setArmedDelete] = React.useState(false);
  // Who added the row and who touched it last (§4.4) — the panel is where a
  // row's provenance belongs; the canvas grid has no room for it.
  const resolveActor = useActorResolver(projectId);
  const createdBy = resolveActor(row?.created_by, row?.created_by_kind);
  const updatedBy = resolveActor(row?.updated_by, row?.updated_by_kind);

  React.useEffect(() => setArmedDelete(false), [rowId]);

  return (
    <Dialog
      open={Boolean(rowId && row)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] w-full flex-col gap-0 overflow-hidden sm:max-w-md">
        <DialogHeader className="border-b pb-3">
          <div className="flex items-center justify-between gap-2 pr-8">
            <DialogTitle>{t("Row details")}</DialogTitle>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={index <= 0}
                onClick={() => {
                  const prev = rows[index - 1];
                  if (prev) onNavigate(prev.id);
                }}
                aria-label={t("Previous")}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              >
                <ChevronUp className="size-4" />
              </button>
              <button
                type="button"
                disabled={index < 0 || index >= rows.length - 1}
                onClick={() => {
                  const next = rows[index + 1];
                  if (next) onNavigate(next.id);
                }}
                aria-label={t("Next")}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              >
                <ChevronDown className="size-4" />
              </button>
            </div>
          </div>
        </DialogHeader>

        {row && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {fields.map((field) => (
              <label key={field.name} className="flex flex-col gap-1">
                <span className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{field.name}</span>
                  {fieldTypeLabel(t, field.type || "text")}
                </span>
                {field.description && (
                  <span className="text-xs text-muted-foreground">{field.description}</span>
                )}
                <FieldEditor
                  key={`${row.id}:${field.name}`}
                  field={field}
                  value={row.cells[field.name]}
                  canWrite={canWrite}
                  onCommit={(next) => onEditCell(row.id, { [field.name]: next })}
                  onAddOption={
                    onAddOption
                      ? (option) => {
                          onAddOption(field, option);
                          onEditCell(row.id, { [field.name]: option });
                        }
                      : undefined
                  }
                />
              </label>
            ))}
          </div>
        )}

        {row && (
          <div className="flex items-center justify-between gap-2 border-t p-4">
            <div className="flex flex-col gap-1 text-xs text-muted-foreground">
              {row.created_at && (
                <span className="flex items-center gap-1.5">
                  {t("Created")} · {new Date(row.created_at).toLocaleString()}
                  {createdBy && (
                    <>
                      <ActorAvatar actor={createdBy} className="size-4" />
                      <span className="truncate text-foreground/70">{createdBy.name}</span>
                    </>
                  )}
                </span>
              )}
              {row.updated_at && (
                <span className="flex items-center gap-1.5">
                  {t("Updated")} · {new Date(row.updated_at).toLocaleString()}
                  {updatedBy && (
                    <>
                      <ActorAvatar actor={updatedBy} className="size-4" />
                      <span className="truncate text-foreground/70">{updatedBy.name}</span>
                    </>
                  )}
                </span>
              )}
            </div>
            {canWrite && (
              <Button
                size="sm"
                variant={armedDelete ? "destructive" : "outline"}
                onClick={() => {
                  if (!armedDelete) {
                    setArmedDelete(true);
                    return;
                  }
                  onDeleteRow(row.id);
                  onClose();
                }}
              >
                <Trash2 className="size-4" />
                {armedDelete ? t("Click again to confirm") : t("Delete row")}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
