"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  ArrowRight,
  ArrowUpCircle,
  Check,
  Info,
  KeyRound,
  Loader2,
  MessageSquare,
  Search,
  Terminal,
  Trash2,
  TriangleAlert,
  UserPlus,
} from "lucide-react";

import { SkillsIcon, ToolsIcon } from "@/components/icons/emblems";
import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import { AgentProfileFrame } from "@/components/agents/agent-profile-frame";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { useViewerProfile } from "@/components/chat/use-viewer-profile";
import { useRuntimeSecretKeys } from "@/components/settings/use-runtime-secret-status";
import { buildAgentDetailUrl, buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { AGENT_INTRO_PARAM } from "@/lib/chat/agent-intro";
import { useLocale, useT } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { integrationsKeys } from "@/lib/query/keys";
import {
  getSpecialistTemplate,
  HUB_SPECIALIST_TEMPLATES,
  isSpecialistUpdateAvailable,
  specialistChangelogSince,
} from "@/lib/specialists/templates";
import { isSpecialistOfferedHere } from "@/lib/specialists/local-edition";
import { addSpecialist } from "@/lib/specialists/add-from-client";
import type { SpecialistTemplate } from "@/lib/specialists/types";
import type { RuntimeTool } from "@/components/integrations/runtime-tool-card";
import type { InstallSpecialist } from "@/components/integrations/runtime-tool-install-dialog";
import { SpecialistHighlights } from "@/components/integrations/specialist-highlights";
import {
  findMyInstance,
  findMyInstanceId,
  specialistsInstallingOnServer,
} from "@/components/integrations/specialist-instances";
import {
  useSpecialistUpdateQueue,
  useSpecialistUpdateVisit,
  type SpecialistUpdateState,
} from "@/components/integrations/specialist-update-queue";
import {
  actionPillClass,
  ServiceLogoBadge,
  SpecialistUpdatePill,
  SpecialistUpdatesList,
  type SpecialistUpdateRow,
} from "@/components/integrations/specialist-updates-list";
import { cn } from "@/lib/utils";

/**
 * One required-runtime-secret row in the preview sheet's "Required API key" card.
 * `status` reflects `useRuntimeSecretKeys()`: `set` (green check), `missing`
 * (amber warning), or `unknown` (agent computer asleep/unreachable — show neutral, never
 * a false "missing").
 */
function RequiredSecretRow({
  secretKey,
  summary,
  status,
  optional,
  t,
}: {
  secretKey: string;
  summary: string;
  status: "set" | "missing" | "unknown";
  optional?: boolean;
  t: ReturnType<typeof useT>;
}) {
  // An optional (backup) key that isn't set is not a problem — show it neutral
  // ("Optional"), never the amber "Not set" warning reserved for hard requirements.
  const optionalMissing = optional && status === "missing";
  return (
    <div className="flex items-start gap-2">
      {status === "set" ? (
        <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      ) : optionalMissing ? (
        <KeyRound className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      ) : status === "missing" ? (
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <KeyRound className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            {secretKey}
          </code>
          {status === "set" ? (
            <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              {t("Configured")}
            </span>
          ) : optionalMissing ? (
            <span className="text-[10px] font-medium text-muted-foreground">
              {t("Optional")}
            </span>
          ) : status === "missing" ? (
            <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
              {t("Not set")}
            </span>
          ) : null}
        </div>
        <p className="text-[11px] leading-4 text-muted-foreground">{summary}</p>
      </div>
    </div>
  );
}

/**
 * A chat with one agent: the Direct messages surface with that agent
 * preselected — the same URL the agent's detail page and the team roster
 * navigate to — plus `intro=1`, so a teammate the person has never talked to
 * opens with a Self introduction prompt block ready to send (`agent-intro.ts`).
 * Once they have met, the chat page drops the param and is just the agent's chat.
 */
export function buildAgentChatUrl(workspaceSlug: string, agentId: string): string {
  return `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(agentId)}&${AGENT_INTRO_PARAM}=1`;
}

// The talent-offer card in chat wears the same badge.
export { ServiceLogoBadge };

/**
 * The Agents hub gallery: each card is a predefined specialist agent the user
 * can "Add to team". Clicking a card opens the specialist's localized profile
 * and setup requirements before confirming. `instant` specialists (freee) are created via the
 * add route and the user authorizes the connection from the detail page; `cli`
 * specialists (Lark, Browser) hand off to the runtime-tool install flow.
 */
export function SpecialistGallery({
  search,
  category = null,
  openSlug = null,
  onInstallCli,
  cliTools = null,
  canInstallCli = false,
  hiringSlug = null,
}: {
  search: string;
  category?: string | null;
  /**
   * A specialist whose sheet opens on arrival (`?specialist=<slug>`): where
   * an Agent Manager's Talent pool card sends a specialist it can't add from
   * the chat, so the add flow here stays the only one.
   */
  openSlug?: string | null;
  /** Hand off a CLI-provisioned add; the specialist's slug and localized name frame the install dialog. */
  onInstallCli: (toolKey: string, specialist: InstallSpecialist) => void;
  /** Runtime tool catalog rows (with probe-backed `installed`), null while loading. */
  cliTools?: RuntimeTool[] | null;
  /** Owner/admin — allowed to put a missing CLI on the shared runtime. */
  canInstallCli?: boolean;
  /**
   * The CLI specialist whose hire this page started and is still running —
   * known the moment it starts, before the agent computer's install claim
   * reaches the next poll. Its dialog may be closed ("Run in background").
   */
  hiringSlug?: string | null;
}) {
  const t = useT();
  const { locale } = useLocale();
  const workspaceSlug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const { fleetAgents, agents, refreshAgents } = useRuntimeAgents();
  // The line itself lives above the pages, so leaving this one doesn't stop
  // an update or forget how far it got.
  const updates = useSpecialistUpdateQueue();
  useSpecialistUpdateVisit();
  // A reload does forget the line. An update it had sent still runs on the
  // agent computer, whose install claim says so: the row reads "Updating…"
  // rather than offering an Update that would only be refused as busy. The
  // same claim on a specialist not yet on the team is its hire.
  const viewer = useViewerProfile();
  const installingOnServer = React.useMemo(
    () => specialistsInstallingOnServer(cliTools, viewer?.userId ?? null),
    [cliTools, viewer?.userId],
  );
  const updateState = React.useCallback(
    (slug: string): SpecialistUpdateState | null =>
      updates.entries[slug]?.state ?? (installingOnServer.has(slug) ? "updating" : null),
    [updates.entries, installingOnServer],
  );
  const installsInFlight = React.useMemo(() => {
    if (!hiringSlug || installingOnServer.has(hiringSlug)) return installingOnServer;
    return new Set([...installingOnServer, hiringSlug]);
  }, [hiringSlug, installingOnServer]);
  // The page polls the install rows while one is open; when one of these
  // closes, the agent list is read again so the row shows the new version, or
  // the new teammate. A hire stays "Adding…" until that read lands: the card
  // never flashes "Hire" between the install finishing and the agent showing.
  const [settling, setSettling] = React.useState<ReadonlySet<string>>(() => new Set());
  const wasInFlight = React.useRef(installsInFlight);
  React.useEffect(() => {
    const ended = [...wasInFlight.current].filter((slug) => !installsInFlight.has(slug));
    wasInFlight.current = installsInFlight;
    if (ended.length === 0) return;
    setSettling((prev) => new Set([...prev, ...ended]));
    void refreshAgents().finally(() =>
      setSettling((prev) => {
        const next = new Set(prev);
        for (const slug of ended) next.delete(slug);
        return next;
      }),
    );
  }, [refreshAgents, installsInFlight]);

  // A specialist is "added" when the current member owns an instance of it —
  // either the per-member `<slug>-<hash>` agent or the legacy workspace-scoped
  // bare slug.
  const isAdded = React.useCallback(
    (slug: string) => findMyInstanceId(fleetAgents, slug) !== null,
    [fleetAgents],
  );
  // A hire still running in the background: the card and the sheet say
  // "Adding…" instead of offering Hire again.
  const isHiring = React.useCallback(
    (slug: string) => !isAdded(slug) && (installsInFlight.has(slug) || settling.has(slug)),
    [installsInFlight, isAdded, settling],
  );
  // An installed instance whose stamped `template_version` trails the catalog
  // version has an update available (semver-aware). One that was just updated
  // here is current even before the agent list has been read again.
  const isUpdatable = React.useCallback(
    (tpl: SpecialistTemplate) =>
      updates.entries[tpl.slug]?.state !== "done" &&
      isSpecialistUpdateAvailable(
        findMyInstance(agents, tpl.slug)?.template_version,
        tpl.version,
      ),
    [agents, updates.entries],
  );

  const [previewSlug, setPreviewSlug] = React.useState<string | null>(null);
  // Open the deep-linked sheet, and again when another card links a different
  // specialist while the page is already showing.
  React.useEffect(() => {
    const template = openSlug ? getSpecialistTemplate(openSlug) : null;
    if (template) setPreviewSlug(template.slug);
  }, [openSlug]);

  const needle = search.trim().toLowerCase();
  const visible = React.useMemo(() => {
    return HUB_SPECIALIST_TEMPLATES.filter((tpl) => {
      // The Mac app offers the specialists that work there. One a person
      // already added stays, so it can still be opened and updated here.
      if (!isSpecialistOfferedHere(tpl.slug) && !isAdded(tpl.slug)) return false;
      if (category && tpl.category !== category) return false;
      if (!needle) return true;
      const copy = tpl.copy[locale] ?? tpl.copy[DEFAULT_LOCALE];
      return [copy.name, copy.description, tpl.category, tpl.slug].some((f) =>
        f.toLowerCase().includes(needle),
      );
    });
  }, [needle, locale, category, isAdded]);

  const previewTemplate = previewSlug
    ? HUB_SPECIALIST_TEMPLATES.find(
        (tpl) => tpl.slug === previewSlug && (isSpecialistOfferedHere(tpl.slug) || isAdded(tpl.slug)),
      ) ?? null
    : null;

  // --- the update list ---------------------------------------------------
  const startUpdates = updates.enqueue;
  // Mine that trail their template, plus the ones updated (or tried) during
  // this visit or while away from it — a finished row keeps its place and
  // turns into "Up to date". Catalog order, so nothing reshuffles as rows
  // finish.
  const updateTemplates = React.useMemo(
    () =>
      HUB_SPECIALIST_TEMPLATES.filter(
        (tpl) =>
          updates.entries[tpl.slug] !== undefined ||
          (findMyInstanceId(fleetAgents, tpl.slug) !== null &&
            isSpecialistUpdateAvailable(
              findMyInstance(agents, tpl.slug)?.template_version,
              tpl.version,
            )),
      ),
    [agents, fleetAgents, updates.entries],
  );
  // What each update would replace that the member edited. Supabase only (it
  // doesn't wake the agent computer), and read again whenever the set of
  // trailing installs changes. The list stands without it: this only adds
  // the "you edited…" line.
  const pending = updateTemplates
    .filter((tpl) => updateState(tpl.slug) !== "done")
    .map((tpl) => `${tpl.slug}@${findMyInstance(agents, tpl.slug)?.template_version ?? ""}`)
    .join(",");
  const diffs = useQuery({
    queryKey: integrationsKeys.specialistUpdates(workspaceSlug, pending),
    enabled: Boolean(workspaceSlug) && pending.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const res = await apiFetch(`/api/agents/specialists/updates`);
      if (!res.ok) return [];
      const body = (await res.json().catch(() => null)) as {
        specialists?: { agentSlug: string; userCustomized?: string[] }[];
      } | null;
      return body?.specialists ?? [];
    },
  }).data;
  const updateRows = React.useMemo<SpecialistUpdateRow[]>(
    () =>
      updateTemplates
        // The list follows the category in view, like the cards under it.
        .filter((tpl) => !category || tpl.category === category)
        .map((tpl) => {
          const entry = updates.entries[tpl.slug];
          // The version the update started from: once it lands the agent row
          // carries the new one, and the row still says what it moved from.
          const installedVersion =
            entry?.startedFrom ?? findMyInstance(agents, tpl.slug)?.template_version ?? null;
          const agentSlug = findMyInstanceId(fleetAgents, tpl.slug);
          return {
            template: tpl,
            installedVersion,
            whatsNew: specialistChangelogSince(tpl, installedVersion),
            state: updateState(tpl.slug),
            error: entry?.error ?? null,
            customized: diffs?.find((d) => d.agentSlug === agentSlug)?.userCustomized ?? [],
          };
        }),
    [agents, category, diffs, fleetAgents, updateState, updateTemplates, updates.entries],
  );
  const chatWith = (tpl: SpecialistTemplate) => {
    const instanceId = findMyInstanceId(fleetAgents, tpl.slug);
    if (instanceId) updateShellUrl(buildAgentChatUrl(workspaceSlug, instanceId));
  };
  // Searching is looking for one specialist: the list steps aside, and the
  // card found still carries its own Update pill.
  const showUpdates = !needle && updateRows.length > 0;
  const catalogTitle = needle ? t("Search results") : category ? t(category) : t("All specialists");

  return (
    <>
      {showUpdates ? (
        <SpecialistUpdatesList
          rows={updateRows}
          locale={locale}
          onUpdate={(tpl) => startUpdates([tpl])}
          onUpdateAll={() =>
            startUpdates(
              updateRows
                .filter((row) => row.state === null || row.state === "failed")
                .map((row) => row.template),
            )
          }
          onOpen={(tpl) => setPreviewSlug(tpl.slug)}
          onChat={chatWith}
        />
      ) : null}

      {!category && !needle ? (
        <SpecialistHighlights templates={visible} locale={locale} onOpen={setPreviewSlug} profileOpen={previewTemplate !== null} />
      ) : null}

      <section aria-label={catalogTitle} className={cn("space-y-3", showUpdates && "mt-2")}>
        <div className="flex min-h-8 items-center gap-2.5">
          <h2 className="text-base font-semibold tracking-tight">
            {catalogTitle}
          </h2>
          <span className="text-xs tabular-nums text-muted-foreground">{visible.length}</span>
        </div>
        {visible.length === 0 ? (
          <div role="status" className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-14 text-center">
            <Search aria-hidden="true" className="mb-3 size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">{t("No specialists found")}</p>
            <p className="mt-1.5 text-sm text-muted-foreground">{t("Try another search or browse a different category.")}</p>
          </div>
        ) : (
          <div className="grid gap-4 @lg/agent:grid-cols-2 @4xl/agent:grid-cols-3">
            {visible.map((tpl) => {
              const instanceId = findMyInstanceId(fleetAgents, tpl.slug);
              return (
                <SpecialistCard
                  key={tpl.slug}
                  template={tpl}
                  locale={locale}
                  added={instanceId !== null}
                  hiring={isHiring(tpl.slug)}
                  updateAvailable={isUpdatable(tpl)}
                  updateState={updateState(tpl.slug)}
                  installedVersion={findMyInstance(agents, tpl.slug)?.template_version ?? null}
                  onOpen={() => setPreviewSlug(tpl.slug)}
                  onChat={instanceId ? () => chatWith(tpl) : null}
                  onUpdate={() => startUpdates([tpl])}
                />
              );
            })}
          </div>
        )}
      </section>

      <SpecialistPreviewSheet
        template={previewTemplate}
        locale={locale}
        added={previewTemplate ? isAdded(previewTemplate.slug) : false}
        hiring={previewTemplate ? isHiring(previewTemplate.slug) : false}
        updateAvailable={previewTemplate ? isUpdatable(previewTemplate) : false}
        updateState={previewTemplate ? updateState(previewTemplate.slug) : null}
        onUpdate={() => previewTemplate && startUpdates([previewTemplate])}
        onOpenChange={(open) => {
          if (open) return;
          setPreviewSlug(null);
          // Drop the deep link once its sheet closes, so the same card can
          // open it again and a reload doesn't.
          if (openSlug) {
            const url = new URL(window.location.href);
            url.searchParams.delete("specialist");
            updateShellUrl(`${url.pathname}${url.search}`, "replace");
          }
        }}
        onInstallCli={onInstallCli}
        cliTools={cliTools}
        canInstallCli={canInstallCli}
        t={t}
      />
    </>
  );
}

function SpecialistCard({
  template,
  locale,
  added,
  hiring,
  updateAvailable,
  updateState,
  installedVersion,
  onOpen,
  onChat,
  onUpdate,
}: {
  template: SpecialistTemplate;
  locale: string;
  added: boolean;
  /** Its hire is still running (the install dialog may be closed). */
  hiring: boolean;
  updateAvailable: boolean;
  /** Where this specialist's update stands in the page's queue, if it was asked for. */
  updateState: SpecialistUpdateState | null;
  /** The caller's stamped `template_version`, or null (not added / unstamped). */
  installedVersion: string | null;
  onOpen: () => void;
  /** Jump to a chat with the caller's instance; null until the specialist is on the team. */
  onChat: (() => void) | null;
  onUpdate: () => void;
}) {
  const t = useT();
  const copy = template.copy[locale as keyof typeof template.copy] ?? template.copy[DEFAULT_LOCALE];
  // Skills the specialist ships with: the concrete attached ids when known
  // (e.g. Office's `xlsx`/`docx`/`pptx`), otherwise the descriptor's surfaces for
  // bundle specialists whose ids resolve at install (e.g. Lark).
  const skillCount =
    template.skillNames?.length ?? template.skills?.areas?.length ?? 0;
  // The chip reads as the catalog version — what this specialist is at today —
  // so it says the same thing whether or not you've added it. The one exception
  // is an install that trails: there it spells out the jump the Update pill
  // offers. An added-but-unstamped legacy row has no version to show and is
  // never offered updates, so it falls back to the catalog number.
  const versionLabel =
    updateAvailable && installedVersion
      ? `v${installedVersion} → ${template.version}`
      : `v${template.version}`;

  return (
    <div
      className="group relative flex h-full flex-col rounded-2xl border bg-card p-4 text-left transition-[border-color,box-shadow] focus-within:border-foreground/20 hover:border-foreground/20 hover:shadow-sm"
    >
      {/* The whole card opens the preview sheet through this stretched
          button. It is a sibling of the content rather than its parent so the
          Chat action in the footer can be a button of its own (a button can't
          nest inside a button); anything positioned later in the card paints
          above it and keeps its own click. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={copy.name}
        className="absolute inset-0 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <div className="flex items-start gap-3">
        {/* No tile behind the mark: it is already a solid, coloured shape, and
            a plate around it only ate the room the emblem needs to read.
            `tight` crops the viewBox to the silhouette — the 100-unit box
            reserves a third of its width for a glow that is invisible here. */}
        <div className="pointer-events-none relative size-12 shrink-0">
          <SpecialistAvatar slug={template.slug} title={copy.name} px={48} tight />
          {template.logo ? <ServiceLogoBadge src={template.logo} className="size-5" /> : null}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] leading-5 font-semibold tracking-tight [overflow-wrap:anywhere]">{copy.name}</h3>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
            <span className="min-w-0 truncate">{t(template.category)}</span>
            <span aria-hidden className="opacity-40">
              ·
            </span>
            <span
              title={t("Version")}
              className={cn(
                "shrink-0 font-mono text-[10px] tabular-nums",
                // The same blue as the hint dot on the Talent rail icon: an
                // update is something new, not a warning.
                updateAvailable && "font-semibold text-sky-700 dark:text-sky-300",
              )}
            >
              {versionLabel}
            </span>
          </div>
        </div>
      </div>

      <p className="mt-3 line-clamp-2 flex-1 text-[13px] leading-[1.65] text-foreground/70">
        {copy.description}
      </p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
        {added ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="size-3.5 shrink-0" />
            <span className="truncate">{t("On your team")}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-3 text-[11px] tabular-nums text-muted-foreground">
            {template.toolNames.length > 0 ? (
              <span className="inline-flex items-center gap-1" title={t("Preset tools")}>
                <ToolsIcon className="size-3" />
                {template.toolNames.length}
              </span>
            ) : null}
            {skillCount > 0 ? (
              <span className="inline-flex items-center gap-1" title={t("Skills")}>
                <SkillsIcon className="size-3" />
                {skillCount}
              </span>
            ) : null}
          </span>
        )}
        {added ? (
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {/* An install that trails gets the Update pill next to Chat, and
                the same pill shows the update's progress when it was started
                from the list above or from the sheet. */}
            {updateAvailable ? (
              <SpecialistUpdatePill name={copy.name} state={updateState} onUpdate={onUpdate} />
            ) : null}
            {/* A recruited teammate's first job is a conversation, so the
                card's action goes straight to their chat; the details sheet
                (what's new, remove) stays a click away on the rest of the
                card. */}
            <button
              type="button"
              onClick={onChat ?? onOpen}
              aria-label={t("Chat with agent", { name: copy.name })}
              className={actionPillClass("quiet", "relative z-10")}
            >
              {t("Chat")}
            </button>
          </span>
        ) : hiring ? (
          // Still joining in the background: the pill says so instead of
          // offering Hire again. The card still opens the sheet.
          <span role="status" className={actionPillClass("quiet", "text-muted-foreground")}>
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
            {t("Adding…")}
          </span>
        ) : (
          // Not a button of its own: the whole card opens the sheet, where
          // Hire is confirmed. The pill says what that click is for.
          <span className={actionPillClass("quiet", "group-hover:bg-foreground/10")}>{t("Hire")}</span>
        )}
      </div>
    </div>
  );
}

