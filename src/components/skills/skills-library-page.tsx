"use client";

import { AlertTriangle, ChevronDown, ChevronRight, MessageSquare, Plus, Upload } from "lucide-react";
import { AgentIcon, SkillsIcon } from "@/components/icons/emblems";
import * as React from "react";

import {
  CapabilityPageShell,
  CapabilitySearchBox,
  matchesQuery,
  useWorkspaceCapabilities,
  type CapabilityAgentRef,
} from "@/components/audit/audit-inbox-pages";
import { useMemberDirectory } from "@/components/audit/inbox-shared";
import Link from "next/link";

import { buildAgentDetailUrl, buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { groupSkillsByOrigin, type SkillBandKind } from "@/components/skills/skill-groups";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { MarkdownRenderer } from "@/components/workspace-preview/renderers/markdown";
import type { SharedSkillEntry, WorkspaceSkillMetaEntry } from "@/components/agents/types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { findOwnAgentManager } from "@/components/agents/agent-manager";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import type { Agent } from "@/components/shell/types";
import { SkillUploadDialog } from "@/components/skills/skill-upload-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

// Group a skill bundle's flat file list by top-level folder. Root-level files
// (e.g. SKILL.md) collect under "" and are rendered first; the rest (references/,
// recipes/, scripts/, assets/, …) sort alphabetically.
function groupSkillFiles(files: string[]): Array<{ folder: string; entries: string[] }> {
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const slash = f.indexOf("/");
    const folder = slash === -1 ? "" : f.slice(0, slash);
    const list = groups.get(folder);
    if (list) list.push(f);
    else groups.set(folder, [f]);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([folder, entries]) => ({ folder, entries: entries.sort() }));
}

