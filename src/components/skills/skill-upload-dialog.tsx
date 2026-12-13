"use client";

import { FileText, Loader2, Upload } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SKILL_FILE_ACCEPT, uploadSkillFile } from "@/components/skills/import-skill";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function SkillUploadDialog({ open, onOpenChange, onUploaded }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUploaded: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const busyRef = React.useRef(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [dragActive, setDragActive] = React.useState(false);

  const selectFiles = (files: FileList | null) => {
    if (busyRef.current) return;
    setError(null);
    if (files && files.length > 1) {
      setFile(null);
      setError(t("Choose one skill file at a time."));
      return;
    }
    setFile(files?.[0] ?? null);
  };

  const upload = async () => {
    if (!file || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await uploadSkillFile(file, apiFetch, t);
      toast.success(t("Skill uploaded to the library."));
      onUploaded();
      onOpenChange(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busyRef.current) onOpenChange(next); }}>
      <DialogContent className="flex w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden">
        <DialogHeader className="shrink-0 gap-2 px-5 pt-5 pb-0 sm:px-6">
          <DialogTitle className="pr-8">{t("Upload skill")}</DialogTitle>
          <DialogDescription className="leading-relaxed">
            {t("Add a Markdown skill file or a .zip / .skill package containing SKILL.md and supporting files.")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          <div
            onDragOver={(event) => { event.preventDefault(); if (!busy) setDragActive(true); }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragActive(false);
            }}
            onDrop={(event) => { event.preventDefault(); setDragActive(false); selectFiles(event.dataTransfer.files); }}
            className={cn(
              "rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
              dragActive ? "border-primary bg-primary/5" : "bg-muted/20",
            )}
          >
            <input
              ref={inputRef}
              type="file"
              accept={SKILL_FILE_ACCEPT}
              className="hidden"
              disabled={busy}
              onChange={(event) => { selectFiles(event.target.files); event.target.value = ""; }}
            />
            {file ? <FileText className="mx-auto mb-3 size-6 text-muted-foreground" /> : <Upload className="mx-auto mb-3 size-6 text-muted-foreground" />}
            <p className="break-all text-sm font-medium">{file?.name ?? t("Drop a skill file here")}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t("Markdown, .zip or .skill · Up to 2 MB")}</p>
            <Button variant="outline" size="sm" className="mt-4" disabled={busy} onClick={() => inputRef.current?.click()}>{t("Choose file")}</Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("Uploaded skills are shared in this agent computer's library. Uploading an existing skill saves a new version for agents already using it.")}
          </p>
          {error ? <p role="alert" className="break-words rounded-lg bg-destructive/10 p-3 text-xs text-destructive">{error}</p> : null}
        </div>
        <DialogFooter className="shrink-0 px-5 py-4 sm:px-6">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("Cancel")}</Button>
          <Button disabled={!file || busy} onClick={() => void upload()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {t(busy ? "Importing skill…" : "Upload skill")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
