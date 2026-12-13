import { Eye, Users, Workflow, type LucideIcon } from "lucide-react";

import type { ChatConversation, ChatOrigin } from "@/components/shell/types";

/**
 * Mint the canonical client-minted UUIDv4 that doubles as:
 *   - the React row's `id` on `ChatConversation`
 *   - the `?thread=` URL param
 *   - the Supabase `chat_sessions.id` PK once the user sends the first
 *     message (server probes by this id and treats missing rows as a
 *     first send, existing-but-owned rows as a follow-up, and
 *     existing-but-foreign rows as 403).
 *
 * Centralising this here keeps every entry point on the same single id:
 * dropping the legacy `cv_thread_<slug>_<uuid>` prefix means we no
 * longer need `getLocalThreadAgentSlug`, the `runtimeSessionId` field,
 * or the post-stream URL handoff. We deliberately throw when
 * `crypto.randomUUID` is missing — the old `Date.now()` fallback could
 * collide on rapid clicks and would break the chat_sessions PK.
 */
export function newThreadId(): string {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("crypto.randomUUID is required to mint a thread id");
  }
  return globalThis.crypto.randomUUID();
}

export const WORKER_STARTER_PROMPTS = [
  "Summarize what this agent is responsible for.",
  "Create a short plan for today's first task.",
  "Write a note in your agent computer explaining what you remember.",
];

export type LeaderCapability = {
  icon: LucideIcon;
  title: string;
  description: string;
};

export const LEADER_CAPABILITIES: LeaderCapability[] = [
  {
    icon: Users,
    title: "Manage your agent team",
    description:
      "Update instructions, model, tools, and skills for any agent.",
  },
  {
    icon: Eye,
    title: "Inspect agent work",
    description:
      "Read past threads to learn a process or audit results.",
  },
  {
    icon: Workflow,
    title: "Design workflows",
    description:
      "Draft a workflow for a process, then hand it off to the right agent.",
  },
];

const LEADER_ADMIN_TOOL_SENTINELS = [
  "agent_list",
  "agent_get",
  "agent_update",
] as const;

export function isLeaderConversation(
  conversation: ChatConversation | null,
): boolean {
  if (!conversation) return false;
  const tools = conversation.runtimeAgentToolNames ?? [];
  if (tools.length === 0) {
    return conversation.runtimeAgentSlug?.toLowerCase() === "leader";
  }
  return LEADER_ADMIN_TOOL_SENTINELS.every((tool) => tools.includes(tool));
}

export function chatOriginTone(origin: ChatOrigin) {
  if (origin === "Slack")
    return "bg-violet-500/15 text-violet-700 dark:text-violet-300";
  if (origin === "Email")
    return "bg-blue-500/15 text-blue-700 dark:text-blue-300";
  if (origin === "Teams")
    return "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300";
  return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
}

export function formatCapabilityName(id: string): string {
  return id
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => (part.length <= 3 ? part.toUpperCase() : `${part[0]?.toUpperCase()}${part.slice(1)}`))
    .join(" ");
}
