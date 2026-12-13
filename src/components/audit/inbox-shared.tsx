"use client";

import {
  Copy,
  FolderOpen,
  GitBranch,
  Loader2,
  Users,
} from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { useChatConversations } from "@/components/chat/context";
import { AgentIcon, ThreadIcon } from "@/components/icons/emblems";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { formatChatRelative, useRuntimeAgents } from "@/components/chat/hooks";
import { isSharedWithMeConversation } from "@/components/audit/audit-formatters";
import { splitSharedAgents } from "@/components/audit/shared-agents";
import { useDriveListing } from "@/components/drive/use-drive";
import { buildAgentDetailUrl, updateShellUrl } from "@/components/shell/navigation";
import { WorkspacePage } from "@/components/shell/page-layout";
import type { Agent, ChatConversation } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug, workspacePath } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

/**
 * Inbox → "Shared with you": the one surface that gathers everything a
 * teammate has handed to the caller — shared chat threads, agents published
 * to the workspace (with clone lineage + a one-click clone), and shared
 * Drive folders. Each lane also exists elsewhere (chat sidebar, agent
 * fleet, Drive), so every row links out to its home surface; this page is
 * the inbox-side aggregation, not a replacement.
 */

type MemberDirectoryEntry = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
};

/**
 * Workspace member roster + the caller's own user id, used to resolve
 * `ownerUserId` / `owner_user_id` fields to display names. Same endpoint the
 * agent fleet uses; non-fatal when it fails (labels fall back to short ids).
 */
export function useMemberDirectory(): {
  members: Map<string, MemberDirectoryEntry>;
  callerUserId: string | null;
} {
  const apiFetch = useWorkspaceApi();
  const [members, setMembers] = React.useState<Map<string, MemberDirectoryEntry>>(
    new Map(),
  );
  const [callerUserId, setCallerUserId] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/agents/access/members");
        if (!res.ok) return;
        const body = (await res.json()) as {
          members?: MemberDirectoryEntry[];
          callerUserId?: string;
        };
        if (cancelled) return;
        setMembers(new Map((body.members ?? []).map((m) => [m.userId, m])));
        setCallerUserId(body.callerUserId ?? null);
      } catch {
        /* leave labels as ids — non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch]);
  return { members, callerUserId };
}

export function memberLabel(
  members: Map<string, MemberDirectoryEntry>,
  userId: string | null | undefined,
): string | null {
  if (!userId) return null;
  const member = members.get(userId);
  return member?.name?.trim() || member?.email?.trim() || userId.slice(0, 8);
}

/**
 * Teammate agents handed to the caller, in two lanes:
 *
 *  - `agents` — published to the workspace AND runnable by this caller:
 *    chat-able teammates, clone optional.
 *  - `introduced` — still PRIVATE but flagged `cloneable` (blueprint
 *    sharing): the owner is introducing the agent for the caller to clone
 *    into their own team. Not chat-able; the clone is the whole point.
 *
 * The lane rules (and why the first is gated on run access rather than on the
 * visibility label) live in `splitSharedAgents`, kept pure so they can be
 * unit-tested without React.
 */
export function useSharedAgents(): {
  agents: Agent[];
  introduced: Agent[];
  allAgents: Agent[];
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const { fleetAgents, loading, refreshAgents } = useRuntimeAgents();
  const { shared, introduced } = React.useMemo(
    () => splitSharedAgents(fleetAgents),
    [fleetAgents],
  );
  return {
    agents: shared,
    introduced,
    allAgents: fleetAgents,
    loading,
    refresh: refreshAgents,
  };
}

/** Drive folders another member shared with the caller. */
export function useSharedFolders(): {
  folders: DriveObjectRow[];
  loading: boolean;
  error: string | null;
} {
  const { data, loading, error } = useDriveListing({ kind: "shared" });
  const folders = React.useMemo(
    () => (data?.rows ?? []).filter((row) => row.kind === "folder"),
    [data?.rows],
  );
  return { folders, loading, error };
}

export function InboxSharedPage({
  onOpenConversation,
}: {
  onOpenConversation: (conversationId: string) => void;
}) {
  const t = useT();
  const { conversations } = useChatConversations();
  const sharedThreads = React.useMemo(
    () => conversations.filter(isSharedWithMeConversation),
    [conversations],
  );
  const {
    agents: sharedAgents,
    introduced,
    allAgents,
    loading: agentsLoading,
    refresh,
  } = useSharedAgents();
  const { folders: sharedFolders, loading: foldersLoading } = useSharedFolders();
  const { members } = useMemberDirectory();

  return (
    <WorkspacePage
      title="Shared with you"
      subtitle="Conversations, agents, and Drive folders teammates have shared with you"
    >
      <SharedSection
        icon={GitBranch}
        title={t("Agent introductions")}
        count={introduced.length}
        loading={agentsLoading && introduced.length === 0}
        emptyTitle={t("No introductions yet")}
        emptyCopy={t(
          "When a teammate lets members clone one of their agents, the invitation shows up here — the copy joins your team and you connect your own accounts.",
        )}
      >
        <ul className="divide-y">
          {introduced.map((agent) => (
            <SharedAgentRow
              key={agent.id}
              agent={agent}
              allAgents={allAgents}
              members={members}
              onCloned={refresh}
            />
          ))}
        </ul>
      </SharedSection>

      <SharedSection
        icon={ThreadIcon}
        title={t("Conversations")}
        count={sharedThreads.length}
        emptyTitle={t("No shared threads yet")}
        emptyCopy={t("Threads shared by teammates will appear here.")}
      >
        <ul className="divide-y">
          {sharedThreads.map((conversation) => (
            <SharedThreadRow
              key={conversation.id}
              conversation={conversation}
              onOpen={() => onOpenConversation(conversation.id)}
            />
          ))}
        </ul>
      </SharedSection>

      <SharedSection
        icon={AgentIcon}
        title={t("Agents shared with you")}
        count={sharedAgents.length}
        loading={agentsLoading && sharedAgents.length === 0}
        emptyTitle={t("No shared agents yet")}
        emptyCopy={t(
          "When a teammate shares an agent with the agent computer, it shows up here — open it to chat, or clone it to make it your own.",
        )}
      >
        <ul className="divide-y">
          {sharedAgents.map((agent) => (
            <SharedAgentRow
              key={agent.id}
              agent={agent}
              allAgents={allAgents}
              members={members}
              onCloned={refresh}
            />
          ))}
        </ul>
      </SharedSection>

      <SharedSection
        icon={FolderOpen}
        title={t("Drive folders shared with you")}
        count={sharedFolders.length}
        loading={foldersLoading && sharedFolders.length === 0}
        emptyTitle={t("No shared folders yet")}
        emptyCopy={t("Drive folders teammates share with you will appear here.")}
      >
        <ul className="divide-y">
          {sharedFolders.map((folder) => (
            <SharedFolderRow key={folder.id} folder={folder} members={members} />
          ))}
        </ul>
      </SharedSection>
    </WorkspacePage>
  );
}

function SharedSection({
  icon: Icon,
  title,
  count,
  loading,
  emptyTitle,
  emptyCopy,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  count: number;
  loading?: boolean;
  emptyTitle: string;
  emptyCopy: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" />
          <h2 className="text-sm font-medium">{title}</h2>
        </div>
        <span className="text-xs text-muted-foreground">{count}</span>
      </header>
      {loading ? (
        <div className="divide-y">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-start gap-3 px-4 py-3">
              <Skeleton className="size-9 shrink-0 rounded-md" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-full max-w-sm" />
              </div>
            </div>
          ))}
        </div>
      ) : count === 0 ? (
        <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
          <Icon className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">{emptyTitle}</p>
          <p className="max-w-sm text-xs text-muted-foreground">{emptyCopy}</p>
        </div>
      ) : (
        children
      )}
    </section>
  );
}

