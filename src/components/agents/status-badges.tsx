"use client";

import { CircleCheck, Clock, Pause } from "lucide-react";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { AgentIcon } from "@/components/icons/emblems";
import type { Agent, AgentPublishStatus, AgentStatus } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { useAgentDetail } from "@/components/agents/use-agent-detail";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@/components/ui/preview-card";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ModelLabel } from "./agent-model-picker";
import { formatAgentVersionRelative } from "./utils";

export function AgentStatusDot({
  status,
  className,
  title,
}: {
  status: AgentStatus;
  className?: string;
  title?: string;
}) {
  const color =
    status === "running"
      ? "bg-emerald-500"
      : status === "starting"
        ? "bg-amber-500 animate-pulse"
        : "bg-muted-foreground/60";
  return (
    <span
      className={cn("inline-flex size-2 shrink-0 rounded-full", color, className)}
      aria-label={status}
      title={title}
    />
  );
}

export function AgentStatusLabel({ status }: { status: AgentStatus }) {
  const t = useT();
  const label =
    status === "running"
      ? "Running"
      : status === "starting"
        ? "Onboarding"
        : "Suspended";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <AgentStatusDot status={status} />
      {t(label)}
    </span>
  );
}

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const t = useT();
  const label =
    status === "running" ? "Running" : status === "starting" ? "Onboarding" : "Suspended";
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 text-[11px]",
        status === "running" &&
          "h-8 rounded-md border-border bg-background px-2.5 text-foreground shadow-sm",
        status === "starting" &&
          "h-6 border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        status === "suspended" && "h-6 border-muted bg-muted text-muted-foreground",
      )}
    >
      <AgentStatusDot status={status} className="size-1.5" />
      {t(label)}
    </Badge>
  );
}

export function agentNeedsReview(agent: Agent): boolean {
  return (
    agent.publishStatus === "archived" ||
    !agent.runtimeLive ||
    agent.status === "suspended"
  );
}

/**
 * Label + icon + tone for a publication status, shared by every surface that
 * renders one (the header badge, the header's status menu, the fleet's version
 * cell) so the three can't drift apart.
 */
function agentPublishStatusMeta(status?: AgentPublishStatus) {
  const safeStatus = status ?? "published";
  return {
    status: safeStatus,
    label: safeStatus === "archived" ? "Archived" : "Published",
    Icon: safeStatus === "archived" ? Pause : CircleCheck,
    toneClasses: agentStatusToneClasses(safeStatus),
  } as const;
}

export function AgentPublishBadge({ status }: { status?: AgentPublishStatus }) {
  const t = useT();
  const { label, Icon, toneClasses } = agentPublishStatusMeta(status);
  return (
    <Badge variant="outline" className={cn("h-6 gap-1.5 text-[11px]", toneClasses)}>
      <Icon className="size-3" />
      {t(label)}
    </Badge>
  );
}

function agentStatusToneClasses(status: AgentPublishStatus): string {
  if (status === "archived") {
    return "border-muted bg-muted text-muted-foreground";
  }
  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
}

export function AgentVersionCell({ agent }: { agent: Agent }) {
  const t = useT();
  const { status, label: statusLabel, Icon, toneClasses } = agentPublishStatusMeta(
    agent.publishStatus,
  );
  const versionNumber = agent.activeVersionNumber ?? null;
  const showStatusLabel = status !== "published" || versionNumber === null;

  return (
    <PreviewCard>
      <PreviewCardTrigger
        delay={120}
        closeDelay={120}
        render={
          <span
            className={cn(
              "inline-flex h-6 cursor-default items-center gap-1.5 rounded-full border px-2 text-[11px] no-underline",
              toneClasses,
            )}
            aria-label={
              versionNumber !== null
                ? `v${versionNumber} · ${t(statusLabel)}`
                : t(statusLabel)
            }
          >
            <Icon className="size-3" />
            {versionNumber !== null ? (
              <span className="font-mono">v{versionNumber}</span>
            ) : null}
            {showStatusLabel ? (
              <>
                {versionNumber !== null ? (
                  <span aria-hidden className="opacity-60">
                    ·
                  </span>
                ) : null}
                <span>{t(statusLabel)}</span>
              </>
            ) : null}
          </span>
        }
      />
      <PreviewCardContent side="left" align="start" sideOffset={8}>
        <AgentVersionPreview
          agent={agent}
          statusLabel={statusLabel}
          versionNumber={versionNumber}
          toneClasses={toneClasses}
        />
      </PreviewCardContent>
    </PreviewCard>
  );
}

