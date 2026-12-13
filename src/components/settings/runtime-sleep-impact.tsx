"use client";

import * as React from "react";
import { ChevronDown, LockKeyhole, Radio, WifiOff } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { ChannelPlatformLogo } from "@/components/chat/channel-platform-icon";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { affectedAgentCount, type AlwaysOnPlatform, type SleepChannelImpact } from "@/lib/runtime/always-on-channels";
import { cn } from "@/lib/utils";

const PLATFORM_LABELS: Record<AlwaysOnPlatform, string> = {
  lark: "Lark", discord: "Discord", wechat: "WeChat", voice: "Phone calls",
};

export function RuntimeSleepImpact({ impact, mode }: {
  impact: SleepChannelImpact;
  mode: "always" | "idle" | "schedule";
}) {
  const t = useT();
  const listId = React.useId();
  const [expanded, setExpanded] = React.useState(false);
  const count = affectedAgentCount(impact);
  if (!count) return null;
  const allowsSleep = mode !== "always";
  const Icon = allowsSleep ? WifiOff : Radio;
  const visibleAgents = expanded ? impact.agents : impact.agents.slice(0, 4);

  return <section aria-label={t("Channel availability")} className={cn(
    "overflow-hidden rounded-xl border",
    allowsSleep ? "border-amber-300/70 dark:border-amber-800" : "border-border",
  )}>
    <div className={cn("flex gap-3 p-4", allowsSleep ? "bg-amber-50/80 dark:bg-amber-950/25" : "bg-muted/30")}>
      <div className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background",
        allowsSleep ? "border-amber-200 text-amber-700 dark:border-amber-800 dark:text-amber-400" : "text-muted-foreground")}>
        <Icon className="size-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 space-y-1.5" aria-live="polite">
        <p className="text-sm font-medium leading-5">{t(allowsSleep ? "These channels go offline during sleep" : "These channels need Always on")}</p>
        <p className="text-xs leading-5 text-muted-foreground">{t(
          mode === "schedule"
            ? "Outside working hours, these agents cannot receive messages or answer calls on these channels once the agent computer sleeps."
            : mode === "idle"
              ? "When the agent computer sleeps after inactivity, these agents cannot receive messages or answer calls on these channels."
              : "Keep Always on so these agents can receive messages and answer calls on these channels around the clock.",
        )}</p>
      </div>
    </div>
    <div className="border-t bg-background/60">
      <p className="px-4 pt-3 pb-1 text-[11px] font-medium text-muted-foreground">
        {t(count === 1 ? "1 agent needs Always on" : "{count} agents need Always on", { count })}
      </p>
      <ul id={listId} className={cn("divide-y px-4", expanded && "max-h-64 overflow-y-auto")}>
        {visibleAgents.map((agent) => <li key={agent.slug} className="flex min-w-0 items-center gap-2.5 py-3">
          <AgentAvatar slug={agent.slug} name={agent.name} className="size-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="break-words text-xs font-medium leading-5" translate="no">{agent.name}</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {agent.channels.map((channel) => <span key={channel.platform} className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-card px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground">
                <ChannelPlatformLogo platform={channel.platform} className="size-3.5 shrink-0" />
                {t(PLATFORM_LABELS[channel.platform])}
                {channel.status !== "active" && <span>· {t(channel.status === "pending" ? "Connecting…" : "Needs attention")}</span>}
              </span>)}
            </div>
          </div>
        </li>)}
        {impact.privateAgentCount > 0 && <li className="flex items-start gap-2.5 py-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted"><LockKeyhole className="size-3.5 text-muted-foreground" aria-hidden="true" /></div>
          <div className="min-w-0">
            <p className="text-xs font-medium leading-5">{t(impact.privateAgentCount === 1 ? "1 other private agent" : "{count} other private agents", { count: impact.privateAgentCount })}</p>
            <p className="text-[11px] leading-5 text-muted-foreground">{t("Also affected. Channel details are visible only to their owners and editors.")}</p>
          </div>
        </li>}
      </ul>
      {impact.agents.length > 4 && <Button type="button" variant="ghost" size="xs" className="mx-4 mb-3" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
        {t(expanded ? "Show fewer agents" : "Show all {count} agents", { count: impact.agents.length })}
        <ChevronDown className={cn("size-3", expanded && "rotate-180")} />
      </Button>}
    </div>
    {allowsSleep && <div className="space-y-1 border-t bg-amber-50/50 px-4 py-3 dark:bg-amber-950/15">
      <p className="text-xs font-medium leading-5">{t("Messages and calls on these channels cannot wake the agent computer.")}</p>
      <p className="text-xs leading-5 text-muted-foreground">{t("Messages may be missed, and calls can go unanswered. Waking later does not guarantee missed messages will be delivered.")}</p>
    </div>}
  </section>;
}
