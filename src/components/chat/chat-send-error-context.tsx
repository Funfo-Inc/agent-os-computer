"use client";

import * as React from "react";

/**
 * Cross-cuts the CopilotChatView so the assistant-message renderer can call
 * back into the conversation's `onSend` closure when the user clicks "Retry"
 * on a failed-send error card. We need a context here because CopilotKit
 * instantiates `assistantMessage` deep inside its view tree, well below the
 * `ChatConversationDetail` component that holds the retry state.
 */
export type ChatSendErrorContextValue = {
  /** Returns true if there's still retry state captured for this message id. */
  canRetry: (messageId: string) => boolean;
  /** Replays the send that produced this error message, then removes the error bubble. */
  retry: (messageId: string) => void;
};

export const ChatSendErrorContext =
  React.createContext<ChatSendErrorContextValue | null>(null);

export function useChatSendErrorContext(): ChatSendErrorContextValue | null {
  return React.useContext(ChatSendErrorContext);
}
