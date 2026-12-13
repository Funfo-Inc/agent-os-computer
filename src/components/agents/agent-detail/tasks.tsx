"use client";

import { MessageSquare } from "lucide-react";

import { ChatSchedulesPanel } from "@/components/chat/chat-schedules-panel";
import type { Agent } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

export function AgentTasks({ agent, onChat }: { agent: Agent; onChat: () => void }) {
  const t = useT();
  return (
    <div className="w-full min-w-0 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t("Tasks")}</h2>
        <Button variant="outline" size="sm" onClick={onChat}>
          <MessageSquare className="size-4" aria-hidden />
          {t("Open chat")}
        </Button>
      </header>
      <ChatSchedulesPanel
        agentSlug={agent.id}
        canRunAgent={agent.canRun !== false}
        layout="page"
      />
    </div>
  );
}