function SpecialistPreviewSheet({
  template,
  locale,
  added,
  hiring,
  updateAvailable,
  updateState,
  onUpdate,
  onOpenChange,
  onInstallCli,
  cliTools,
  canInstallCli,
  t,
}: {
  template: SpecialistTemplate | null;
  locale: string;
  added: boolean;
  /** Its hire is still running in the background: Hire waits instead of starting another. */
  hiring: boolean;
  updateAvailable: boolean;
  /** Where this specialist's update stands in the page's queue, if it was asked for. */
  updateState: SpecialistUpdateState | null;
  /** Ask for the update through the page's queue (one update at a time, page-wide). */
  onUpdate: () => void;
  onOpenChange: (open: boolean) => void;
  onInstallCli: (toolKey: string, specialist: InstallSpecialist) => void;
  cliTools: RuntimeTool[] | null;
  canInstallCli: boolean;
  t: ReturnType<typeof useT>;
}) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const { fleetAgents, agents, refreshAgents } = useRuntimeAgents();
  // Names of runtime secrets currently set (or null while loading/unknown — the
  // read is passive and won't wake a scaled-to-zero runtime). Fail closed on
  // null: show a required key as "required" without claiming it's missing.
  const secretKeys = useRuntimeSecretKeys();
  const [busy, setBusy] = React.useState(false);
  const [justAdded, setJustAdded] = React.useState(false);

  // Reset the transient state whenever a different specialist opens.
  React.useEffect(() => {
    setJustAdded(false);
    setBusy(false);
  }, [template?.slug]);

  if (!template) return <Dialog open={false} onOpenChange={onOpenChange} />;

  const copy = template.copy[locale as keyof typeof template.copy] ?? template.copy[DEFAULT_LOCALE];
  const profileHtml = copy.profileHtml?.trim() || null;
  const isAdded = added || justAdded;

  // --- CLI prerequisite ----------------------------------------------------
  // A CLI-provisioned specialist rides on a workspace-level runtime tool.
  // Installing that tool is an owner/admin action (the API enforces it), so
  // members can only add once it's present — the sheet mirrors that instead
  // of letting the add run into a 403.
  const cliToolKey =
    template.provision.kind === "cli" ? template.provision.toolKey : null;
  const cliTool = cliToolKey
    ? cliTools?.find((tool) => tool.key === cliToolKey) ?? null
    : null;
  const cliLabel = cliTool ? t(cliTool.label) : cliToolKey ?? "";
  const cliInstalled = cliTool?.installed === true;
  const cliBlocked = cliToolKey !== null && !cliInstalled && !canInstallCli;
  // Until the tool catalog answers, the add handler couldn't resolve the tool
  // anyway (it would close the sheet and silently do nothing) — hold the
  // button instead. The status chip shows "Checking..." meanwhile.
  const cliPending = cliToolKey !== null && !cliTool;
  const hasSetupRequirements =
    (cliToolKey !== null && cliTool?.cli !== false) ||
    (template.requiredSecrets?.length ?? 0) > 0;

  // The "what happens when you add this" line, if any.
  const nextStepNote =
    cliToolKey !== null
      ? cliInstalled
        ? t(
            '"{tool}" is already installed in this agent computer — adding creates your own specialist agent.',
            { tool: cliLabel },
          )
        : canInstallCli
          ? t("Adding installs the required agent computer tools, then this specialist joins your team.")
          : t(
              'This specialist needs "{tool}" installed in this agent computer first. Ask an agent computer owner or admin to install it.',
              { tool: cliLabel },
            )
      : template.connections.some((c) => c.kind === "mcp" || c.kind === "rest")
        ? t("After adding, you'll authorize its connection from the specialist's detail page.")
        : (template.lanes ?? []).length > 0
          ? // Lane-connected specialists without connection rows (Reviews, GWS)
            // sign the member in from the agent's own chat surface instead.
            t("After adding, you'll sign in with your own account in the agent's chat.")
          : null;

  // The recruit's chat, not its detail page: talking to the new teammate is
  // the next thing to do, and the chat header still links to the detail page.
  const openChat = () => {
    const agentId = findMyInstanceId(fleetAgents, template.slug);
    if (agentId) {
      updateShellUrl(buildAgentChatUrl(workspaceSlug, agentId));
      onOpenChange(false);
    } else {
      toast.success(t("Added to your team — find it under Agents."));
      onOpenChange(false);
    }
  };

  const addToTeam = async () => {
    // The button is disabled in this state; belt-and-braces for other paths.
    if (cliBlocked) return;
    if (template.provision.kind === "cli") {
      onOpenChange(false);
      onInstallCli(template.provision.toolKey, { slug: template.slug, name: copy.name });
      return;
    }
    setBusy(true);
    try {
      await addSpecialist(apiFetch, template);
      await refreshAgents();
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      setJustAdded(true);
      toast.success(t("{name} added to your team.", { name: copy.name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // "Update" goes through the page's queue (`onUpdate`), so the sheet, the
  // card behind it and the update list show the same progress. The sheet stays
  // open: when the update lands, the banner goes and the button becomes Chat.
  const updating = updateState === "queued" || updateState === "updating";
  const installedVersion = findMyInstance(agents, template.slug)?.template_version ?? null;
  const whatsNew = updateAvailable ? specialistChangelogSince(template, installedVersion) : [];

  const removeFromTeam = async () => {
    // Remove only the caller's own instance of the specialist. For a CLI
    // specialist this deletes their agent (and their per-agent Lark/Google
    // login) but leaves the shared runtime binary installed for everyone else —
    // a full binary teardown is the separate owner/admin uninstall.
    setBusy(true);
    try {
      const res = await apiFetch(`/api/agents/specialists/${template.slug}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `remove failed (${res.status})`);
      }
      await refreshAgents();
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      toast.success(t("{name} removed from your team.", { name: copy.name }));
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] w-full flex-col gap-0 overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0 gap-0 border-b px-6 py-4 pr-12">
          <DialogTitle className="truncate text-base leading-tight">{copy.name}</DialogTitle>
          {/* Same category · version pairing as the gallery card, so the
              sheet confirms the number the user clicked through from. The
              installed→latest jump stays in the update banner below. */}
          <DialogDescription className="mt-1 flex items-baseline gap-1.5 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{t(template.category)}</span>
            <span aria-hidden className="opacity-40">
              ·
            </span>
            <span
              title={t("Version")}
              className="shrink-0 font-mono text-[10px] tabular-nums"
            >
              v{template.version}
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4 sm:px-4 sm:py-5">
          {updateAvailable ? (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-800 dark:text-sky-200">
                <ArrowUpCircle className="size-3.5" />
                {t("What's new")}
                <span className="ml-auto font-mono text-[10px] tabular-nums opacity-70">
                  {installedVersion ?? "?"} → {template.version}
                </span>
              </div>
              {/* Every version the install skipped, not only the newest. */}
              {whatsNew.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11px] leading-5 text-foreground/80">
                  {whatsNew.map((entry) => (
                    <li key={entry.version} className="flex gap-2">
                      {whatsNew.length > 1 ? (
                        <span className="mt-px w-9 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                          {entry.version}
                        </span>
                      ) : null}
                      <span className="min-w-0">{t(entry.summary)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                {t("Updating replaces the name, description, instructions and model with the new version.")}
              </p>
            </div>
          ) : null}
          {profileHtml ? (
            <AgentProfileFrame
              key={template.slug}
              html={profileHtml}
              title={t("{name} profile", { name: copy.name })}
              slug={template.slug}
              name={copy.name}
              templateId={template.slug}
              fit="natural"
              onNavigate={(target) => {
                if (target !== "channels") return;
                const instanceId = findMyInstanceId(fleetAgents, template.slug);
                if (!instanceId) {
                  toast(t("Hire this specialist to set up its connections."));
                  return;
                }
                onOpenChange(false);
                updateShellUrl(`${buildAgentDetailUrl(workspaceSlug, instanceId)}?tab=channels`);
              }}
            />
          ) : (
            <p className="px-3 text-sm leading-6 text-foreground/80">{copy.description}</p>
          )}

          {hasSetupRequirements ? (
            <div className="space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {t("Set up")}
              </p>

              {/* Required workspace CLI — the gating prerequisite, so it leads
                  the group. Status comes from the probe-backed tool catalog;
                  while it's loading (or the probe failed) we show a neutral
                  "Checking..." instead of a false "Not installed". Activation-style
                  tools (`cli: false`, e.g. Browser) are hidden: they never appear
                  on Settings → CLI tools, so the card and its deep link would
                  dead-end — the Add button drives their install on its own. */}
              {cliToolKey && cliTool?.cli !== false ? (
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <Terminal className="size-3.5 text-muted-foreground" />
                    <span className="text-xs font-medium">{t("Required CLI tool")}</span>
                    {cliInstalled ? (
                      <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <Check className="size-3" />
                        {t("Installed")}
                      </span>
                    ) : cliTool && cliTool.installed === false ? (
                      <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                        <TriangleAlert className="size-3" />
                        {t("Not installed")}
                      </span>
                    ) : (
                      <span className="ml-auto text-[11px] text-muted-foreground">
                        {t("Checking...")}
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {cliToolKey}
                    </code>
                    <span className="min-w-0 truncate text-[11px] leading-4 text-muted-foreground">
                      {cliTool ? t(cliTool.label) : null}
                    </span>
                    {cliTool && cliTool.installed === false ? (
                      // Deep link to the durable install surface (Settings →
                      // CLI tools) — read-only for members, but it shows who
                      // can install and what's there.
                      <button
                        type="button"
                        onClick={() => {
                          onOpenChange(false);
                          updateShellUrl(
                            buildModuleUrl(workspaceSlug, "settings", "CLI tools"),
                          );
                        }}
                        className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-foreground/80 transition-colors hover:text-foreground hover:underline"
                      >
                        {t("Open CLI settings")}
                        <ArrowRight className="size-3" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Required API key(s) */}
              {template.requiredSecrets && template.requiredSecrets.length > 0 ? (
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="size-3.5 text-muted-foreground" />
                    <span className="text-xs font-medium">
                      {template.requiredSecrets.length > 1
                        ? t("Required API keys")
                        : t("Required API key")}
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-2.5">
                    {template.requiredSecrets.map((secret) => (
                      <RequiredSecretRow
                        key={secret.key}
                        secretKey={secret.key}
                        summary={t(secret.summary)}
                        optional={secret.optional}
                        status={
                          secretKeys === null
                            ? "unknown"
                            : secretKeys.has(secret.key)
                              ? "set"
                              : "missing"
                        }
                        t={t}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

            </div>
          ) : null}

          {/* The "what happens on add" line (CLI install or connection to
              authorize). Skipped for a plain instant specialist, and once the
              specialist is on the team — it describes the add, so it reads
              stale next to a recruit. Required-API-key reminders live in their
              own card in the setup section above. When the add is blocked
              (member + missing CLI) the note turns amber — it's the reason the
              button below is disabled. */}
          {nextStepNote && !isAdded ? (
            <div
              className={cn(
                "rounded-lg p-3 text-xs leading-5",
                cliBlocked
                  ? "border border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300"
                  : "bg-muted/40 text-muted-foreground",
              )}
            >
              <div className="flex items-start gap-2">
                {cliBlocked ? (
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                ) : (
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                )}
                <span>{nextStepNote}</span>
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter className="shrink-0 flex-row gap-2 border-t px-6 py-4">
          {isAdded ? (
            <>
              <Button
                variant="outline"
                className="flex-1 gap-1.5 text-destructive hover:text-destructive"
                onClick={removeFromTeam}
                disabled={busy || updating}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Trash2 className="size-4" />
                )}
                {t("Remove from team")}
              </Button>
              {updateAvailable ? (
                <Button className="flex-1 gap-1.5" onClick={onUpdate} disabled={busy || updating}>
                  {updating ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ArrowUpCircle className="size-4" />
                  )}
                  {updating ? t("Updating…") : updateState === "failed" ? t("Retry") : t("Update")}
                </Button>
              ) : (
                <Button className="flex-1 gap-1.5" onClick={openChat} disabled={busy}>
                  <MessageSquare className="size-4" />
                  {t("Chat")}
                </Button>
              )}
            </>
          ) : (
            <>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                {t("Cancel")}
              </Button>
              <Button
                className="flex-1 gap-1.5"
                onClick={addToTeam}
                disabled={busy || hiring || cliBlocked || cliPending}
              >
                {busy || hiring ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <UserPlus className="size-4" />
                )}
                {hiring ? t("Adding…") : t("Hire")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

