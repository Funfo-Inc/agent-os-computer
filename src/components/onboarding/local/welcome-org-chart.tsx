"use client";

import { Loader2, UserRound } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { HAND_FONT, hashSeed, roughRectPath } from "@/components/agents/canvas/sketch";
import { useViewerProfile } from "@/components/chat/use-viewer-profile";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { useT } from "@/lib/i18n";

import { layoutWelcomeChart, type Box } from "./welcome-chart-layout";

export type WelcomeChartAgent = {
  slug: string;
  name: string;
  description?: string | null;
  templateId?: string | null;
  adding?: boolean;
};

function position(box: Box): React.CSSProperties {
  return { left: box.x, top: box.y, width: box.w, height: box.h };
}

/**
 * The person and their agents, in the HQ chart's hand-drawn look but its own
 * compact layout (`welcome-chart-layout.ts`): short enough to leave the list
 * of agents to add in view, and with no line that can cross a card.
 */
export function WelcomeOrgChart({ agents, addingNote }: { agents: WelcomeChartAgent[]; addingNote: string }) {
  const t = useT();
  const viewer = useViewerProfile();
  const name = viewer?.name || t("You");
  const initials = viewer?.name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const frame = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = frame.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Before the width is known, the height of one row: the page does not jump when it is.
  const layout = layoutWelcomeChart(agents.length, width || 720);
  const readyCount = agents.filter((agent) => !agent.adding).length;

  return (
    <div
      ref={frame}
      className="relative overflow-hidden rounded-2xl border bg-background"
      style={{
        height: layout.height,
        backgroundImage: "radial-gradient(color-mix(in oklab, var(--foreground) 9%, transparent) 1px, transparent 1px)",
        backgroundSize: "22px 22px",
      }}
    >
      {width > 0 && (
        <>
          <svg
            width={layout.width}
            height={layout.height}
            className="pointer-events-none absolute inset-0 text-muted-foreground"
            aria-hidden
          >
            {layout.lines.map((line, index) => (
              <line key={index} {...line} stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" opacity={0.55} />
            ))}
          </svg>
          <div
            className="absolute flex items-center gap-3 rounded-xl border bg-card px-3.5 shadow-sm"
            style={position(layout.person)}
          >
            <Avatar size="lg">
              {viewer?.avatarUrl && <AvatarImage src={viewer.avatarUrl} alt="" />}
              <AvatarFallback>{initials || <UserRound className="size-4" />}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold leading-tight" style={HAND_FONT} title={name}>
                {name}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">{t("{count} agents", { count: readyCount })}</div>
            </div>
          </div>
          <ul aria-label={t("Agents")}>
            {agents.map((agent, index) => {
              const box = layout.tiles[index]!;
              return (
                <li key={agent.slug} className="absolute" style={position(box)}>
                  <ChartAgentCard agent={agent} box={box} addingNote={addingNote} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function ChartAgentCard({ agent, box, addingNote }: { agent: WelcomeChartAgent; box: Box; addingNote: string }) {
  const t = useT();
  const { slug } = agent;
  return (
    <Dialog>
      <DialogTrigger
        render={<button type="button" />}
        aria-label={agent.name}
        className="group relative flex size-full flex-col items-center justify-center gap-1.5 bg-card px-2 text-center hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      >
        <svg aria-hidden width={box.w} height={box.h} className="pointer-events-none absolute inset-0 overflow-visible">
          <path d={roughRectPath(box.w, box.h, hashSeed(`rect:${slug}`))} fill="none" stroke="currentColor" strokeWidth={1.4} className="opacity-75 group-hover:opacity-100" />
        </svg>
        <span className="size-9 shrink-0" aria-hidden>
          <AgentAvatar slug={slug} name={agent.name} templateId={agent.templateId} px={36} idPrefix="welcome-chart" />
        </span>
        <span className="min-w-0 max-w-full">
          <span className="line-clamp-2 text-[13px] font-semibold leading-tight [overflow-wrap:anywhere]" style={HAND_FONT}>{agent.name}</span>
          {agent.adding ? (
            <span role="status" className="mt-0.5 flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />{t("Adding…")}
            </span>
          ) : (
            <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">{displayAgentHandle(`@${slug}`)}</span>
          )}
        </span>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader className="gap-3 p-5 pr-12">
          <span className="size-10" aria-hidden><AgentAvatar slug={slug} name={agent.name} templateId={agent.templateId} px={40} /></span>
          <DialogTitle>{agent.name}</DialogTitle>
          <DialogDescription className="text-sm leading-6">{agent.description || t("No description yet.")}</DialogDescription>
          {agent.adding && <p role="status" className="text-xs text-muted-foreground">{addingNote}</p>}
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
