"use client";

import * as React from "react";

import { findOwnAgentManager } from "@/components/agents/agent-manager";
import { runtimeAgentToFleetAgent, useRuntimeAgents, useRuntimeAgentsFetch } from "@/components/chat/hooks";
import { useStartAgentChat } from "@/components/chat/use-start-agent-chat";
import { useLocale } from "@/lib/i18n";
import { personalSetupKickoff } from "@/lib/onboarding/personal-setup";

/**
 * Start a personal setup chat with the caller's own Agent Manager: a new
 * thread, the kickoff sent, the thread opened. Used when the owner finishes
 * the setup wizard, and when the Mac app's welcome ends with a model
 * connected. Throws when the Agent Manager can't be found or the chat can't
 * start.
 */
export function useStartPersonalSetup() {
  const { locale, t } = useLocale();
  const { fleetAgents } = useRuntimeAgents();
  const fetchAgents = useRuntimeAgentsFetch();
  const { startChat, starting } = useStartAgentChat();

  const start = React.useCallback(async () => {
    let manager = findOwnAgentManager(fleetAgents);
    if (!manager) {
      // Right after creation the cached list may predate the seeded roster.
      const fresh = await fetchAgents();
      const live = new Set(fresh.runtime.slugs ?? []);
      manager = findOwnAgentManager(fresh.agents.map((row) => runtimeAgentToFleetAgent(row, live)));
    }
    if (!manager) {
      throw new Error(t("Your Agent Manager isn't ready yet. Try again in a moment."));
    }
    await startChat(manager.id, personalSetupKickoff(locale), {
      title: t("Personal setup"),
    });
  }, [fetchAgents, fleetAgents, locale, startChat, t]);

  return { start, starting };
}
