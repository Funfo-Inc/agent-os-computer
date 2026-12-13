"use client";

import { ChevronDown, Hash, Plus, RefreshCw, Search, Upload, X } from "lucide-react";
import { SkillsIcon } from "@/components/icons/emblems";
import * as React from "react";
import toast from "react-hot-toast";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent } from "@/components/shell/types";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { AgentEditorSave, SharedSkillEntry, SharedSkillWithContent, SkillFormatId, ViewableSkillEntry } from "../types";
import {
  formatAgentVersionRelative,
  formatAgentVersionTime,
  skillIdFromRef,
  splitConfigList,
} from "../utils";
import { SKILL_FILE_ACCEPT, uploadSkillFile } from "@/components/skills/import-skill";
import { AgentEditorError } from "./editor-error";

function AttachedSkillSkeleton() {
  return (
    <div className="rounded-lg border bg-background p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-8 shrink-0 rounded-md" />
          <div className="min-w-0 space-y-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
        <Skeleton className="size-7 rounded-md" />
      </div>
    </div>
  );
}

export function AgentSkills({ agent, onSave }: { agent: Agent; onSave: AgentEditorSave }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const savedSkills = React.useMemo(() => agent.skillNames ?? [], [agent.skillNames]);
  const savedFormat = agent.skillsFormat ?? "xml";
  const [skills, setSkills] = React.useState<string[]>(savedSkills);
  const [draftIds, setDraftIds] = React.useState("");
  const [skillsFormat, setSkillsFormat] = React.useState<SkillFormatId>(savedFormat);
  const [librarySkills, setLibrarySkills] = React.useState<SharedSkillEntry[]>([]);
  // Starts true: the effect below fetches immediately on mount — a false
  // initial value renders the first frame(s) as loaded-but-empty.
  const [libraryLoading, setLibraryLoading] = React.useState(true);
  // Tracks whether the first library fetch has resolved. We use it to
  // gate the loading skeleton: skeletons only show before we have *any*
  // library data, so subsequent refreshes don't flash an empty UI on top
  // of the cards already on screen.
  const [libraryHasLoaded, setLibraryHasLoaded] = React.useState(false);
  const [libraryError, setLibraryError] = React.useState<string | null>(null);
  const [runtimeOutdated, setRuntimeOutdated] = React.useState(false);
  const [, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  const [librarySearch, setLibrarySearch] = React.useState("");
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [activeSkill, setActiveSkill] = React.useState<ViewableSkillEntry | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [importError, setImportError] = React.useState<string | null>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    setSkills(savedSkills);
    setSkillsFormat(agent.skillsFormat ?? "xml");
    setDraftIds("");
  }, [agent, savedSkills]);

  const loadSkills = React.useCallback(async (signal?: AbortSignal) => {
    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/skills`, {
        cache: "no-store",
        signal,
      });
      if (!res.ok) throw new Error(`skills fetch ${res.status}`);
      const body = (await res.json()) as {
        skills?: SharedSkillEntry[];
        runtimeOutdated?: boolean;
      };
      setLibrarySkills(Array.isArray(body.skills) ? body.skills : []);
      setRuntimeOutdated(Boolean(body.runtimeOutdated));
      setLibraryHasLoaded(true);
    } catch (err) {
      if ((err as { name?: string }).name !== "AbortError") {
        setLibraryError(err instanceof Error ? err.message : String(err));
        setRuntimeOutdated(false);
        // Treat an errored fetch as "we tried" — the user sees the error
        // banner instead of an indefinite skeleton.
        setLibraryHasLoaded(true);
      }
    } finally {
      // Skip for an aborted request: cleanup (StrictMode remount, agent
      // switch) aborts the old call after the replacement set loading=true —
      // clearing here would collapse the skeleton mid-fetch.
      if (!signal?.aborted) setLibraryLoading(false);
    }
  }, [agent.id, apiFetch]);

  React.useEffect(() => {
    const ac = new AbortController();
    void loadSkills(ac.signal);
    return () => ac.abort();
  }, [loadSkills]);

  const skillSet = React.useMemo(() => new Set(skills), [skills]);

  // Skills only — see the note on `AgentEditorSave`.
  const save = React.useCallback(
    async (nextSkills = skills, nextFormat = skillsFormat) => {
      setSaving(true);
      setError(null);
      try {
        await onSave({
          skill_names: nextSkills,
          skillsFormat: nextFormat,
        });
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [onSave, skills, skillsFormat],
  );

  const attachSkill = React.useCallback(
    (skillRef: string) => {
      const nextSkills = skills.includes(skillRef) ? skills : [...skills, skillRef];
      setSkills(nextSkills);
      setAddOpen(false);
      void save(nextSkills, skillsFormat).then((saved) => {
        if (!saved) setSkills(skills);
      });
    },
    [save, skills, skillsFormat],
  );

  const addDraftSkills = React.useCallback(() => {
    const nextIds = splitConfigList(draftIds);
    if (nextIds.length === 0) return;
    const nextSkills = [...skills];
    for (const id of nextIds) {
      if (!nextSkills.includes(id)) nextSkills.push(id);
    }
    setSkills(nextSkills);
    setDraftIds("");
    setAddOpen(false);
    void save(nextSkills, skillsFormat).then((saved) => {
      if (!saved) setSkills(skills);
    });
  }, [draftIds, save, skills, skillsFormat]);

  // Import to the shared library, then attach the result to this agent.
  const importSkillFile = React.useCallback(
    async (file: File) => {
      setImportError(null);
      setImporting(true);
      try {
        const createdRef = await uploadSkillFile(file, apiFetch, t);
        await loadSkills();
        attachSkill(createdRef);
      } catch (err) {
        setImportError(err instanceof Error ? err.message : String(err));
      } finally {
        setImporting(false);
      }
    },
    [apiFetch, attachSkill, loadSkills, t],
  );

  const attachedSkills = React.useMemo(() => {
    return skills.map((ref) => {
      const lib = librarySkills.find(
        (entry) => entry.path === ref || entry.id === ref,
      );
      return {
        ref,
        id: lib?.id ?? skillIdFromRef(ref),
        name: lib?.name ?? ref,
        path: lib?.path ?? ref,
        skillFile: lib?.skillFile ?? null,
        modifiedAt: lib?.modifiedAt ?? null,
        size: lib?.size ?? null,
        missing: !lib,
      };
    });
  }, [skills, librarySkills]);

  const unpinnedLibrary = React.useMemo(() => {
    const term = librarySearch.trim().toLowerCase();
    return librarySkills.filter((skill) => {
      const isPinned = skillSet.has(skill.path) || skillSet.has(skill.id);
      if (isPinned) return false;
      if (!term) return true;
      return (
        skill.name.toLowerCase().includes(term) ||
        skill.id.toLowerCase().includes(term) ||
        skill.skillFile.toLowerCase().includes(term)
      );
    });
  }, [librarySkills, skillSet, librarySearch]);

  const openAdd = React.useCallback(() => {
    setLibrarySearch("");
    setError(null);
    setImportError(null);
    setDragActive(false);
    setAddOpen(true);
    void loadSkills();
  }, [loadSkills]);

  // Content, version history, and restore all live inside SkillDialog —
  // opening is just selecting the entry.
  const openSkill = React.useCallback((skill: ViewableSkillEntry) => {
    setActiveSkill(skill);
  }, []);

  return (
    <>
      <SectionCard
        title={t("Skills · {count} attached", { count: skills.length })}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => openAdd()}
            >
              <Plus className="mr-1 size-4" />
              {t("Add skill")}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <AgentEditorError error={error} />

          {!libraryHasLoaded && libraryLoading && skills.length > 0 ? (
            <div className="grid gap-2 @md:grid-cols-2">
              {skills.map((ref) => (
                <AttachedSkillSkeleton key={`skeleton-${ref}`} />
              ))}
            </div>
          ) : attachedSkills.length > 0 ? (
            <div className="grid gap-2 @md:grid-cols-2">
              {attachedSkills.map((skill) => (
                <div
                  key={skill.ref}
                  role="button"
                  tabIndex={0}
                  onClick={() => void openSkill(skill)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      void openSkill(skill);
                    }
                  }}
                  aria-label={t("View {name}", { name: skill.name })}
                  className="group relative rounded-lg border bg-background p-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
                        <SkillsIcon className="size-4 text-muted-foreground" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {t(skill.name)}
                          </span>
                          {skill.missing ? (
                            <Badge variant="outline" className="h-4 px-1 text-[9px]">
                              {t("Missing")}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {skill.skillFile ?? skill.ref}
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={(event) => {
                        event.stopPropagation();
                        const nextSkills = skills.filter((item) => item !== skill.ref);
                        setSkills(nextSkills);
                        void save(nextSkills, skillsFormat).then((saved) => {
                          if (!saved) setSkills(skills);
                        });
                      }}
                      aria-label={t("Remove {name}", { name: skill.name })}
                      className="opacity-60 transition-opacity hover:opacity-100"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed bg-muted/10 p-8 text-center">
              <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted">
                <SkillsIcon className="size-5 text-muted-foreground" />
              </div>
              <div className="mt-2 text-sm font-medium">{t("No skills attached")}</div>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                {t("Skills are reusable instructions you let this agent invoke. Pin one from your agent computer skill library — create new skills there if you need them.")}
              </p>
              <div className="mt-3 flex justify-center">
                <Button size="sm" onClick={() => openAdd()}>
                  <Plus className="mr-1 size-4" />
                  {t("Add skill")}
                </Button>
              </div>
            </div>
          )}

        </div>
      </SectionCard>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="flex max-h-[85vh] w-full max-w-xl flex-col gap-0 p-0">
          <DialogHeader className="border-b pb-3">
            <DialogTitle className="text-sm font-medium">{t("Add skill")}</DialogTitle>
            <DialogDescription>
              {t("Pin an existing skill from the library, or upload a Markdown, .zip or .skill file.")}
            </DialogDescription>
          </DialogHeader>

          <div
            className="min-h-0 flex-1 overflow-auto"
            onDragOver={(event) => {
              if (importing) return;
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node)) return;
              setDragActive(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragActive(false);
              if (importing) return;
              const file = event.dataTransfer.files?.[0];
              if (file) void importSkillFile(file);
            }}
          >
            <div className="space-y-4 p-4">
              <AgentEditorError error={error} />

              {runtimeOutdated ? (
                <div className="rounded-md border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
                  <div className="font-medium text-foreground">
                    {t("Skill management isn't enabled on this agent computer yet")}
                  </div>
                  <p className="mt-1">
                    {t("This agent computer is on an older version without the")}{" "}
                    <span className="font-mono">/admin/agents/:slug/skills</span>{" "}
                    {t("endpoints. Update the agent computer to the latest version to enable library browsing.")}
                  </p>
                  <p className="mt-2">
                    {t("Until then, you can still pin existing skills by ID using the")}{" "}
                    <span className="font-medium">{t("Add by ID")}</span>{" "}
                    {t("link below.")}
                  </p>
                </div>
              ) : null}

              <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={librarySearch}
                        onChange={(event) => setLibrarySearch(event.target.value)}
                        placeholder={t("Search skills...")}
                        className="pl-7"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void loadSkills()}
                      disabled={libraryLoading}
                      aria-label="Refresh"
                    >
                      <RefreshCw
                        className={cn(
                          "size-3.5",
                          libraryLoading && "animate-spin",
                        )}
                      />
                    </Button>
                  </div>

                  {libraryError && !runtimeOutdated ? (
                    <div className="rounded-md border bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                      {t("Couldn't reach the agent computer ({error}).", { error: libraryError })}
                    </div>
                  ) : null}

                  {unpinnedLibrary.length > 0 ? (
                    <div className="space-y-1.5">
                      {unpinnedLibrary.map((skill) => (
                        <button
                          key={skill.id}
                          type="button"
                          onClick={() => attachSkill(skill.path)}
                          className="flex w-full items-start gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:bg-muted/40"
                        >
                          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
                            <SkillsIcon className="size-4 text-muted-foreground" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">
                              {skill.name}
                            </div>
                            <div className="truncate font-mono text-[11px] text-muted-foreground">
                              {skill.skillFile}
                            </div>
                          </div>
                          <Plus className="mt-1 size-4 text-muted-foreground" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-md border border-dashed bg-muted/10 p-6 text-center text-sm text-muted-foreground">
                      {libraryLoading ? (
                        t("Loading library...")
                      ) : librarySearch ? (
                        <>{t("No skills match \"{query}\".", { query: librarySearch })}</>
                      ) : librarySkills.length === 0 ? (
                        <>
                          <div className="font-medium text-foreground">
                            {t("Library is empty")}
                          </div>
                          <p className="mt-1">
                            {t(
                              "Ask an agent in chat to create a skill for you, or drop a skill file below.",
                            )}
                          </p>
                        </>
                      ) : (
                        t("All agent computer skills are already attached.")
                      )}
                    </div>
                  )}

                  <div
                    className={cn(
                      "rounded-md border border-dashed p-4 text-center transition-colors",
                      dragActive ? "border-primary bg-primary/5" : "bg-muted/10",
                    )}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={SKILL_FILE_ACCEPT}
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void importSkillFile(file);
                        event.target.value = "";
                      }}
                    />
                    <div className="mx-auto flex size-9 items-center justify-center rounded-full bg-muted">
                      <Upload className="size-4 text-muted-foreground" />
                    </div>
                    <div className="mt-2 text-xs font-medium">
                      {t("Upload skill")}
                    </div>
                    <p className="mx-auto mt-1 max-w-xs text-[11px] leading-4 text-muted-foreground">
                      {t("Add a Markdown skill file or a .zip / .skill package containing SKILL.md and supporting files.")}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="mt-2"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={importing}
                    >
                      {importing ? t("Importing skill…") : t("Choose file")}
                    </Button>
                    {importError ? (
                      <div className="mt-2 text-xs text-destructive">{importError}</div>
                    ) : null}
                  </div>

                  <div className="rounded-md border bg-muted/10 p-3">
                    <button
                      type="button"
                      onClick={() => setAdvancedOpen((open) => !open)}
                      className="flex w-full items-center justify-between gap-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      <span className="flex items-center gap-1.5">
                        <Hash className="size-3.5" />
                        {t("Add by ID")}
                      </span>
                      <ChevronDown
                        className={cn(
                          "size-3.5 transition-transform",
                          advancedOpen && "rotate-180",
                        )}
                      />
                    </button>
                    {advancedOpen ? (
                      <div className="mt-2 space-y-2">
                        <p className="text-xs text-muted-foreground">
                          {t("Paste editor skill IDs, folder paths, or")}{" "}
                          <span className="font-mono">SKILL.md</span> paths —
                          {t("one per line.")}
                        </p>
                        <textarea
                          value={draftIds}
                          onChange={(event) => setDraftIds(event.target.value)}
                          placeholder="skills/code-review"
                          className="min-h-20 w-full rounded-md border bg-background px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        />
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={addDraftSkills}
                            disabled={!draftIds.trim()}
                          >
                            {t("Add refs")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
              </div>
            </div>
          </div>

          <DialogFooter className="bg-muted/20 px-4 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAddOpen(false)}
            >
              {t("Close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SkillDialog
        skill={activeSkill}
        onClose={() => setActiveSkill(null)}
        onLibraryRefresh={() => void loadSkills()}
      />
    </>
  );
}

type SkillVersionSummary = {
  versionId: string;
  versionNumber: number;
  createdAt: string | null;
  changeMessage: string | null;
  isActive: boolean;
};

/**
 * Full-viewport skill viewer: SKILL.md content on the right, the skill's
 * version history (every `skill_upsert` snapshot) on the left. Selecting an
 * older version shows its snapshot and offers "Restore this version" —
 * wired to the runtime's activeVersionId restore, which also re-materializes
 * the skill for every agent that has it attached.
 */
function SkillDialog({
  skill,
  onClose,
  onLibraryRefresh,
}: {
  skill: ViewableSkillEntry | null;
  onClose: () => void;
  onLibraryRefresh: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const skillId = skill ? skill.id || skillIdFromRef(skill.path) : null;
  const [detail, setDetail] = React.useState<SharedSkillWithContent | null>(null);
  const [content, setContent] = React.useState<string | null>(null);
  const [contentLoading, setContentLoading] = React.useState(false);
  const [contentError, setContentError] = React.useState<string | null>(null);
  const [versions, setVersions] = React.useState<SkillVersionSummary[]>([]);
  const [versionsLoading, setVersionsLoading] = React.useState(false);
  const [versionsUnavailable, setVersionsUnavailable] = React.useState(false);
  // null = the active version (the fetched current content).
  const [selectedVersionId, setSelectedVersionId] = React.useState<string | null>(null);
  const [snapshot, setSnapshot] = React.useState<string | null>(null);
  const [snapshotLoading, setSnapshotLoading] = React.useState(false);
  const [snapshotError, setSnapshotError] = React.useState<string | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  // Snapshots are immutable — cache per versionId for instant re-selects.
  const snapshotCacheRef = React.useRef<Map<string, string>>(new Map());

  const loadCurrent = React.useCallback(
    async (id: string, signal?: AbortSignal) => {
      setContentLoading(true);
      setContentError(null);
      try {
        const res = await apiFetch(`/api/agents/skills/${encodeURIComponent(id)}`, {
          cache: "no-store",
          signal,
        });
        const body = (await res.json().catch(() => ({}))) as {
          skill?: SharedSkillWithContent;
          error?: string;
        };
        if (!res.ok || !body.skill) throw new Error(body.error ?? `skill ${res.status}`);
        setDetail(body.skill);
        // Newer editor.skill runtimes return `instructions`; older `content`.
        setContent(body.skill.instructions ?? body.skill.content ?? "");
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setContentError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!signal?.aborted) setContentLoading(false);
      }
    },
    [apiFetch],
  );

  const loadVersions = React.useCallback(
    async (id: string, signal?: AbortSignal) => {
      setVersionsLoading(true);
      try {
        const res = await apiFetch(
          `/api/agents/skills/${encodeURIComponent(id)}/versions`,
          { cache: "no-store", signal },
        );
        const body = (await res.json().catch(() => ({}))) as {
          versions?: SkillVersionSummary[];
          runtimeOutdated?: boolean;
        };
        if (!res.ok) throw new Error(`versions ${res.status}`);
        setVersions(Array.isArray(body.versions) ? body.versions : []);
        setVersionsUnavailable(Boolean(body.runtimeOutdated));
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        // History is an enhancement — the content pane stays useful, so an
        // errored list degrades to "unavailable" instead of a hard error.
        setVersions([]);
        setVersionsUnavailable(true);
      } finally {
        if (!signal?.aborted) setVersionsLoading(false);
      }
    },
    [apiFetch],
  );

  // Reset + fetch when a skill is opened (or the dialog switches skills).
  React.useEffect(() => {
    setDetail(null);
    setContent(null);
    setContentError(null);
    setVersions([]);
    setVersionsUnavailable(false);
    setSelectedVersionId(null);
    setSnapshot(null);
    setSnapshotError(null);
    snapshotCacheRef.current = new Map();
    if (!skill || !skillId) return;
    if (skill.skillFile === null) {
      setContentError(t("Skill is not available in the agent computer library."));
      return;
    }
    const ac = new AbortController();
    void loadCurrent(skillId, ac.signal);
    void loadVersions(skillId, ac.signal);
    return () => ac.abort();
  }, [skill, skillId, loadCurrent, loadVersions, t]);

  const selectVersion = React.useCallback(
    async (version: SkillVersionSummary) => {
      setSnapshotError(null);
      if (version.isActive) {
        setSelectedVersionId(null);
        setSnapshot(null);
        return;
      }
      setSelectedVersionId(version.versionId);
      const cached = snapshotCacheRef.current.get(version.versionId);
      if (cached !== undefined) {
        setSnapshot(cached);
        return;
      }
      if (!skillId) return;
      setSnapshotLoading(true);
      setSnapshot(null);
      try {
        const res = await apiFetch(
          `/api/agents/skills/${encodeURIComponent(skillId)}/versions/${encodeURIComponent(version.versionId)}`,
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => ({}))) as {
          version?: { instructions?: string };
          error?: string;
        };
        if (!res.ok || !body.version) throw new Error(body.error ?? `version ${res.status}`);
        const text = body.version.instructions ?? "";
        snapshotCacheRef.current.set(version.versionId, text);
        // A newer selection may have superseded this fetch.
        setSelectedVersionId((current) => {
          if (current === version.versionId) setSnapshot(text);
          return current;
        });
      } catch (err) {
        setSelectedVersionId((current) => {
          if (current === version.versionId) {
            setSnapshotError(err instanceof Error ? err.message : String(err));
          }
          return current;
        });
      } finally {
        setSnapshotLoading(false);
      }
    },
    [apiFetch, skillId],
  );

  const selectedVersion =
    versions.find((version) => version.versionId === selectedVersionId) ?? null;

  const restore = React.useCallback(async () => {
    if (!skillId || !selectedVersion) return;
    setRestoring(true);
    setSnapshotError(null);
    try {
      const res = await apiFetch(
        `/api/agents/skills/${encodeURIComponent(skillId)}/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ versionId: selectedVersion.versionId }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `restore ${res.status}`);
      toast.success(t("Restored v{n}", { n: String(selectedVersion.versionNumber) }));
      setSelectedVersionId(null);
      setSnapshot(null);
      await Promise.all([loadCurrent(skillId), loadVersions(skillId)]);
      onLibraryRefresh();
    } catch (err) {
      setSnapshotError(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoring(false);
    }
  }, [apiFetch, loadCurrent, loadVersions, onLibraryRefresh, selectedVersion, skillId, t]);

  const shownText = selectedVersion ? snapshot : content;
  const shownLoading = selectedVersion ? snapshotLoading : contentLoading;

  return (
    <Dialog
      open={Boolean(skill)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[88vh] w-full max-w-4xl flex-col gap-0 p-0">
        <DialogHeader className="border-b pb-3">
          <DialogTitle className="text-sm font-medium">
            {skill ? t(skill.name) : t("Skill")}
          </DialogTitle>
          <DialogDescription className="font-mono text-[11px]">
            {skill?.skillFile ?? skill?.path}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 md:grid-cols-[13rem_minmax(0,1fr)]">
          {/* Version rail — parity with the agent page's バージョン tab. */}
          <aside className="max-h-40 overflow-auto border-b p-3 md:max-h-none md:border-b-0 md:border-r">
            <div className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("Version history")}
            </div>
            {versionsLoading ? (
              <div className="mt-2 space-y-2">
                <Skeleton className="h-9 rounded-md" />
                <Skeleton className="h-9 rounded-md" />
                <Skeleton className="h-9 rounded-md" />
              </div>
            ) : versionsUnavailable ? (
              <p className="mt-2 px-1 text-[11px] leading-4 text-muted-foreground">
                {t("Version history isn't available on this agent computer yet.")}
              </p>
            ) : versions.length === 0 ? (
              <p className="mt-2 px-1 text-[11px] leading-4 text-muted-foreground">
                {t("No version history yet.")}
              </p>
            ) : (
              <ol className="mt-1.5 space-y-0.5">
                {versions.map((version) => {
                  const selected = version.isActive
                    ? selectedVersionId === null
                    : selectedVersionId === version.versionId;
                  return (
                    <li key={version.versionId}>
                      <button
                        type="button"
                        onClick={() => void selectVersion(version)}
                        title={
                          version.createdAt
                            ? formatAgentVersionTime(version.createdAt)
                            : undefined
                        }
                        className={cn(
                          "w-full rounded-md px-2 py-1.5 text-left transition-colors",
                          selected ? "bg-muted/60" : "hover:bg-muted/30",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <span
                            aria-hidden
                            className={cn(
                              "size-1.5 shrink-0 rounded-full",
                              version.isActive
                                ? "bg-emerald-500"
                                : "bg-muted-foreground/40",
                            )}
                          />
                          <span className="text-sm font-semibold tabular-nums">
                            v{version.versionNumber}
                          </span>
                          {version.isActive ? (
                            <Badge
                              variant="outline"
                              className="h-4 border-emerald-500/30 bg-emerald-500/10 px-1 text-[9px] text-emerald-700 dark:text-emerald-300"
                            >
                              {t("Current")}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block truncate pl-3 text-[11px] text-muted-foreground">
                          {version.createdAt
                            ? formatAgentVersionRelative(version.createdAt, t)
                            : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>

          <section className="flex min-h-0 flex-col gap-3 p-4">
            <div className="flex flex-wrap gap-1.5">
              {skill ? (
                <Badge variant="outline" className="text-[10px]">
                  {skill.id}
                </Badge>
              ) : null}
              {(detail?.modifiedAt ?? skill?.modifiedAt) ? (
                <Badge variant="outline" className="text-[10px]">
                  {t("Updated {when}", {
                    when: new Date(
                      (detail?.modifiedAt ?? skill?.modifiedAt) as string,
                    ).toLocaleString(),
                  })}
                </Badge>
              ) : null}
              {typeof (detail?.size ?? skill?.size) === "number" ? (
                <Badge variant="outline" className="text-[10px]">
                  {((detail?.size ?? skill?.size) as number).toLocaleString()} bytes
                </Badge>
              ) : null}
            </div>

            {selectedVersion ? (
              <div className="rounded-md border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-[11px] leading-4 text-sky-700 dark:text-sky-300">
                {t("Viewing the v{n} snapshot — restore to make it the active version.", {
                  n: String(selectedVersion.versionNumber),
                })}
              </div>
            ) : null}

            {snapshotError ? (
              <div className="rounded-md border bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                {t("Could not load this snapshot ({error}).", { error: snapshotError })}
              </div>
            ) : null}

            {shownLoading ? (
              <div className="min-h-0 flex-1 space-y-2 overflow-hidden">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            ) : contentError && !selectedVersion ? (
              <div className="rounded-md border bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                {t("Could not load skill content ({error}).", { error: contentError })}
              </div>
            ) : (
              <pre className="h-[48vh] min-h-0 flex-1 overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words">
                {shownText ?? ""}
              </pre>
            )}
          </section>
        </div>

        <DialogFooter className="bg-muted/20 px-4 py-3">
          {selectedVersion && !selectedVersion.isActive ? (
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              onClick={() => void restore()}
              disabled={restoring || snapshotLoading}
            >
              <Upload className="size-3.5" />
              {restoring
                ? t("Restoring...")
                : t("Restore this version")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