export function SharedThreadRow({
  conversation,
  onOpen,
}: {
  conversation: ChatConversation;
  onOpen: () => void;
}) {
  const t = useT();
  const primaryAgent = conversation.agents[0];
  const sharedByLabel =
    conversation.sharedByName?.trim() || conversation.sharedByEmail?.trim() || null;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full items-start gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/60"
      >
        <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-700 dark:text-violet-300">
          <ThreadIcon className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-medium">
              {conversation.title}
            </p>
            <Badge variant="secondary" className="text-[10px]">
              {t("Shared")}
            </Badge>
          </div>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {primaryAgent ? t("Agent: {agent}", { agent: primaryAgent }) : t("Shared thread")}
            {sharedByLabel
              ? ` · ${t("Shared by {name}", { name: sharedByLabel })}`
              : ""}
          </p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">
          {conversation.updatedAt}
        </span>
      </button>
    </li>
  );
}

export function SharedAgentRow({
  agent,
  allAgents,
  members,
  compact,
  onCloned,
}: {
  agent: Agent;
  allAgents: Agent[];
  members: Map<string, MemberDirectoryEntry>;
  /** Overview preview: hides the description line and the clone action. */
  compact?: boolean;
  onCloned?: () => Promise<void> | void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const [cloning, setCloning] = React.useState(false);
  const ownerLabel = memberLabel(members, agent.ownerUserId);
  // An INTRODUCTION: the agent is still private, but its owner allows cloning
  // — the row reads as an invitation ("clone it to your team") and the clone
  // button is the primary action, shown even in the compact overview preview.
  const isIntroduction = agent.runVisibility === "private" && agent.cloneable === true;
  // Clone lineage: resolve the source agent's name (the fleet payload keys
  // lineage by the Supabase row id, `dbId`).
  const forkedFrom = React.useMemo(() => {
    if (!agent.clonedFromAgentId) return null;
    return allAgents.find((a) => a.dbId === agent.clonedFromAgentId) ?? null;
  }, [agent.clonedFromAgentId, allAgents]);
  const forkCount = React.useMemo(() => {
    if (!agent.dbId) return 0;
    return allAgents.filter((a) => a.clonedFromAgentId === agent.dbId).length;
  }, [agent.dbId, allAgents]);
  // The caller already took a copy — swap the CTA for a quiet "cloned" state
  // so the invitation doesn't nag forever.
  const alreadyCloned = React.useMemo(
    () =>
      Boolean(agent.dbId) &&
      allAgents.some((a) => a.isOwner && a.clonedFromAgentId === agent.dbId),
    [agent.dbId, allAgents],
  );

  const openDetail = React.useCallback(() => {
    updateShellUrl(buildAgentDetailUrl(workspaceSlug, agent.id));
  }, [agent.id, workspaceSlug]);

  const clone = React.useCallback(async () => {
    setCloning(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/clone`, {
        method: "POST",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      await onCloned?.();
      toast.success(t("Cloned into your agents"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCloning(false);
    }
  }, [agent.id, apiFetch, onCloned, t]);

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={openDetail}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDetail();
          }
        }}
        className="group flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/60"
      >
        <div className="mt-0.5 size-9 shrink-0 overflow-hidden rounded-md border bg-muted">
          <AgentAvatar slug={agent.handle} name={agent.name} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-medium">{agent.name}</p>
            {isIntroduction ? (
              <Badge className="gap-1 border-transparent bg-amber-500/15 text-[10px] text-amber-700 dark:text-amber-300">
                <GitBranch className="size-2.5" />
                {t("Invitation to clone")}
              </Badge>
            ) : (
              <Badge variant="secondary" className="gap-1 text-[10px]">
                <Users className="size-2.5" />
                {t("Shared with everyone in the agent computer")}
              </Badge>
            )}
            {forkCount > 0 ? (
              <Badge variant="outline" className="gap-1 text-[10px] font-normal">
                <GitBranch className="size-2.5" />
                {t("Forked {count} times", { count: forkCount })}
              </Badge>
            ) : null}
          </div>
          {!compact && agent.description ? (
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
              {agent.description}
            </p>
          ) : null}
          <p className="mt-1 truncate text-[11px] text-muted-foreground">
            {isIntroduction
              ? ownerLabel
                ? t("{name} introduced this agent — clone it to add it to your team", {
                    name: ownerLabel,
                  })
                : t("Introduced for cloning — the copy joins your team")
              : ownerLabel
                ? t("Shared by {name}", { name: ownerLabel })
                : t("Shared agent")}
            {forkedFrom ? ` · ${t("Forked from {name}", { name: forkedFrom.name })}` : ""}
          </p>
        </div>
        {/* Introductions keep their CTA even in the compact overview preview —
            the clone IS the perceivable event; a compact row without it would
            be a notification with no action. */}
        {!compact || isIntroduction ? (
          <div
            className="flex shrink-0 items-center gap-1.5"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {alreadyCloned ? (
              <Badge variant="outline" className="gap-1 text-[10px] font-normal text-muted-foreground">
                <Copy className="size-2.5" />
                {t("Cloned")}
              </Badge>
            ) : (
              <Button
                size="sm"
                variant={isIntroduction ? "default" : "outline"}
                className="h-8 gap-1.5"
                disabled={cloning}
                onClick={() => void clone()}
              >
                {cloning ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                {t("Clone")}
              </Button>
            )}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function SharedFolderRow({
  folder,
  members,
}: {
  folder: DriveObjectRow;
  members: Map<string, MemberDirectoryEntry>;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const ownerLabel = memberLabel(members, folder.owner_user_id);
  const open = React.useCallback(() => {
    const params = new URLSearchParams();
    params.set("folder", folder.id);
    updateShellUrl(workspacePath(workspaceSlug, `/drive/shared-with-me?${params.toString()}`));
  }, [folder.id, workspaceSlug]);
  return (
    <li>
      <button
        type="button"
        onClick={open}
        className="group flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/60"
      >
        <div className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-md",
          "bg-sky-500/10 text-sky-700 dark:text-sky-300",
        )}>
          <FolderOpen className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{folder.filename}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {ownerLabel
              ? t("Shared by {name}", { name: ownerLabel })
              : t("Shared folder")}
          </p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatChatRelative(folder.updated_at)}
        </span>
      </button>
    </li>
  );
}
