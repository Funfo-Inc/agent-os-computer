"use client";

import * as React from "react";
import { Activity, ChevronRight, Hash } from "lucide-react";
import { McpIcon, ModelIcon, VersionsIcon } from "@/components/icons/emblems";
import { AgentProfileFrame } from "@/components/agents/agent-profile-frame";
import { AgentProfileSkills } from "@/components/chat/agent-profile-skills";
import { AgentProfileTools } from "@/components/chat/agent-profile-tools";
import { formatCapabilityName } from "@/components/chat/chat-start-helpers";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { isRetiredToolId } from "@/lib/tools/retired-tools";
import { ModelLabel } from "@/components/agents/agent-model-picker";
import { cn } from "@/lib/utils";
import { AgentStatusLabel } from "../status-badges";

export function AgentOverview({
  agent,
  onSelectTab,
}: {
  agent: Agent;
  // Narrower than the page's full tab union — the overview only ever jumps to
  // the tabs it links; index.tsx's setTab accepts these and more.
  onSelectTab: (tab: "llm" | "channels" | "tools" | "versions") => void;
}) {
  const t = useT();
  // Admin-agent-generated HTML presentation, shown above the overview cards
  // when present (no view toggle — one page, profile first, facts underneath).
  const profileHtml = (agent.profileHtml ?? "").trim() || null;
  const description = (agent.description ?? "").trim();
  const instructionsRaw = (agent.instructions ?? "").trim();
  const instructions = instructionsRaw ? t(instructionsRaw) : "";

  // The same three lists the header counts, by name. Retired tool ids are
  // dropped here as they are there, so the card and the chip agree on a number.
  const toolItems = React.useMemo(
    () =>
      (agent.toolNames ?? [])
        .filter((id) => !isRetiredToolId(id))
        .map((id) => ({ id, name: formatCapabilityName(id) })),
    [agent.toolNames],
  );
  const skillItems = React.useMemo(
    () => (agent.skillNames ?? []).map((id) => ({ id, name: formatCapabilityName(id) })),
    [agent.skillNames],
  );
  const mcpItems = React.useMemo(
    () => (agent.mcpClientIds ?? []).map((id) => ({ id, name: formatCapabilityName(id) })),
    [agent.mcpClientIds],
  );
  const hasCapabilities = toolItems.length + skillItems.length + mcpItems.length > 0;
  const versionNumber = agent.activeVersionNumber ?? null;

  return (
    // One grid from the top: the profile, the prompt and the capabilities read
    // down the main column, and the facts stay beside them. With the profile
    // above the grid it spanned the full page, stretching a card drawn for a
    // chat-width column, and pushed the facts below the fold.
    <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-4">
        {profileHtml ? (
          // No padding of its own: a profile paints its own background and
          // brings its own inset, so a padded card around it showed as a
          // second frame. A see-through profile still sits on the card colour.
          <div className="overflow-hidden rounded-lg border bg-card">
            <AgentProfileFrame
              html={profileHtml}
              title={t("{name} profile", { name: agent.name })}
              slug={agent.id}
              name={agent.name}
              templateId={agent.templateId}
              fit="natural"
              // A profile's setup step can point at the tab that completes it
              // (the LINE specialist sends you to Channels to paste the channel
              // credentials). Only destinations named here are honored — an
              // unknown one is ignored rather than guessed at.
              onNavigate={(target) => {
                if (target === "channels") onSelectTab("channels");
              }}
            />
          </div>
        ) : null}

        <SectionCard title={t("Instructions")}>
          {description ? (
            <p className="mb-3 text-sm leading-6 text-muted-foreground">{t(description)}</p>
          ) : null}
          {agent.instructions === undefined ? (
            // The prompt arrives with the agent's own read (the list row is
            // slim) — until then this is "not loaded", not "empty".
            <div className="space-y-2" aria-busy>
              <div className="h-4 w-11/12 animate-pulse rounded bg-muted" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
            </div>
          ) : instructions ? (
            <InstructionsPreview key={agent.id} text={instructions} />
          ) : (
            <p className="rounded-md border border-dashed bg-muted/20 p-3 text-sm text-muted-foreground">
              {t(
                "No system prompt yet. Open the Character tab to define this agent's role, tone, and boundaries.",
              )}
            </p>
          )}
        </SectionCard>

        <SectionCard title={t("Capabilities")}>
          {hasCapabilities ? (
            // What this agent was given, by name, the way its chat page lists
            // them. This card used to print raw ids (`tool:show_qr`) next to two
            // tiles that were the same on every agent: a folder path, and a
            // "sensitive commands require approval" line for a gate the agent
            // computer no longer has.
            <div className="space-y-5">
              <AgentProfileTools items={toolItems} />
              <AgentProfileSkills items={skillItems} canReadDetails />
              {mcpItems.length > 0 ? (
                <section aria-label={t("MCP clients")} className="space-y-3">
                  <h2 className="text-xs font-medium text-muted-foreground">
                    {t("MCP clients")}
                    <span className="ml-2 tabular-nums">{mcpItems.length}</span>
                  </h2>
                  <ul className="flex flex-wrap gap-2">
                    {mcpItems.map((item) => (
                      <li key={item.id} className="min-w-0 max-w-full">
                        {/* MCP clients are attached on the Tools tab. */}
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => onSelectTab("tools")}
                          className="h-auto max-w-full rounded-full py-1.5 text-left text-xs font-normal text-muted-foreground hover:text-foreground"
                        >
                          <McpIcon className="size-3.5 shrink-0" />
                          <span className="break-words whitespace-normal">{item.name}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          ) : (
            <p className="rounded-md border border-dashed bg-muted/20 p-3 text-sm text-muted-foreground">
              {t("No tools or skills yet. Add them on the Tools and Skills tabs.")}
            </p>
          )}
        </SectionCard>
      </div>

      <div className="@4xl:sticky @4xl:top-4">
        <SectionCard title={t("Details")}>
          <dl className="-my-2 divide-y text-sm">
            <div className="flex min-h-10 items-center justify-between gap-3">
              <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
                <Activity className="size-3.5" />
                {t("Status")}
              </dt>
              <dd>
                <AgentStatusLabel status={agent.status} />
              </dd>
            </div>
            <div className="flex min-h-10 items-center justify-between gap-3">
              <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
                <ModelIcon className="size-3.5" />
                {t("Model")}
              </dt>
              <dd className="-mr-1.5 min-w-0">
                <DetailLink title={agent.llmProvider} onClick={() => onSelectTab("llm")}>
                  <ModelLabel model={agent.llmProvider} />
                </DetailLink>
              </dd>
            </div>
            {versionNumber !== null ? (
              <div className="flex min-h-10 items-center justify-between gap-3">
                <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
                  <VersionsIcon className="size-3.5" />
                  {t("Version")}
                </dt>
                <dd className="-mr-1.5 min-w-0">
                  <DetailLink onClick={() => onSelectTab("versions")}>
                    <span className="font-mono">v{versionNumber}</span>
                  </DetailLink>
                </dd>
              </div>
            ) : null}
            <div className="flex min-h-10 items-center justify-between gap-3">
              <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
                <Hash className="size-3.5" />
                {t("Slug")}
              </dt>
              <dd className="min-w-0 truncate font-mono text-xs" title={agent.id}>
                {agent.id}
              </dd>
            </div>
          </dl>
        </SectionCard>
      </div>
    </div>
  );
}

/**
 * A value in the Details card that opens the tab where it is changed.
 *
 * The cell around it carries the negative margin that lines the chevron up
 * with the plain values above and below. On the button itself, with
 * `max-w-full`, that margin made the cell narrower than its own content and
 * every value lost its last characters to an ellipsis.
 */
function DetailLink({
  title,
  onClick,
  children,
}: {
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex max-w-full items-center gap-1 rounded-md py-1 pl-2 pr-1 font-medium transition-colors hover:bg-muted"
    >
      <span className="min-w-0 truncate">{children}</span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}

/**
 * The start of the system prompt, laid out as it was written.
 *
 * A prompt is usually a short paragraph and a list of rules, one per line.
 * Rendered as plain inline text its line breaks collapsed, so the list read as
 * one run-on paragraph with stray dashes in it, cut at a fixed character
 * count. Here the line breaks are kept and the cut is a number of lines, with
 * the rest one click away.
 */
function InstructionsPreview({ text }: { text: string }) {
  const t = useT();
  const ref = React.useRef<HTMLQuoteElement | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [clipped, setClipped] = React.useState(false);

  // Whether the clamp is hiding anything depends on the column width, so it is
  // measured, and measured again when the card resizes. Not while expanded:
  // nothing is clipped then, and the button must stay to fold it back.
  React.useEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const observer = new ResizeObserver(() => {
      setClipped(el.scrollHeight > el.clientHeight + 1);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <div className="space-y-2">
      <blockquote
        ref={ref}
        className={cn(
          "whitespace-pre-line break-words border-l-2 border-muted-foreground/30 pl-3 text-sm leading-6 text-foreground",
          !expanded && "line-clamp-8",
        )}
      >
        {text}
      </blockquote>
      {clipped || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="ml-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {expanded ? t("Show less") : t("Show more")}
        </button>
      ) : null}
    </div>
  );
}
