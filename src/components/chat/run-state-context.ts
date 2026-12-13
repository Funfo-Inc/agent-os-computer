"use client";

import * as React from "react";

import type { ChatToolDispatch } from "@/components/shell/types";

/**
 * Run-level state the conversation shell shares with every tool card rendered
 * inside CopilotKit. Lives in its own module (not tool-cards.tsx) so special
 * cards split into their own files — e.g. the agent-dispatch exchange — can
 * read it without importing the whole renderer registry back.
 */
export const CopilotRunStateContext = React.createContext<{
  sessionId?: string;
  cancelGeneration: number;
  running: boolean;
  /**
   * `toolCallId` of the newest activity in the thread, or null when prose came
   * after the last tool call. Failed cards stay expanded only while they are
   * that newest activity — see `latestActivityToolCallId`.
   */
  latestToolCallId: string | null;
  /**
   * Live `agent_run` dispatches, keyed by the tool call that started them.
   *
   * CopilotKit hands a tool renderer only `{name, args, status, result}` —
   * nothing that updates while a call is in flight. The progress the runtime
   * streams lands on our own message rows, so it reaches the card through
   * here instead of through CopilotKit's props.
   */
  dispatches: ReadonlyMap<string, ChatToolDispatch>;
}>({
  cancelGeneration: 0,
  running: false,
  latestToolCallId: null,
  dispatches: new Map(),
});

/** The live dispatch on this tool call, or null when it has not reported yet. */
export function useToolDispatch(toolCallId: string | undefined): ChatToolDispatch | null {
  const { dispatches } = React.useContext(CopilotRunStateContext);
  if (!toolCallId) return null;
  return dispatches.get(toolCallId) ?? null;
}

/**
 * True when this tool call will never settle because the user stopped the run:
 * CopilotKit leaves an interrupted call at `inProgress`/`executing` forever, so
 * cards key off the shell's cancel generation to render a "stopped" state
 * instead of an eternal spinner.
 */
export function useStoppedToolOverride(status: "inProgress" | "executing" | "complete"): boolean {
  const { cancelGeneration, running } = React.useContext(CopilotRunStateContext);
  const [stoppedGeneration, setStoppedGeneration] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (status === "complete") {
      setStoppedGeneration(null);
      return;
    }
    if (!running && cancelGeneration > 0) {
      setStoppedGeneration(cancelGeneration);
    }
  }, [cancelGeneration, running, status]);

  return status !== "complete" && stoppedGeneration !== null;
}
