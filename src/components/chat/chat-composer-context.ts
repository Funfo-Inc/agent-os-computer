"use client";

import * as React from "react";

export type ChatCardSendOptions = {
  answeredQuestionId?: string;
  /** This message came from outside the input. Keep the person’s typed draft for their next send. */
  keepDraft?: boolean;
};

/**
 * Provided by `ChatConversationDetail` so cards rendered deep inside
 * CopilotKit can send a NEW USER TURN through the composer's send path (the
 * ask_user card posts the picked option as the user's next message). Sibling
 * of `ApprovalStreamContext`, which instead hands back an agent continuation
 * stream. `null` = no live conversation context (the card still records the
 * answer; the user types to continue).
 *
 * Its own module so a card that only needs the composer does not load the
 * ask_user card, which draws Markdown with the chat's reply renderer.
 */
export const ChatComposerContext = React.createContext<
  | ((text: string, opts?: ChatCardSendOptions) => Promise<void>)
  | null
>(null);
