"use client";

import dynamic from "next/dynamic";
import * as React from "react";

import { useT } from "@/lib/i18n";

import type { TerminalWords } from "./terminal-view";

/** The terminal's drawing code is large and only a local edition ever opens one. */
const TerminalView = dynamic(() => import("./terminal-view"), { ssr: false });

/**
 * The Terminal tab of a chat's Files card, in a local edition: a shell in
 * that agent's own part of the agent computer, in the folder the agent works
 * in for this person. It sees what the agent's commands see and nothing more,
 * with the agent's tools signed in as they are for the agent.
 *
 * Leaving the tab does not end the shell: coming back shows what it printed
 * meanwhile. `restart` counts up when the person asks for a new one.
 */
export function ChatTerminalTab({
  agentSlug,
  threadId,
  restart,
}: {
  agentSlug: string;
  threadId: string | null;
  restart: number;
}) {
  const t = useT();
  const words = React.useMemo<TerminalWords>(
    () => ({
      ended: t("The shell ended. Press any key to start a new one."),
      lost: t("The terminal is not connected. Press any key to try again."),
    }),
    [t],
  );
  return (
    <div className="min-h-0 flex-1 py-2 ps-3 pe-1">
      <TerminalView agentSlug={agentSlug} threadId={threadId} restart={restart} words={words} />
    </div>
  );
}
