"use client";

import * as React from "react";

import { ChatConversationRow } from "@/components/chat/chat-left-panel";
import { ChatConversationsContext, useChatStreamRegistry } from "@/components/chat/context";
import { mergeRuntimeConversations } from "@/components/chat/runtime-conversations";
import { navModules } from "@/components/shell/navigation";
import { ModulePanel } from "@/components/shell/shell-sidebar";
import type { RuntimeAgentRow } from "@/components/shell/types";
import { SidebarProvider } from "@/components/ui/sidebar";
import { appendCodingRepository } from "@/lib/chat/coding-repository";
import { useT } from "@/lib/i18n";
import type { PreviewProgram } from "@/lib/local/preview-programs";

const agents: RuntimeAgentRow[] = [
  { id: "cody", slug: "claude-code", name: "Claude Code Cody", status: "active", tool_names: ["claude_code_pull_token"] },
];
const [cody] = mergeRuntimeConversations([], agents);
/**
 * A folder on the person's Mac, as the message box's picker sends it. The
 * chat's row shows its name in the same card as the title; the bubble does not.
 */
export const PREVIEW_MAC_FOLDER = "/Users/sample/Projects/storefront";
export const withPreviewFolder = (message: string) => appendCodingRepository(message, PREVIEW_MAC_FOLDER, false);
const hq = navModules.find((module) => module.id === "chat")!;
/** A dev server the chat's run left going on the Mac, two hours ago: its row marks it. */
const previewServer: PreviewProgram = {
  port: 3001, macPort: 3001, name: "node", command: "node node_modules/.bin/next dev -p 3001",
  cwd: PREVIEW_MAC_FOLDER, agentSlug: "claude-code", agentName: "Claude Code Cody", onMac: true,
  startedAt: Date.now() - 127 * 60_000, threadId: "research",
};
/** What the agent computer and GitHub say of the chat's pull requests (preview.tsx answers with it). */
export const PREVIEW_CODING_INFO = {
  folders: [PREVIEW_MAC_FOLDER],
  repositories: ["sample/storefront"],
  pullRequests: [
    { repository: "sample/storefront", number: 42, state: "open" },
    { repository: "sample/storefront", number: 41, state: "merged" },
    { repository: "sample/storefront", number: 40, state: "closed" },
    { repository: "sample/storefront", number: 39, state: null },
  ],
  worktrees: [],
};

export function WaitingSidebarsPreview({ waiting, title }: { waiting: boolean; title: string }) {
  const t = useT();
  const stream = useChatStreamRegistry();
  const [active, setActive] = React.useState("research");
  const threads = [
    {
      ...cody!, id: "research", title, persisted: true,
      messages: [{ id: "research-ask", role: "human" as const, author: "", body: withPreviewFolder(title), time: "10:57" }],
    },
    { ...cody!, id: "other", title: t("New chat"), persisted: true },
  ];
  const conversations = [cody!, ...threads];
  return (
    <ChatConversationsContext.Provider value={{
      ...stream, conversations, setConversations: () => {}, runtimeAgents: agents,
      runtimeReadySlugs: ["claude-code"], runtimeAgentsLoading: false, sessionsInitialLoading: false,
      sessionsOlderCursor: null, waitingSessions: waiting ? { research: "claude-code" } : {},
    }}>
      <SidebarProvider className="mb-4 grid min-h-0! grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="min-w-0 rounded-lg border bg-sidebar">
          <ModulePanel module={hq} activeItemKey="chat:start-chat" onSelectItem={() => {}} conversations={conversations} selectedAgentSlug="claude-code" />
        </div>
        <div className="min-w-0 rounded-lg border p-2">
          <h2 className="mb-2 px-2 text-xs text-muted-foreground">{t("Conversations")}</h2>
          {threads.map((thread) => (
            <ChatConversationRow key={thread.id} conversation={thread} active={active === thread.id} onSelect={() => setActive(thread.id)} codingAgent
              servers={thread.id === "research" ? [previewServer] : undefined}
              date={{ label: "10:57", fullLabel: "10:57", section: "", iso: "2026-12-01T01:57:00Z" }} />
          ))}
        </div>
      </SidebarProvider>
    </ChatConversationsContext.Provider>
  );
}
