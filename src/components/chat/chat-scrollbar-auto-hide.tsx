"use client";

import * as React from "react";

import { installChatScrollbarAutoHide } from "@/components/chat/chat-scrollbar";

/** Mounted once in the root layout: every chat scroller's bar hides while it
 * isn't in use (see `installChatScrollbarAutoHide`). */
export function ChatScrollbarAutoHide() {
  React.useEffect(() => installChatScrollbarAutoHide(document), []);
  return null;
}
