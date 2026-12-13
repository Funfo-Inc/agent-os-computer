"use client";

import { McpLogo } from "@/components/icons/mcp-logo";
import { ChannelPlatformLogo } from "@/components/chat/channel-platform-icon";
import type { AgentLinks, AgentLinkState } from "@/lib/agents/agent-links";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { connectionLaneById } from "@/lib/connections/lanes";
import type { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type T = ReturnType<typeof useT>;

/** MCP servers we ship a brand mark for, by catalog id; the rest get the MCP mark. */
const MCP_LOGOS: Record<string, string> = {
  freee: "/logo/freee.png",
  moneyforward: "/logo/moneyforward.png",
  zapier: "/logo/zapier.svg",
  sentry: "/logo/sentry.svg",
};

type Mark = {
  key: string;
  label: string;
  state: AgentLinkState;
  /** A brand image, or null for the MCP mark / the brand's first letter. */
  src: string | null;
  kind: "channel" | "lane" | "mcp";
  platform?: string;
};

function channelMarks(links: AgentLinks): Mark[] {
  return links.channels.map((channel) => ({
    key: `c:${channel.platform}`,
    label: channelPlatformLabel(channel.platform),
    state: channel.state,
    src: null,
    kind: "channel",
    platform: channel.platform,
  }));
}

/**
 * One mark per logo: Google Workspace and Google Business Profile are both the
 * Google "G", and freee can be both a sign-in and an MCP server. Two identical
 * logos side by side read as a glitch, so they share one mark whose label
 * names both, failing if either is.
 */
function connectionMarks(links: AgentLinks, t: T): Mark[] {
  const marks: Mark[] = [];
  for (const connection of links.connections) {
    const lane = connection.kind === "lane" ? connectionLaneById(connection.id) : null;
    if (connection.kind === "lane" && !lane) continue;
    const label = lane ? t(lane.brand) : connection.kind === "mcp" ? connection.name : connection.id;
    const src = lane ? lane.logo ?? null : MCP_LOGOS[connection.id] ?? null;
    const same = src ? marks.find((mark) => mark.src === src) : undefined;
    if (same) {
      if (!same.label.split(", ").includes(label)) same.label = `${same.label}, ${label}`;
      if (connection.state === "attention") same.state = "attention";
      continue;
    }
    marks.push({
      key: `${connection.kind}:${connection.id}`,
      label,
      state: connection.state,
      src,
      kind: connection.kind,
    });
  }
  return marks;
}

function markText(mark: Mark, t: T): string {
  return mark.state === "attention" ? t("{name} (needs attention)", { name: mark.label }) : mark.label;
}

/**
 * The card's hover text for its links: which channels people reach it on and
 * what it is signed in to. The card body is one button, so this joins its title
 * rather than putting a tooltip on each 14 px mark.
 */
export function agentLinksDescription(links: AgentLinks | undefined, t: T): string | null {
  if (!links) return null;
  const lines: string[] = [];
  const channels = channelMarks(links);
  const connections = connectionMarks(links, t);
  if (channels.length > 0) {
    lines.push(`${t("Channels")}: ${channels.map((mark) => markText(mark, t)).join(", ")}`);
  }
  if (connections.length > 0) {
    lines.push(`${t("Connections")}: ${connections.map((mark) => markText(mark, t)).join(", ")}`);
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/** The two corners keep their meaning even when only one group is present. */
export function AgentLinkMarks({ links, t, maxMarks }: {
  links: AgentLinks | undefined;
  t: T;
  maxMarks: number;
}) {
  if (!links) return null;
  const channels = channelMarks(links);
  const connections = connectionMarks(links, t);
  if (!channels.length && !connections.length) return null;
  // Leave at least one spot for each group that has links.
  const channelCount = Math.min(channels.length, connections.length ? maxMarks - 1 : maxMarks);
  return (
    <div className="absolute inset-x-1.5 bottom-1 flex items-end gap-1">
      <LinkGroup marks={channels} limit={channelCount} label={t("Channels")} t={t} />
      <LinkGroup marks={connections} limit={maxMarks - channelCount} label={t("Connections")} t={t} className="ml-auto" />
    </div>
  );
}

function LinkGroup({ marks, limit, label, t, className }: {
  marks: Mark[];
  limit: number;
  label: string;
  t: T;
  className?: string;
}) {
  if (!marks.length) return null;
  const shown = marks.slice(0, limit);
  const hidden = marks.length - shown.length;
  return (
    <span
      role="img"
      aria-label={`${label}: ${marks.map((mark) => markText(mark, t)).join(", ")}`}
      className={cn("flex items-center gap-1 rounded-full bg-muted px-1 py-px text-muted-foreground", className)}
    >
      {shown.map((mark) => (
        <span key={mark.key} className="relative flex size-3.5 shrink-0 items-center justify-center">
          <MarkImage mark={mark} />
          {mark.state === "attention" && (
            <span aria-hidden className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-amber-500 ring-1 ring-muted" />
          )}
        </span>
      ))}
      {hidden > 0 && (
        <span className="pr-0.5 text-[10px] font-medium leading-none tabular-nums">+{hidden}</span>
      )}
    </span>
  );
}

function MarkImage({ mark }: { mark: Mark }) {
  if (mark.kind === "channel") {
    return <ChannelPlatformLogo platform={mark.platform!} className="size-3.5" />;
  }
  if (mark.src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={mark.src}
        alt=""
        aria-hidden
        // White in dark too, so a dark brand mark (GitHub, X) stays visible.
        className="size-3.5 rounded-[3px] object-contain dark:bg-white"
      />
    );
  }
  if (mark.kind === "mcp") return <McpLogo className="size-3.5 text-muted-foreground" />;
  return (
    <span aria-hidden className="flex size-3.5 items-center justify-center rounded-[3px] bg-muted text-[8px] font-semibold">
      {mark.label.charAt(0)}
    </span>
  );
}