function SkillFolderGroup({ folder, entries }: { folder: string; entries: string[] }) {
  const [open, setOpen] = React.useState(false);
  // Root-level files (no folder) render as plain rows — no collapse needed.
  if (!folder) {
    return (
      <ul className="flex flex-col">
        {entries.map((name) => (
          <li key={name} className="truncate px-1 py-0.5 font-mono text-[11px] text-muted-foreground">
            {name}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-muted/50"
      >
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="font-mono text-xs text-foreground">{folder}/</span>
        <span className="text-[11px] text-muted-foreground">{entries.length}</span>
      </button>
      {open ? (
        <ul className="ml-[15px] flex flex-col border-l pl-2">
          {entries.map((name) => (
            <li
              key={name}
              className="truncate px-1 py-0.5 font-mono text-[11px] text-muted-foreground"
            >
              {name.slice(folder.length + 1)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// Shows a skill bundle's folder structure (references/, recipes/, …) above the
// SKILL.md body. Only renders for real multi-file bundles — a single-file skill
// (just SKILL.md) or a runtime that predates the `files` field renders nothing.
export function SkillFilesSection({ files }: { files: string[] | null }) {
  const t = useT();
  const groups = React.useMemo(() => (files ? groupSkillFiles(files) : []), [files]);
  if (!files || files.length <= 1) return null;
  return (
    <div className="border-b px-4 py-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t("Files")} <span className="ml-0.5 font-normal normal-case">({files.length})</span>
      </p>
      <div className="flex flex-col gap-0.5">
        {groups.map(({ folder, entries }) => (
          <SkillFolderGroup key={folder || "(root)"} folder={folder} entries={entries} />
        ))}
      </div>
    </div>
  );
}

/**
 * One-line origin label for a skill ("Created by Wei with @sales-agent",
 * "Uploaded by Wei", "Built-in skill"). Null when the index knows nothing —
 * the row simply shows no provenance rather than guessing.
 */
export function skillProvenanceLabel(
  meta: WorkspaceSkillMetaEntry | undefined,
  memberName: (userId: string) => string | null,
  t: (text: string, params?: Record<string, string | number>) => string,
): string | null {
  if (!meta) return null;
  if (meta.isDefault || meta.source === "default") return t("Built-in skill");
  const who = meta.createdByUserId ? memberName(meta.createdByUserId) : null;
  switch (meta.source) {
    case "chat":
      if (who && meta.createdByAgentSlug) {
        return t("Created by {name} with @{agent}", {
          name: who,
          agent: meta.createdByAgentSlug,
        });
      }
      if (meta.createdByAgentSlug) {
        return t("Created in chat with @{agent}", { agent: meta.createdByAgentSlug });
      }
      return t("Created in chat");
    case "upload":
      return who ? t("Uploaded by {name}", { name: who }) : t("Uploaded");
    case "import":
      return t("Installed by an agent computer tool");
    default:
      return null;
  }
}

/**
 * One-line editorship label ("Last updated by Wei with @sales-agent"). Null
 * when nobody has touched the skill since it was authored, or when the change
 * came from a path that carries no actor — the block then shows the author
 * alone rather than inventing an editor.
 */
export function skillEditorLabel(
  meta: WorkspaceSkillMetaEntry | undefined,
  memberName: (userId: string) => string | null,
  t: (text: string, params?: Record<string, string | number>) => string,
): string | null {
  if (!meta) return null;
  const who = meta.updatedByUserId ? memberName(meta.updatedByUserId) : null;
  const agent = meta.updatedByAgentSlug;
  if (who && agent) return t("Last updated by {name} with @{agent}", { name: who, agent });
  if (who) return t("Last updated by {name}", { name: who });
  if (agent) return t("Last updated with @{agent}", { agent });
  return null;
}

/**
 * "Version 4 of 7" — which revision of the skill you are reading, and how many
 * exist. Null when the runtime has never reported a version (pre-index rows),
 * and the bare "Version 4" when the total is missing or nonsensical.
 */
export function skillVersionLabel(
  meta: WorkspaceSkillMetaEntry | undefined,
  t: (text: string, params?: Record<string, string | number>) => string,
): string | null {
  const version = meta?.activeVersionNumber ?? null;
  if (version === null) return null;
  const count = meta?.versionCount ?? null;
  // A count below the active version would be a mirror bug — show the version
  // alone rather than "Version 4 of 1".
  if (count === null || count < version) return t("Version {version}", { version });
  return t("Version {version} of {count}", { version, count });
}

/** `2026-07-22T…` → a date in the viewer's own locale, or null if unusable. */
function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleDateString();
}

/**
 * Who made this skill, who last changed it, and which version you're reading —
 * the identity a skill needs before anyone can treat it as workspace IP.
 *
 * Rendered ABOVE the content switch on purpose: this is all index data and
 * paints instantly, while the SKILL.md body below can be waiting on a
 * scaled-to-zero runtime to wake up.
 */
function SkillOriginSection({
  meta,
  memberName,
}: {
  meta: WorkspaceSkillMetaEntry | undefined;
  memberName: (userId: string) => string | null;
}) {
  const t = useT();
  const origin = skillProvenanceLabel(meta, memberName, t);
  const editor = skillEditorLabel(meta, memberName, t);
  const created = formatDate(meta?.createdAt);
  const updated = formatDate(meta?.updatedAt);
  const version = skillVersionLabel(meta, t);

  // Nothing known — say nothing, rather than render an empty labelled box.
  if (!origin && !editor && !version) return null;

  return (
    <div className="border-b px-4 py-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t("Origin")}
      </p>
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        {origin ? (
          <p>
            <span className="text-foreground">{origin}</span>
            {created ? <span className="ml-1.5">· {created}</span> : null}
          </p>
        ) : null}
        {editor ? (
          <p>
            {editor}
            {updated ? <span className="ml-1.5">· {updated}</span> : null}
          </p>
        ) : null}
        {version ? <p className="font-mono text-[11px]">{version}</p> : null}
      </div>
    </div>
  );
}

/** A bounded card keeps the purpose readable and the agents recognizable. */
function SkillCard({
  skill,
  users,
  origin,
  onOpen,
}: {
  skill: SharedSkillEntry;
  users: CapabilityAgentRef[];
  origin?: string;
  onOpen: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex min-w-0 flex-col rounded-xl border bg-background p-5 text-left transition-colors hover:border-foreground/25 hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex w-full items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <SkillsIcon className="size-4" />
        </span>
        <div className="min-w-0 flex-1 self-center">
          <p className="line-clamp-2 break-words text-sm font-semibold [overflow-wrap:anywhere]">
            {skill.name || skill.id}
          </p>
          {origin ? <p className="mt-0.5 text-[11px] text-muted-foreground">{origin}</p> : null}
        </div>
        <ChevronRight className="mt-2 size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
      </div>
      <p className="mb-4 mt-3 line-clamp-3 min-h-15 text-xs leading-5 text-muted-foreground">
        {skill.description || t("Open this skill to view its instructions.")}
      </p>
      <div className="mt-auto flex w-full min-w-0 items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
        {users.length > 0 ? (
          <>
            <span className="flex shrink-0 -space-x-1" aria-hidden="true">
              {users.slice(0, 3).map((user) => (
                <AgentAvatar key={user.id} slug={user.slug} name={user.name} px={24} className="size-6 rounded-full bg-background ring-2 ring-background" />
              ))}
            </span>
            <span className="sr-only">{t("Used by")}</span>
            <span className="truncate" title={users.map((user) => user.name).join(", ")}>
              {users.length === 1 ? users[0].name : t("{count} agents", { count: users.length })}
            </span>
          </>
        ) : (
          <span className="leading-6">{t("Not used yet")}</span>
        )}
      </div>
    </button>
  );
}

/**
 * Who has this skill pinned — each chip links to that agent's page. Rendered
 * even when empty: "no agents" is an answer, not an omission, when you're
 * deciding whether a skill is safe to retire.
 */
function SkillUsedBySection({
  users,
  workspaceSlug,
}: {
  users: CapabilityAgentRef[];
  workspaceSlug: string | null;
}) {
  const t = useT();
  return (
    <div className="border-b px-4 py-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t("Used by")}
        {users.length > 0 ? (
          <span className="ml-0.5 font-normal normal-case">({users.length})</span>
        ) : null}
      </p>
      {users.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("No agents")}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {users.map((u) => (
            <Link
              key={u.id}
              href={
                workspaceSlug
                  ? buildAgentDetailUrl(workspaceSlug, u.id)
                  : buildAgentDetailUrl(u.id)
              }
              className="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors hover:border-foreground/20 hover:bg-muted/60"
            >
              <AgentIcon className="size-3" />
              {u.name}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What the page is FOR, shown when the team hasn't written anything yet:
 * not a sad one-liner but the pitch — what lands here, and the door in.
 * Hidden while a search/filter is active (no results ≠ no skills).
 */
function TeamSkillsEmptyState({
  onNewSkill,
  onUpload,
  disabled,
}: {
  onNewSkill: () => void;
  onUpload?: () => void;
  disabled: boolean;
}) {
  const t = useT();
  return (
    <section className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <SkillsIcon className="size-6" />
      </span>
      <div className="space-y-1">
        {/* A local edition (the Mac app) is one person and their agents:
            there is no team to speak of. */}
        <h3 className="text-sm font-semibold">
          {t(isLocalEdition() ? "No skills of your own yet" : "No skills written here yet")}
        </h3>
        <p className="mx-auto max-w-md text-xs leading-5 text-muted-foreground">
          {t(
            isLocalEdition()
              ? "When an agent turns something you do again and again into a reusable skill, it lands here, with its version history and the agents that use it."
              : "When an agent turns a process your team repeats into a reusable skill, it lands here — with its author, version history, and the agents that use it.",
          )}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" onClick={onNewSkill} disabled={disabled} className="gap-1.5">
          <MessageSquare className="size-3.5" />
          {t("Create with Agent Manager")}
        </Button>
        {onUpload ? (
          <Button size="sm" variant="outline" onClick={onUpload} className="gap-1.5">
            <Upload className="size-3.5" />{t("Upload skill")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

export function SkillsLibraryPage({
  agents,
  controlsSlot,
  active = true,
}: {
  /**
   * The Organization view shows the library as its Skills tab and puts the
   * search and actions in its own header: the element that takes them, or
   * `null` while another tab is in front. Left out, the library is a page of
   * its own and keeps them in a row above the categories.
   */
  controlsSlot?: HTMLElement | null;
  agents: Agent[];
  active?: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const caps = useWorkspaceCapabilities({ active, refreshOnReturn: true });
  const { activeRole } = useActiveWorkspace();
  const canUpload = activeRole === "owner" || activeRole === "admin";
  const [uploadOpen, setUploadOpen] = React.useState(false);
  // Resolves created_by user ids to display names for the provenance line.
  const { members } = useMemberDirectory();
  const memberName = React.useCallback(
    (userId: string) => {
      const entry = members.get(userId);
      return entry?.name ?? entry?.email ?? null;
    },
    [members],
  );
  // Click-to-view: the list carries name/description only; the SKILL.md body is
  // fetched lazily when a row is opened (GET /api/agents/skills/:id), so we don't
  // pull every skill's full markdown just to render the list.
  const [viewing, setViewing] = React.useState<{ id: string; name: string } | null>(null);
  const [content, setContent] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<string[] | null>(null);
  const [contentLoading, setContentLoading] = React.useState(false);
  const [contentError, setContentError] = React.useState<string | null>(null);

  // Monotonic click id: opening skill B while A's fetch is in flight must not
  // let A's late response overwrite B's content or clear B's loading state.
  const openRunRef = React.useRef(0);
  const openSkill = React.useCallback(
    async (skill: { id: string; name: string }) => {
      const run = (openRunRef.current += 1);
      setViewing(skill);
      setContent(null);
      setFiles(null);
      setContentError(null);
      setContentLoading(true);
      try {
        const res = await apiFetch(`/api/agents/skills/${encodeURIComponent(skill.id)}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`fetch ${res.status}`);
        const body = (await res.json()) as {
          skill?: { content?: string; instructions?: string; files?: string[] };
        };
        if (openRunRef.current !== run) return;
        // Newer editor.skill runtimes return `instructions`; older ones `content`.
        setContent(body.skill?.instructions ?? body.skill?.content ?? "");
        // `files` is the bundle manifest (references/, recipes/, …); absent on
        // runtimes that predate the folder-structure change.
        setFiles(Array.isArray(body.skill?.files) ? body.skill.files : null);
      } catch (err) {
        if (openRunRef.current !== run) return;
        setContentError(err instanceof Error ? err.message : String(err));
      } finally {
        if (openRunRef.current === run) setContentLoading(false);
      }
    },
    [apiFetch],
  );

  // "New skill" is a chat handoff, not an editor: skills are authored by an
  // agent (skill-creator playbook → `skill_upsert`), so the CTA opens a DM
  // with the composer prefilled — the hub reads `?q=` and seeds its composer.
  const newSkillAgent = React.useMemo(
    () => findOwnAgentManager(agents),
    [agents],
  );
  const startNewSkill = React.useCallback(() => {
    if (!newSkillAgent) return;
    const params = new URLSearchParams();
    params.set("agent", newSkillAgent.id);
    params.set(
      "q",
      t("Let's create a reusable skill. Here's the process I want to capture: "),
    );
    updateShellUrl(
      `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${params.toString()}`,
    );
  }, [newSkillAgent, t, workspaceSlug]);

  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<SkillBandKind | "all">("member");
  // The skills written on this agent computer. A local edition (the Mac app)
  // has no team, so they are the person's own.
  const ownSkillsLabel = t(isLocalEdition() ? "Your skills" : "Team-created");
  const bands = React.useMemo(
    () => groupSkillsByOrigin(caps.skills, (skill) => caps.skillMeta[skill.id], {
      member: ownSkillsLabel,
      builtIn: t("Standard skills"),
      tool: t("From tools"),
      unknown: t("Origin unknown"),
    }),
    [caps.skills, caps.skillMeta, ownSkillsLabel, t],
  );
  const matchingBands = bands.map((band) => ({
    ...band,
    skills: band.skills.filter((skill) => matchesQuery([skill.name, skill.id, skill.description], query)),
  }));
  const matches = matchingBands.reduce((count, band) => count + band.skills.length, 0);
  const visibleBands = matchingBands.filter((band) => category === "all" || band.kind === category);
  const visibleCount = visibleBands.reduce((count, band) => count + band.skills.length, 0);
  const filtering = query.trim().length > 0;
  const categories: { id: SkillBandKind | "all"; label: string; count: number }[] = [
    { id: "member", label: ownSkillsLabel, count: matchingBands.find((band) => band.kind === "member")?.skills.length ?? 0 },
    { id: "default", label: t("Standard skills"), count: matchingBands.find((band) => band.kind === "default")?.skills.length ?? 0 },
    { id: "tool", label: t("From tools"), count: matchingBands.find((band) => band.kind === "tool")?.skills.length ?? 0 },
    ...(bands.some((band) => band.kind === "unknown")
      ? [{ id: "unknown" as const, label: t("Origin unknown"), count: matchingBands.find((band) => band.kind === "unknown")?.skills.length ?? 0 }]
      : []),
    { id: "all", label: t("All skills"), count: matches },
  ];
  const searchSkills = (next: string) => {
    // Starting a search looks across the whole library; category buttons can
    // then narrow those results without resetting the query.
    if (!query.trim() && next.trim()) setCategory("all");
    setQuery(next);
  };

  return (
    <>
      <CapabilityPageShell
        compact
        showRefresh={false}
        controlsSlot={controlsSlot}
        title="Skills"
        subtitle="Skills your team writes for its agents, and the catalog they build on"
        count={visibleCount}
        loading={caps.loading}
        error={caps.error}
        reload={caps.reload}
        empty={
          filtering ? "No skills match your search."
            : category === "member" ? <TeamSkillsEmptyState onNewSkill={startNewSkill} onUpload={canUpload ? () => setUploadOpen(true) : undefined} disabled={!newSkillAgent} />
              : "No skills in this category yet."
        }
        action={
          <DropdownMenu>
            <DropdownMenuTrigger render={
              <Button size="sm" className="h-8 shrink-0 gap-1.5">
                <Plus className="size-3.5" />{t("Add skill")}<ChevronDown className="size-3" />
              </Button>
            } />
            <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
              <DropdownMenuItem onClick={startNewSkill} disabled={!newSkillAgent} className="items-start gap-3 px-3 py-2.5">
                <MessageSquare className="mt-0.5 size-4" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t("Create with Agent Manager")}</span>
                  <span className="text-[11px] text-muted-foreground">{t(newSkillAgent ? "Describe a process to turn into a skill" : "Your Agent Manager isn't available yet.")}</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setUploadOpen(true)} disabled={!canUpload} className="items-start gap-3 px-3 py-2.5">
                <Upload className="mt-0.5 size-4" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t("Upload skill")}</span>
                  <span className="text-[11px] text-muted-foreground">{t(canUpload ? "Markdown, .zip or .skill" : "Only owners and admins can upload shared skills.")}</span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        toolbar={
          <CapabilitySearchBox
            value={query}
            onChange={searchSkills}
            placeholder="Search skills…"
            size="sm"
            className="min-w-0 flex-1 @2xl/organization:w-56 @2xl/organization:flex-none"
            matches={matches}
            total={caps.skills.length}
          />
        }
        filters={
          <div role="group" aria-label={t("Skill categories")} className="flex items-center gap-1.5">
            {categories.map((entry) => (
              <FilterChip
                key={entry.id}
                active={category === entry.id}
                count={entry.count}
                onClick={() => setCategory(entry.id)}
              >
                {entry.label}
              </FilterChip>
            ))}
          </div>
        }
      >
        {/* As many columns as the window has room for: the library is one of
            two tabs beside a full-width table, and a capped grid left most of
            a wide screen empty. */}
        <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4">
          {visibleBands.flatMap((band) => band.skills.map((skill) => (
            <SkillCard
              key={skill.id}
              skill={skill}
              users={caps.skillUsers.get(skill.id) ?? []}
              origin={category === "all" ? band.label : undefined}
              onOpen={() => void openSkill({ id: skill.id, name: skill.name || skill.id })}
            />
          )))}
        </div>
      </CapabilityPageShell>

      {uploadOpen ? (
        <SkillUploadDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          onUploaded={() => { setQuery(""); setCategory("member"); caps.reload(); }}
        />
      ) : null}

      {/* Dialog, not a side sheet: a skill is read like a document, and the
          centered panel gives the SKILL.md body a real measure instead of a
          strip beside the list. */}
      <Dialog
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      >
        <DialogContent className="flex max-h-[85vh] w-[min(768px,92vw)] max-w-none flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b px-5 py-4 text-left">
            <DialogTitle className="flex items-center gap-2 text-base">
              <SkillsIcon className="size-4 shrink-0 text-muted-foreground" />
              {viewing?.name}
            </DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              {viewing?.id}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SkillOriginSection
              meta={viewing ? caps.skillMeta[viewing.id] : undefined}
              memberName={memberName}
            />
            <SkillUsedBySection
              users={viewing ? (caps.skillUsers.get(viewing.id) ?? []) : []}
              workspaceSlug={workspaceSlug}
            />
        {contentLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-4 w-full" />
            ))}
          </div>
        ) : contentError ? (
          <div className="m-4 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{contentError}</span>
          </div>
        ) : (
          <>
            <SkillFilesSection files={files} />
            {content && content.trim().length > 0 ? (
              <MarkdownRenderer text={content} />
            ) : (
              <p className="p-4 text-xs text-muted-foreground">
                {t("This skill has no content.")}
              </p>
            )}
          </>
        )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
