"use client";

import { Check, CircleDashed, Folder, MessageSquareText, ScrollText } from "lucide-react";
import { SkillsIcon } from "@/components/icons/emblems";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent } from "@/components/shell/types";
import type { NavItem } from "@/components/shell/navigation";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type MemoryFeature = {
  id: "message-history" | "working";
  title: string;
  status: "on" | "off";
  badge: string;
  detail: string;
  meta?: { label: string; value: string }[];
  icon: NavItem["icon"];
};

export function AgentMemory({ agent }: { agent: Agent }) {
  const t = useT();
  const features: MemoryFeature[] = [
    {
      id: "message-history",
      title: "Message history",
      status: "on",
      badge: "Always on",
      detail:
        "Stores every user message, agent reply, and tool call in each conversation. The most recent messages are loaded into context on each turn.",
      meta: [
        { label: "Scope", value: "conversation + user" },
        { label: "Context", value: "last 30 messages" },
      ],
      icon: MessageSquareText,
    },
    {
      id: "working",
      title: "Profile memory",
      status: "on",
      badge: "Always on",
      detail:
        "The agent keeps a durable profile of the user — names, preferences, goals — updating it itself. Powered by the agent's own model, so it needs no extra API key and works on a ChatGPT subscription.",
      meta: [{ label: "Scope", value: "per user (all conversations)" }],
      icon: ScrollText,
    },
  ];
  const enabledCount = features.filter((f) => f.status === "on").length;

  const workspaceEntries: { icon: NavItem["icon"]; path: string; description: string }[] = [
    {
      icon: Folder,
      path: `agents/${agent.id}/users/<userId>/workspace/`,
      description: t("Per-user files, isolated by user ID."),
    },
    {
      icon: SkillsIcon,
      path: `agents/${agent.id}/skills/`,
      description: t("Folder-based SKILL.md packages available to the agent."),
    },
  ];

  return (
    <div className="space-y-4">
      <SectionCard
        title={t("Memory capabilities")}
        action={
          <Badge
            variant="outline"
            className={cn(
              "h-6 gap-1.5 text-[11px]",
              enabledCount > 0 &&
                "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            )}
          >
            <Check className="size-3" />
            {t("{enabled} of {total} enabled", {
              enabled: enabledCount,
              total: features.length,
            })}
          </Badge>
        }
      >
        <p className="mb-4 max-w-3xl text-xs leading-5 text-muted-foreground">
          {t(
            "Memory persists across conversations and users. This page shows what is active for {name}.",
            { name: agent.id },
          )}
        </p>

        <div className="grid gap-2.5 @xl:grid-cols-2">
          {features.map((feature) => {
            const Icon = feature.icon;
            const isOn = feature.status === "on";
            return (
              <div
                key={feature.id}
                className={cn(
                  "relative overflow-hidden rounded-lg border p-3 transition-colors",
                  isOn ? "bg-background" : "bg-muted/20",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-y-2 left-0 w-1 rounded-r",
                    isOn ? "bg-emerald-500/70 dark:bg-emerald-400/70" : "bg-border",
                  )}
                />
                <div className="ml-1 flex items-start gap-3">
                  <div
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-md",
                      isOn
                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{t(feature.title)}</span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "h-5 gap-1 px-1.5 text-[10px]",
                          isOn
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "text-muted-foreground",
                        )}
                      >
                        {isOn ? (
                          <Check className="size-3" />
                        ) : (
                          <CircleDashed className="size-3" />
                        )}
                        {t(feature.badge)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {t(feature.detail)}
                    </p>
                    {feature.meta?.length ? (
                      <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
                        {feature.meta.map((item) => (
                          <div
                            key={item.label}
                            className="flex items-center gap-1.5"
                          >
                            <dt className="text-muted-foreground">
                              {t(item.label)}:
                            </dt>
                            <dd className="truncate font-mono text-foreground">
                              {t(item.value)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard
        title={t("Agent computer")}
        action={
          <Badge variant="outline" className="font-mono text-[10px]">
            agents/{agent.id}/
          </Badge>
        }
      >
        <p className="mb-3 text-xs leading-5 text-muted-foreground">
          {t(
            "Memory is conversation state. The agent computer is file state — each agent gets a sandboxed filesystem under its agent root.",
          )}
        </p>
        <ul className="space-y-1.5">
          {workspaceEntries.map((entry) => {
            const Icon = entry.icon;
            return (
              <li
                key={entry.path}
                className="flex items-start gap-2 rounded-md border bg-muted/10 px-2.5 py-2 text-xs leading-5"
              >
                <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-foreground" title={entry.path}>
                    {entry.path}
                  </div>
                  <div className="text-muted-foreground">{entry.description}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </SectionCard>
    </div>
  );
}

