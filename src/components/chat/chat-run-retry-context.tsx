"use client";

import * as React from "react";

import type { RunRetryPlan } from "@/components/chat/message-transforms";

/**
 * Lets the error card of a failed run offer a retry button. Like
 * ChatSendErrorContext, it crosses the CopilotKit view, which renders
 * assistant messages far below the conversation that can send. The plan for a
 * card comes from `runRetryPlan`; null hides the button (a run is going, the
 * thread can't be sent to, or the error isn't one a retry can fix).
 */
export type ChatRunRetryContextValue = {
  planFor: (messageId: string) => RunRetryPlan | null;
  retry: (messageId: string) => void;
};

export const ChatRunRetryContext = React.createContext<ChatRunRetryContextValue | null>(null);

export function useChatRunRetryContext(): ChatRunRetryContextValue | null {
  return React.useContext(ChatRunRetryContext);
}
