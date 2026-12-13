"use client";

import {
  Bot,
  FileCode2,
  UserRound,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  Upload,
} from "lucide-react";
import {
  McpIcon,
  ModelIcon,
  SkillsIcon,
  SubagentsIcon,
  ToolsIcon,
  VersionsIcon,
} from "@/components/icons/emblems";
import * as React from "react";
import toast from "react-hot-toast";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent, RuntimeAgentVersion } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { ModelLabel } from "@/components/agents/agent-model-picker";
import { cn } from "@/lib/utils";
import {
  agentVersionChanges,
  previousAgentVersion,
  versionEditorName,
} from "@/lib/agents/version-diff";
import { AgentVersionChanges } from "./version-changes";
import { agentNeedsReview } from "../status-badges";
import { formatAgentVersionRelative, formatAgentVersionTime } from "../utils";

type AgentVersionsResponse = {
  agent?: {
    publishedVersionId?: string | null;
    activeVersionId?: string | null;
  };
  versions?: RuntimeAgentVersion[];
  error?: string;
  runtimeOutdated?: boolean;
};

export function AgentVersions({ agent }: { agent: Agent }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [versions, setVersions] = React.useState<RuntimeAgentVersion[]>([]);
  const [versionAgent, setVersionAgent] = React.useState<
    AgentVersionsResponse["agent"] | null
  >(null);
  const [selectedVersionId, setSelectedVersionId] = React.useState<
    string | null
  >(null);
  // Starts true: the effect below fetches immediately on mount, and a false
  // initial value paints the "No restore points yet" empty state for the
  // first frame(s) before the effect flips it.
  const [loadingVersions, setLoadingVersions] = React.useState(true);
  const [versionsRuntimeOutdated, setVersionsRuntimeOutdated] =
    React.useState(false);
  const [restoringVersion, setRestoringVersion] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const reviewNeeded = agentNeedsReview(agent);
  const publishedVersionId =
    versionAgent?.publishedVersionId ?? agent.publishedVersionId ?? null;
  const activeVersionId =
    versionAgent?.activeVersionId ?? agent.activeVersionId ?? null;
  const selectedVersion =
    versions.find((version) => version.id === selectedVersionId) ??
    versions[0] ??
    null;

  const loadVersions = React.useCallback(
    async (signal?: AbortSignal) => {
      setLoadingVersions(true);
      setError(null);
      try {
        const res = await apiFetch(
          `/api/agents/${encodeURIComponent(agent.id)}/versions`,
          {
            cache: "no-store",
            signal,
          },
        );
        const body = (await res
          .json()
          .catch(() => ({}))) as AgentVersionsResponse;
        if (!res.ok) {
          throw new Error(body.error ?? `versions fetch failed ${res.status}`);
        }
        const nextVersions = body.versions ?? [];
        setVersions(nextVersions);
        setVersionAgent(body.agent ?? null);
        setVersionsRuntimeOutdated(Boolean(body.runtimeOutdated));
        setSelectedVersionId((current) => {
          if (current && nextVersions.some((version) => version.id === current))
            return current;
          return (
            nextVersions.find((version) => version.isActive)?.id ??
            nextVersions.find((version) => version.isPublished)?.id ??
            nextVersions[0]?.id ??
            null
          );
        });
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
        setVersionsRuntimeOutdated(false);
      } finally {
        // Skip for an aborted request: cleanup (StrictMode remount, agent
        // switch) aborts the old call AFTER the replacement already set
        // loading=true — clearing here would show the empty state while the
        // live fetch is still in flight.
        if (!signal?.aborted) setLoadingVersions(false);
      }
    },
    [agent.id, apiFetch],
  );

  React.useEffect(() => {
    const controller = new AbortController();
    void loadVersions(controller.signal);
    return () => controller.abort();
  }, [loadVersions]);

  const restoreVersion = React.useCallback(
    async (version: RuntimeAgentVersion) => {
      setRestoringVersion(true);
      setError(null);
      try {
        const res = await apiFetch(
          `/api/agents/${encodeURIComponent(agent.id)}/versions/${encodeURIComponent(version.id)}/restore`,
          { method: "POST" },
        );
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok)
          throw new Error(body.error ?? `restore failed ${res.status}`);
        await loadVersions();
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("agent-os:agent-saved"));
        }
        toast.success(t("Restored v{n}", { n: String(version.versionNumber) }));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setRestoringVersion(false);
      }
    },
    [agent.id, apiFetch, loadVersions, t],
  );

  // Silence the pill in the "all good" state (published + in sync).
  // Only render when something is worth surfacing.
  const statePill = reviewNeeded ? (
    <Badge
      variant="outline"
      className="h-6 gap-1.5 border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300"
    >
      <ShieldAlert className="size-3" />
      {t("Needs review")}
    </Badge>
  ) : null;

  return (
    <div className="space-y-4">
      {error ? (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      <SectionCard
        title={t("Version history")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {statePill}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
              onClick={() => loadVersions()}
              disabled={loadingVersions}
              aria-label={t("Refresh version history")}
              title={t("Refresh")}
            >
              <RefreshCw
                className={cn("size-3.5", loadingVersions && "animate-spin")}
              />
            </Button>
          </div>
        }
      >
        {versionsRuntimeOutdated ? (
          <div className="rounded-lg border border-dashed bg-muted/10 p-4">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                <VersionsIcon className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium">
                  {t("Version history needs an agent computer update")}
                </div>
                <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                  {t(
                    "This tenant agent computer has not picked up the new version history endpoints yet. Status changes still work through the compatibility path; publish the latest agent computer artifact to enable preview and restore points here.",
                  )}
                </p>
              </div>
            </div>
          </div>
        ) : loadingVersions ? (
          <AgentVersionsSkeleton />
        ) : versions.length === 0 ? (
          <div className="rounded-lg border border-dashed bg-muted/10 p-4">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                <VersionsIcon className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium">
                  {t("No restore points yet")}
                </div>
                <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                  {t(
                    "Save an edit to create a new live version. Conversations use the latest saved version immediately.",
                  )}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 @2xl:grid-cols-[minmax(11rem,0.34fr)_minmax(0,1.66fr)]">
            <AgentVersionTimeline
              versions={versions}
              selectedId={selectedVersion?.id}
              publishedVersionId={publishedVersionId}
              activeVersionId={activeVersionId}
              onSelect={setSelectedVersionId}
            />

            {selectedVersion ? (
              <AgentVersionDetail
                key={selectedVersion.id}
                version={selectedVersion}
                previous={previousAgentVersion(versions, selectedVersion)}
                publishedVersionId={publishedVersionId}
                activeVersionId={activeVersionId}
                onRestore={() => restoreVersion(selectedVersion)}
                restoring={restoringVersion}
                restoreDisabled={
                  restoringVersion || selectedVersion.id === activeVersionId
                }
              />
            ) : null}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

export function AgentVersionsSkeleton() {
  return (
    <div className="grid gap-4 @2xl:grid-cols-[minmax(11rem,0.34fr)_minmax(0,1.66fr)]">
      <div className="space-y-2">
        <Skeleton className="h-12 rounded-lg" />
        <Skeleton className="h-12 rounded-lg" />
        <Skeleton className="h-12 rounded-lg" />
        <Skeleton className="h-12 rounded-lg" />
      </div>
      <div className="overflow-hidden rounded-lg border bg-background">
        <div className="flex items-start justify-between gap-3 border-b bg-muted/20 px-4 py-3">
          <div className="space-y-2">
            <Skeleton className="h-6 w-48 rounded-md" />
            <Skeleton className="h-4 w-28" />
          </div>
          <Skeleton className="h-8 w-36 rounded-md" />
        </div>
        <div className="space-y-4 p-4">
          <div className="flex gap-2">
            <Skeleton className="h-8 w-40 rounded-md" />
            <Skeleton className="h-8 w-20 rounded-md" />
          </div>
          <Skeleton className="h-28 rounded-lg" />
          <Skeleton className="h-40 rounded-lg" />
        </div>
      </div>
    </div>
  );
}

type AgentVersionTimelineProps = {
  versions: RuntimeAgentVersion[];
  selectedId: string | undefined;
  publishedVersionId: string | null;
  activeVersionId: string | null;
  onSelect: (id: string) => void;
};

export function AgentVersionTimeline({
  versions,
  selectedId,
  publishedVersionId,
  activeVersionId,
  onSelect,
}: AgentVersionTimelineProps) {
  const t = useT();
  return (
    <div className="max-h-64 overflow-y-auto px-2 @2xl:max-h-[65vh]">
      <ol className="relative space-y-0.5 before:absolute before:bottom-3 before:left-[19px] before:top-6 before:w-px before:bg-border">
        {versions.map((version) => {
          const isSelected = selectedId === version.id;
          const isPublished =
            version.id === publishedVersionId || version.isPublished;
          const isActive = version.id === activeVersionId || version.isActive;
          const stateTone = isPublished
            ? "bg-emerald-500 ring-emerald-500/20 text-emerald-50"
            : "bg-muted-foreground/40 ring-muted/40 text-background";
          // Tooltip on the dot conveys live/active state without extra ink.
          const dotTitle = isPublished
            ? isActive
              ? t("This agent currently uses this version.")
              : t("Published")
            : t("Historical version");

          return (
            <li key={version.id} className="relative">
              <button
                type="button"
                onClick={() => onSelect(version.id)}
                className={cn(
                  "group relative flex w-full items-start gap-2.5 rounded-md p-3 text-left transition-colors",
                  isSelected ? "bg-muted/60" : "hover:bg-muted/30",
                )}
                title={version.createdAt ?? undefined}
                aria-current={isSelected ? "true" : undefined}
              >
                <span
                  className={cn(
                    "relative z-[1] mt-1 flex size-[14px] shrink-0 items-center justify-center rounded-full ring-4",
                    stateTone,
                  )}
                  title={dotTitle}
                >
                  <span className="size-1.5 rounded-full bg-current opacity-90" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        "shrink-0 text-sm font-semibold tabular-nums",
                        isSelected ? "text-foreground" : "text-foreground/90",
                      )}
                    >
                      v{version.versionNumber}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    <VersionTime value={version.createdAt} />
                  </div>
                  <div
                    className="mt-1 truncate text-[11px] text-muted-foreground"
                    title={versionEditorName(version, t)}
                  >
                    {versionEditorName(version, t)}
                  </div>
                  <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-foreground/70">
                    {(() => {
                      const previous = previousAgentVersion(versions, version);
                      return previous
                        ? agentVersionChanges(version, previous)
                            .map((change) => t(change.label))
                            .join(" · ") || t("No configuration changes")
                        : t(
                            version.versionNumber === 1
                              ? "Initial version"
                              : "Previous version unavailable",
                          );
                    })()}
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

type AgentVersionDetailProps = {
  version: RuntimeAgentVersion;
  previous: RuntimeAgentVersion | null;
  publishedVersionId: string | null;
  activeVersionId: string | null;
  onRestore: () => void;
  restoring: boolean;
  restoreDisabled: boolean;
};

export function AgentVersionDetail({
  version,
  previous,
  publishedVersionId,
  activeVersionId,
  onRestore,
  restoring,
  restoreDisabled,
}: AgentVersionDetailProps) {
  const t = useT();
  const isPublished = version.id === publishedVersionId || version.isPublished;
  const isActive = version.id === activeVersionId || version.isActive;

  const [view, setView] = React.useState<"changes" | "snapshot">("changes");
  const statusTooltipId = React.useId();
  const instructionsChars = (version.instructions ?? "").length;

  const hasTools = version.tool_names.length > 0;
  const hasSkills = version.skill_names.length > 0;
  const hasMcp = version.mcp_client_ids.length > 0;
  const hasSubagents = (version.subagent_slugs ?? []).length > 0;
  const hasAnyResources = hasTools || hasSkills || hasMcp || hasSubagents;

  return (
    <div className="overflow-hidden rounded-lg border bg-background">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b bg-muted/20 px-4 py-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-6 items-center rounded-md border bg-background px-2 text-sm font-semibold tabular-nums">
              v{version.versionNumber}
            </span>
            {isPublished ? (
              <Tooltip>
                <TooltipTrigger
                  tabIndex={0}
                  aria-describedby={statusTooltipId}
                  render={
                    <Badge
                      variant="outline"
                      className="h-6 gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300"
                    />
                  }
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-emerald-500"
                  />
                  {isActive ? t("Current version") : t("Published")}
                </TooltipTrigger>
                <TooltipContent id={statusTooltipId} role="tooltip">
                  {isActive
                    ? t("This agent currently uses this version.")
                    : t("Published")}
                </TooltipContent>
              </Tooltip>
            ) : null}
          </div>
          <div className="truncate text-sm font-semibold">{version.name}</div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs text-muted-foreground">
            <span
              className="inline-flex items-center gap-1.5"
              title={version.editor?.id}
            >
              {version.editor?.kind === "agent" ||
              version.editor?.kind === "system" ? (
                <Bot className="size-3.5" />
              ) : (
                <UserRound className="size-3.5" />
              )}
              <span className="font-medium text-foreground/80">
                {versionEditorName(version, t)}
              </span>
            </span>
            <span aria-hidden>·</span>
            <VersionTime value={version.createdAt} />
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          onClick={onRestore}
          disabled={restoreDisabled}
          title={t("Restore this version as the live agent configuration.")}
        >
          <Upload className="size-3.5" />
          {restoring ? t("Restoring...") : t("Restore this version")}
        </Button>
      </div>

      <div
        className="flex gap-1 border-b px-4 pt-2"
        role="group"
        aria-label={t("Version view")}
      >
        {(["changes", "snapshot"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={view === value}
            onClick={() => setView(value)}
            className={cn(
              "border-b-2 px-3 py-2 text-xs font-medium transition-colors",
              view === value
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(value === "changes" ? "Changes" : "Full configuration")}
          </button>
        ))}
      </div>
      {view === "changes" ? (
        <div className="space-y-4 p-4">
          {version.changeMessage &&
            version.changeMessage !== "funfo runtime editor save" && (
              <p className="text-sm leading-6 text-muted-foreground">
                {/^restored from v\d+$/.test(version.changeMessage)
                  ? t("Restored from v{n}", {
                      n: version.changeMessage.replace("restored from v", ""),
                    })
                  : version.changeMessage}
              </p>
            )}
          <AgentVersionChanges version={version} previous={previous} />
        </div>
      ) : (
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-[11px] font-mono"
              title={t("Model: {model}", { model: version.model })}
            >
              <ModelIcon className="size-3 text-muted-foreground" />
              <ModelLabel
                model={version.model}
                className="max-w-[24ch]"
                fallback={t("model unset")}
              />
            </span>
            <span
              className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-[11px]"
              title={t("Skills format")}
            >
              <FileCode2 className="size-3 text-muted-foreground" />
              <span className="uppercase tracking-wide">
                {version.skillsFormat ?? "xml"}
              </span>
            </span>
          </div>

          {version.description ? (
            <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
              {version.description}
            </p>
          ) : null}

          {hasAnyResources ? (
            <div
              className={cn(
                "grid gap-3",
                [hasTools, hasSkills, hasMcp, hasSubagents].filter(Boolean)
                  .length === 1
                  ? ""
                  : "@lg:grid-cols-2 @xl:grid-cols-3",
              )}
            >
              {hasTools ? (
                <AgentVersionChipList
                  label={t("Tools")}
                  icon={ToolsIcon}
                  items={version.tool_names}
                />
              ) : null}
              {hasSkills ? (
                <AgentVersionChipList
                  label={t("Skills")}
                  icon={SkillsIcon}
                  items={version.skill_names}
                />
              ) : null}
              {hasMcp ? (
                <AgentVersionChipList
                  label={t("MCP clients")}
                  icon={McpIcon}
                  items={version.mcp_client_ids}
                />
              ) : null}
              {hasSubagents ? (
                <AgentVersionChipList
                  label={t("Subagents")}
                  icon={SubagentsIcon}
                  items={version.subagent_slugs ?? []}
                />
              ) : null}
            </div>
          ) : null}

          <div className="overflow-hidden rounded-lg border bg-card/40">
            <div className="flex items-center justify-between border-b bg-muted/20 px-3 py-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <ScrollText className="size-3.5 text-muted-foreground" />
                {t("Instructions")}
              </div>
              <div className="font-mono text-[10px] tabular-nums text-muted-foreground">
                {t("{count} chars", {
                  count: instructionsChars.toLocaleString(),
                })}
              </div>
            </div>
            <div className="relative">
              <ScrollArea className="h-[22rem]">
                <pre className="whitespace-pre-wrap px-3 py-3 pb-6 text-xs leading-5 text-foreground/85">
                  {version.instructions ||
                    t("No instructions saved in this version.")}
                </pre>
              </ScrollArea>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-card/80 to-transparent"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const subscribeToTime = () => () => {};

function VersionTime({ value }: { value?: string | null }) {
  const t = useT();
  // Relative times and browser-local dates cannot be reproduced by the server.
  // Keep the initial render deterministic, then show the local time on hydration.
  const hydrated = React.useSyncExternalStore(
    subscribeToTime,
    () => true,
    () => false,
  );
  return (
    <time
      dateTime={value ?? undefined}
      title={hydrated ? formatAgentVersionTime(value) : (value ?? undefined)}
    >
      {hydrated
        ? formatAgentVersionRelative(value, t)
        : value?.slice(0, 10) || t("recently")}
    </time>
  );
}

function AgentVersionChipList({
  label,
  icon: Icon,
  items,
}: {
  label: string;
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  items: string[];
}) {
  const t = useT();
  return (
    <div className="rounded-md border bg-muted/10 p-3">
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3" />
        {label}
        <span className="ml-auto rounded-sm bg-muted px-1 font-mono text-[10px] tabular-nums tracking-normal">
          {items.length}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {items.length === 0 ? (
          <span className="text-[11px] text-muted-foreground">{t("None")}</span>
        ) : (
          items.map((item) => (
            <span
              key={item}
              className="inline-flex items-center rounded-sm border bg-background px-1.5 py-0.5 font-mono text-[11px]"
              title={item}
            >
              <span className="truncate max-w-[18ch]">{item}</span>
            </span>
          ))
        )}
      </div>
    </div>
  );
}
