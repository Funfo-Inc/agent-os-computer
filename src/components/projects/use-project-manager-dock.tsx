"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import toast from "react-hot-toast";
import { Lock } from "lucide-react";

import { isLocalEdition } from "@/lib/local-edition";
import { AgentAvatarStack } from "@/components/agent-art/agent-avatar-stack-button";
import { mentionableRuntimeAgents } from "@/components/chat/agent-mention";
import { uploadAttachmentDirect } from "@/components/chat/attachment-upload";
import { newThreadId } from "@/components/chat/chat-start-helpers";
import type { ComposerPromptPreview } from "@/components/chat/composer-prompt-preview";
import { useChatConversations } from "@/components/chat/context";
import { useViewerProfile } from "@/components/chat/use-viewer-profile";
import type { DiscussionAgentPickerOptions } from "@/components/discussion/agent-picker";
import { DiscussionComposer } from "@/components/discussion/composer";
import { DockConversation } from "@/components/discussion/dock-conversation";
import { ReplyCardActionsProvider, type ReplyCardActions } from "@/components/discussion/live-reply-card";
import type { MessageAuthor } from "@/components/discussion/message";
import type { MentionDirectory, RuntimeAgentRow } from "@/components/shell/types";
import { agentUnreadQueryKey } from "@/components/shell/use-agent-unread";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import type { ChatSurface } from "@/lib/chat/chat-surface";
import {
  chatRowsToDockMessages,
  dockBodyToChatTurn,
  liveRunToDockMessage,
  workingDockMessage,
  type DockTranscriptMessage,
  type StoredChatRow,
} from "@/lib/chat/dock-transcript";
import { cardLangForLocale } from "@/lib/feed/turns/card-steps";
import { useLocale, useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";

import { AnchorDiscussionHeader } from "./anchor-discussion";
import { DiscussionWindow } from "./discussion-window";
import { useDockLiveRun } from "./use-dock-live-run";
import { ProjectStarters } from "./projects-empty-state";
import { DiscussionPanelButton } from "./discussion-panel-button";

const ACTIVE_POLL_MS = 4_000;

export type ProjectManagerDockOptions = {
  /** Tags this dock's turns so a reload reopens its own thread. */
  surface?: ChatSurface;
  placeholder?: string;
  /** After each reply ends, e.g. to reload what the agent may have changed. */
  onReplyEnded?: () => void;
};

type MessagesResponse = {
  messages?: StoredChatRow[];
  activeRun?: { id: string; userMessageId?: string | null; createdAt?: string } | null;
};

type Session = {
  workspaceSlug: string | null;
  agentId: string;
  threadId: string;
  open: boolean;
  /** Whether a send has created the chat session yet. */
  persisted: boolean;
  /** A starter request pinned above the composer, re-pinned per key. */
  seed: { key: string; preview: ComposerPromptPreview } | null;
};

type Optimistic = {
  sessionId: string;
  message: DockTranscriptMessage;
  /**
   * User rows the thread held at send time. The thread is private and the
   * composer waits out each reply, so the next new user row is this one.
   */
  known: ReadonlySet<string>;
};

/**
 * Projects home has no project yet, so there is no project discussion to
 * open. The Project Manager conversation is a private chat thread instead,
 * drawn as every project discussion is: messages, and each answer as one live
 * card (steps while it works, Stop, then the reply with its steps folded
 * away). Finished answers come from the stored thread
 * (`chatRowsToDockMessages`), the one still being written from its run's
 * stream (`useDockLiveRun`). `@agent` asks the Project Manager to hand work
 * over, as in chat (`dockBodyToChatTurn`).
 *
 * The conversation outlives the page, like a project discussion: opening the
 * dock resumes the last thread sent from it (`/api/chat/sessions/latest`),
 * separate from the person's other chats with the Project Manager.
 */
export function useProjectManagerDock(
  manager: RuntimeAgentRow | null,
  firstProject: boolean,
  { surface = "projects-dock", placeholder, onReplyEnded }: ProjectManagerDockOptions = {},
) {
  const t = useT();
  const onReplyEndedRef = React.useRef(onReplyEnded);
  onReplyEndedRef.current = onReplyEnded;
  const cardLang = cardLangForLocale(useLocale().locale);
  const workspaceSlug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const queryClient = useQueryClient();
  const viewer = useViewerProfile();
  const { runtimeAgents, runtimeReadySlugs } = useChatConversations();
  const [session, setSession] = React.useState<Session | null>(null);
  const [inlineHost, setInlineHost] = React.useState<HTMLDivElement | null>(null);
  const draftSession = React.useMemo(() => ({ workspaceSlug, agentId: manager?.id, threadId: newThreadId() }), [workspaceSlug, manager?.id]);
  const [sending, setSending] = React.useState<string | null>(null);
  const [optimistic, setOptimistic] = React.useState<Optimistic[]>([]);
  const liveRun = useDockLiveRun({ apiFetch, agentName: manager?.name ?? "" });
  const streams = React.useRef(new Set<AbortController>());
  React.useEffect(() => {
    const active = streams.current;
    // Leaving detaches the viewer only; the run keeps going on the computer.
    return () => active.forEach((controller) => controller.abort());
  }, []);

  const resumeKey = chatKeys.latestSession(workspaceSlug ?? "", manager?.slug ?? "", surface);
  const resume = useQuery({
    queryKey: resumeKey,
    queryFn: ({ signal }) => fetchJson<{ sessionId: string | null }>(
      `/api/chat/sessions/latest?agent=${encodeURIComponent(manager?.slug ?? "")}&surface=${surface}`,
      { signal },
    ),
    enabled: Boolean(manager),
  });
  const resumedId = resume.data?.sessionId ?? null;
  // Once the entry is ready, pin its session. A background latest-session
  // refresh must not replace the editor while the person is drafting.
  React.useEffect(() => {
    if (!manager || resume.isLoading) return;
    setSession((value) => value?.workspaceSlug === workspaceSlug && value.agentId === manager.id ? value : {
      workspaceSlug, agentId: manager.id, threadId: resumedId ?? draftSession.threadId,
      open: false, persisted: Boolean(resumedId), seed: null,
    });
  }, [manager, resume.isLoading, resumedId, workspaceSlug, draftSession.threadId]);
  const current: Session | null = session?.workspaceSlug === workspaceSlug && session?.agentId === manager?.id
    ? session
    : manager
      ? { workspaceSlug, agentId: manager.id, threadId: resumedId ?? draftSession.threadId, open: false, persisted: Boolean(resumedId), seed: null }
      : null;
  const open = Boolean(current?.open);
  const sessionId = current?.persisted ? current.threadId : null;
  const query = useQuery({
    queryKey: chatKeys.messages(sessionId ?? ""),
    queryFn: ({ signal }) => fetchJson<MessagesResponse>(
      `/api/chat/sessions/${encodeURIComponent(sessionId ?? "")}/messages`,
      { signal },
    ),
    enabled: open && Boolean(sessionId),
    // A reply lands when its run ends on the computer, out of band.
    refetchInterval: (state) =>
      sending === sessionId || state.state.data?.activeRun ? ACTIVE_POLL_MS : false,
  });
  const rows = React.useMemo(
    () => (sessionId ? query.data?.messages ?? [] : []),
    [query.data, sessionId],
  );
  const activeRun = sessionId ? query.data?.activeRun ?? null : null;
  const running = Boolean(sessionId && (sending === sessionId || activeRun));

  const agent = React.useMemo(
    () => manager ? { id: manager.id, slug: manager.slug, name: manager.name } : null,
    [manager],
  );
  const handoffAgents = React.useMemo(
    () => mentionableRuntimeAgents(runtimeAgents, runtimeReadySlugs, manager?.slug ?? null)
      .map((candidate) => ({ ...candidate, name: candidate.name || candidate.slug }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [manager?.slug, runtimeAgents, runtimeReadySlugs],
  );
  const committed = React.useMemo(
    () => agent ? chatRowsToDockMessages(rows, {
      agent,
      callerUserId: viewer?.userId ?? null,
      activeTurnUserMessageId: activeRun?.userMessageId ?? null,
      mentionable: handoffAgents,
      cardLang,
    }) : [],
    [agent, rows, viewer?.userId, activeRun?.userMessageId, handoffAgents, cardLang],
  );
  const pendingCopies = React.useMemo(() => optimistic.filter((entry) =>
    entry.sessionId === current?.threadId &&
    !rows.some((row) => row.role === "user" && !entry.known.has(row.id)),
  ), [optimistic, current?.threadId, rows]);

  // The answer being written, as a live card. A followed run's card stands
  // until a transcript fetched after its stream closed has the reply.
  const live = liveRun.live?.threadId === current?.threadId ? liveRun.live : null;
  const liveShown = Boolean(live && (
    live.following || activeRun?.id === live.runId || query.dataUpdatedAt <= (live.endedAt ?? Infinity)
  ));
  const askedText = activeRun?.userMessageId
    ? committed.find((message) => message.id === activeRun.userMessageId)?.body ?? ""
    : pendingCopies.at(-1)?.message.body ?? "";
  const workingCard = React.useMemo(() => {
    if (!agent) return null;
    if (live && liveShown) {
      return liveRunToDockMessage({ ...live, agent, cardLang, now: live.endedAt ?? Date.now() });
    }
    if (!running) return null;
    return workingDockMessage({
      runId: activeRun?.id ?? null,
      agent,
      askedText,
      cardLang,
      startedAt: Date.parse(activeRun?.createdAt ?? "") || Date.now(),
    });
  }, [agent, live, liveShown, running, activeRun?.id, activeRun?.createdAt, askedText, cardLang]);
  const threads = React.useMemo(
    () => [...committed, ...pendingCopies.map((entry) => entry.message), ...(workingCard ? [workingCard] : [])]
      .map((message) => ({ message, replies: [] })),
    [committed, pendingCopies, workingCard],
  );

  // A run already going when the dock opened (a reload, another tab): join
  // its stream so the card shows its steps, not just that it is working.
  const attachTo = open && activeRun && current && sending !== current.threadId && live?.runId !== activeRun.id
    ? { threadId: current.threadId, runId: activeRun.id, startedAt: Date.parse(activeRun.createdAt ?? "") || Date.now() }
    : null;
  const attachKey = attachTo ? `${attachTo.threadId}:${attachTo.runId}` : null;
  const attachRef = React.useRef(attachTo);
  attachRef.current = attachTo;
  const askedRef = React.useRef(askedText);
  askedRef.current = askedText;
  const { attach, follow, markStopping } = liveRun;
  React.useEffect(() => {
    const target = attachRef.current;
    if (!attachKey || !target) return;
    const controller = new AbortController();
    streams.current.add(controller);
    void attach({ ...target, askedText: askedRef.current, signal: controller.signal })
      .finally(() => streams.current.delete(controller));
  }, [attachKey, attach]);

  // The person is reading the thread: no unread dot for replies seen here.
  const latestId = committed.at(-1)?.id;
  React.useEffect(() => {
    if (!open || !sessionId || running) return;
    void apiFetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}/read`, { method: "POST" })
      .then((res) => {
        if (res.ok) void queryClient.invalidateQueries({ queryKey: agentUnreadQueryKey(workspaceSlug) });
      })
      .catch(() => undefined);
  }, [apiFetch, open, queryClient, running, sessionId, latestId, workspaceSlug]);

  const close = () => setSession((value) => value ? { ...value, open: false } : null);
  const start = (starter?: ComposerPromptPreview) => {
    // A starter always begins a new thread, so it need not wait for the
    // thread to resume.
    if (!manager || (!starter && resume.isLoading)) return;
    if (current && !starter) {
      setSession({ ...current, open: true });
      return;
    }
    const threadId = newThreadId();
    setSession({
      workspaceSlug,
      agentId: manager.id,
      threadId,
      open: true,
      persisted: false,
      seed: starter ? { key: threadId, preview: starter } : null,
    });
  };

  const send = async (body: string) => {
    if (!manager || !current) return;
    const threadId = current.threadId;
    const turn = dockBodyToChatTurn(body, handoffAgents, t);
    const entry: Optimistic = {
      sessionId: threadId,
      known: new Set(rows.filter((row) => row.role === "user").map((row) => row.id)),
      message: {
        id: `pending:${crypto.randomUUID()}`,
        parent_id: null,
        author_id: viewer?.userId ?? null,
        agent_id: null,
        agent: null,
        body,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    };
    const forget = () => setOptimistic((previous) => previous.filter((item) => item !== entry));
    setOptimistic((previous) => [...previous, entry]);
    setSending(threadId);
    const sentAt = Date.now();
    const controller = new AbortController();
    streams.current.add(controller);
    const settle = () => {
      streams.current.delete(controller);
      setSending((value) => value === threadId ? null : value);
      void queryClient.invalidateQueries({ queryKey: chatKeys.messages(threadId) });
      onReplyEndedRef.current?.();
    };
    let res: Response;
    try {
      res = await apiFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          content: turn.content,
          sessionId: threadId,
          agentId: manager.slug,
          attachments: turn.attachmentIds.map((driveObjectId) => ({ driveObjectId })),
          surface,
        }),
      });
    } catch (error) {
      forget();
      settle();
      throw error;
    }
    if (!res.ok || !res.body) {
      forget();
      settle();
      throw new Error(await res.text().catch(() => "") || `send failed: ${res.status}`);
    }
    setSession((value) => value?.threadId === threadId ? { ...value, persisted: true } : value);
    // The next visit to this page resumes this thread, even from cache.
    queryClient.setQueryData(resumeKey, { sessionId: threadId });
    // Follow the run into its live card, then reload the transcript, which
    // takes over with the finished reply.
    const runId = res.headers.get("X-Background-Run-Id");
    const stream = res.body;
    void (async () => {
      try {
        if (runId) {
          await follow({
            threadId,
            runId,
            askedText: body,
            startedAt: sentAt,
            body: stream,
            signal: controller.signal,
          });
        } else {
          const reader = stream.getReader();
          while (!(await reader.read()).done) { /* drain */ }
        }
      } catch {
        // Aborted or dropped — the poll picks up whatever the run wrote.
      } finally {
        settle();
      }
    })();
  };

  const cardActions = React.useMemo<ReplyCardActions>(() => ({
    // The thread is the caller's own: whoever sees the card may stop it.
    canStop: () => true,
    canRetry: false,
    stop: async (runId) => {
      markStopping(runId);
      const res = await apiFetch(`/api/chat/runs/${encodeURIComponent(runId)}`, { method: "DELETE" })
        .catch(() => null);
      if (!res?.ok) toast.error(t("Could not stop this reply. Please try again."));
      if (sessionId) void queryClient.invalidateQueries({ queryKey: chatKeys.messages(sessionId) });
    },
    retry: async () => undefined,
  }), [apiFetch, markStopping, queryClient, sessionId, t]);

  // Agents only: a chat turn can hand work to an agent but has no way to
  // notify a person.
  const directory = React.useMemo<MentionDirectory>(() => ({
    people: [],
    agents: handoffAgents.map((candidate) => ({
      agentId: candidate.id,
      slug: candidate.slug,
      name: candidate.name,
      description: candidate.description ?? null,
      role: "agent",
    })),
    callerUserId: viewer?.userId ?? null,
  }), [handoffAgents, viewer?.userId]);
  // The task page's picker: the Project Manager as a pill that stays ticked,
  // and agents picked beside it are `@`-mentioned, so it hands work over.
  const picker = React.useMemo<DiscussionAgentPickerOptions | undefined>(
    () => manager ? { withAgent: { slug: manager.slug, name: manager.name, description: manager.description ?? null } } : undefined,
    [manager],
  );
  const authorOf = (message: DockTranscriptMessage): MessageAuthor => message.agent
    ? { key: `agent:${message.agent.slug}`, name: message.agent.name, avatarUrl: null, isAgent: true, agentSlug: message.agent.slug }
    : {
        key: `user:${message.author_id ?? "unknown"}`,
        name: viewer?.name ?? t("You"),
        avatarUrl: viewer?.avatarUrl ?? null,
        isAgent: false,
        agentSlug: null,
      };

  return {
    open,
    start,
    close,
    /** Still finding the thread to resume; opening now would start a new one. */
    resolving: Boolean(manager) && resume.isLoading,
    setInlineHost,
    dock: manager && current ? (
      <DiscussionWindow open={open} storageId="project-manager" title={manager.name} inlineHost={inlineHost}>
        {(headerProps) => (
          <ReplyCardActionsProvider value={cardActions}>
            <DockConversation
              inline={!open}
              key={current.threadId}
              header={(
                <AnchorDiscussionHeader
                  {...headerProps}
                  returnToPage
                  title={manager.name}
                  avatar={<AgentAvatarStack agents={[manager]} />}
                  subtitle={isLocalEdition() ? undefined : (
                    <span className="flex items-center gap-1">
                      <Lock aria-hidden className="size-3 shrink-0" />
                      <span className="truncate">{t("Private conversation")}</span>
                    </span>
                  )}
                  view={{ thread: null, closeThread: close }}
                  onClose={close}
                />
              )}
              threads={threads}
              directory={directory}
              callerUserId={viewer?.userId ?? null}
              authorOf={authorOf}
              loading={Boolean(sessionId) && query.isLoading}
              composer={(
                <DiscussionComposer
                  agentPicker={picker}
                  headerAction={open ? undefined : <DiscussionPanelButton onClick={() => start()} disabled={resume.isLoading} />}
                  audience={isLocalEdition() ? undefined : t("Private conversation")}
                  disabled={resume.isLoading}
                  suggestions={open ? undefined : firstProject
                    ? (insert, disabled) => <ProjectStarters insert={insert} disabled={disabled} />
                    : [t("Help me plan a new project."), t("Help me build a tracker."), t("Help me organize my ideas.")]}
                  directory={directory}
                  sending={running}
                  placeholder={placeholder ?? t("Write a reply or request…")}
                  seedKey={current.seed?.key ?? null}
                  promptPreview={current.seed?.preview ?? null}
                  onSend={(body) => { start(); return send(body); }}
                  uploadAttachment={(file, options) => uploadAttachmentDirect(apiFetch, file, options)}
                />
              )}
            />
          </ReplyCardActionsProvider>
        )}
      </DiscussionWindow>
    ) : null,
  };
}