function AgentVersionPreview({
  agent,
  statusLabel,
  versionNumber,
  toneClasses,
}: {
  agent: Agent;
  statusLabel: string;
  versionNumber: number | null;
  toneClasses: string;
}) {
  const t = useT();
  const status = agent.publishStatus ?? "published";
  const showStatusLabel = status !== "published" || versionNumber === null;
  const tools = agent.toolNames ?? [];
  const mcpClients = agent.mcpClientIds ?? [];
  const skills = agent.skillNames ?? [];
  const optionalToolSources = [
    ...mcpClients.map((id) => `mcp:${id}`),
    ...tools,
  ];
  // Fleet rows are slim (no prompt text); this card mounts only while open,
  // so reading the one agent's full row here costs one request per hover.
  const { agent: detail } = useAgentDetail(agent.id);
  const instructions = (detail?.instructions ?? agent.instructions ?? "").trim();
  const isInstructionsTruncated = instructions.length > 280;
  const instructionsPreview = isInstructionsTruncated
    ? `${instructions.slice(0, 280).trimEnd()}…`
    : instructions;
  const description = (agent.description ?? "").trim();
  const createdAt = agent.activeVersionCreatedAt ?? null;

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-md bg-muted">
          <AgentIcon className="size-4 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{agent.name}</span>
            <Badge
              variant="outline"
              className={cn("h-5 gap-1 px-1.5 text-[10px]", toneClasses)}
              aria-label={
                versionNumber !== null
                  ? `v${versionNumber} · ${t(statusLabel)}`
                  : t(statusLabel)
              }
            >
              {versionNumber !== null ? (
                <span className="font-mono">v{versionNumber}</span>
              ) : null}
              {showStatusLabel ? (
                <>
                  {versionNumber !== null ? (
                    <span aria-hidden className="opacity-60">
                      ·
                    </span>
                  ) : null}
                  <span>{t(statusLabel)}</span>
                </>
              ) : null}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
            <span className="truncate">{displayAgentHandle(agent.handle)}</span>
            {createdAt ? (
              <>
                <span aria-hidden>·</span>
                <span
                  className="inline-flex items-center gap-1"
                  title={new Date(createdAt).toLocaleString()}
                >
                  <Clock className="size-3" />
                  {t("Released {when}", {
                    when: formatAgentVersionRelative(createdAt, t),
                  })}
                </span>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[11px]">
        <dt className="text-muted-foreground">{t("Model")}</dt>
        <dd className="truncate font-mono text-foreground" title={agent.llmProvider}>
          <ModelLabel model={agent.llmProvider} fallback="—" />
        </dd>
        {description ? (
          <>
            <dt className="text-muted-foreground">{t("Description")}</dt>
            <dd className="line-clamp-2 text-foreground">{description}</dd>
          </>
        ) : null}
      </dl>

      {optionalToolSources.length > 0 ? (
        <div className="space-y-1">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {t("Tools")} ({optionalToolSources.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {optionalToolSources.slice(0, 8).map((id) => (
              <span
                key={id}
                className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
              >
                {id}
              </span>
            ))}
            {optionalToolSources.length > 8 ? (
              <span className="rounded border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                +{optionalToolSources.length - 8}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {skills.length > 0 ? (
        <div className="space-y-1">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {t("Skills")} ({skills.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {skills.slice(0, 8).map((id) => (
              <span
                key={id}
                className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
              >
                {id}
              </span>
            ))}
            {skills.length > 8 ? (
              <span className="rounded border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                +{skills.length - 8}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {instructionsPreview ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            <span>{t("Instructions")}</span>
            {isInstructionsTruncated ? (
              <span className="normal-case tracking-normal text-[10px] text-muted-foreground/80">
                {t("preview")}
              </span>
            ) : null}
          </div>
          <p
            className={cn(
              "text-[11px] leading-5 text-muted-foreground",
              "line-clamp-5 [overflow-wrap:anywhere]",
            )}
          >
            {instructionsPreview}
          </p>
        </div>
      ) : null}
    </div>
  );
}

