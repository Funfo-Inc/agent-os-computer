"use client";

import { CopilotChatView, CopilotKit } from "@copilotkit/react-core/v2";

import { DispatchSenderContext } from "@/components/chat/agent-dispatch-card";
import { usePathname, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CircleDashed,
  Lock,
  MessageCircleQuestion,
  Search as SearchIcon,
  SquareUser,
  X,
} from "lucide-react";
import * as React from "react";

import { AgentProfileFrame } from "@/components/agents/agent-profile-frame";
import { AgentComputerStarting } from "@/components/chat/agent-computer-starting";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { AttachmentPreviewDialog, type AttachmentPreview } from "@/components/chat/attachment-preview-dialog";
import {
  ChatPanelSkeleton,
  formatAgentWorkingName,
} from "@/components/chat/chat-composer-ui";
import { AgentOsCopilotAssistantMessage } from "@/components/chat/agent-os-copilot-assistant-message";
import {
  ChatSendErrorContext,
  type ChatSendErrorContextValue,
} from "@/components/chat/chat-send-error-context";
import {
  ChatRunRetryContext,
  type ChatRunRetryContextValue,
} from "@/components/chat/chat-run-retry-context";
import { ChatForkContext, useChatFork } from "@/components/chat/chat-fork-context";
import { useChatConversations } from "@/components/chat/context";
import { useAttachmentPreviewChips } from "@/components/chat/use-attachment-preview-chips";
import {
  ThreadSearchBar,
  useThreadSearchHotkey,
} from "@/components/chat/thread-search";
import {
  AskedQuestionsContext,
  AgentOsCopilotUserMessage,
  InlineFileReferenceProvider,
} from "@/components/chat/agent-os-copilot-user-message";
import {
  ComposerQueueProvider,
  ComposerQueueRows,
  type ComposerQueueContextValue,
} from "@/components/chat/composer-queue-row";
import {
  AgentOsComposerHost,
  AgentOsComposerInput,
  useAgentOsComposer,
} from "@/components/chat/agent-os-composer";
import { useComposerQueue } from "@/components/chat/use-composer-queue";
import { useThreadReadMarker } from "@/components/chat/use-thread-read-marker";
import { renderStableThreadMessages, ThreadScrollView } from "@/components/chat/thread-scroll-view";
import {
  TEMPLATE_BLOCK_TAGS,
  collapseTemplateBlocks,
} from "@/components/chat/slash-command-templates";
import { AgentIcon } from "@/components/icons/emblems";
import { AgentConnectionChips } from "@/components/chat/connection-chips";
import { canPickCodingRepository, messageCodingRepository, threadCodingRepository } from "@/lib/chat/coding-repository";
import { drivesCodingCli } from "@/lib/models/coding-cli-options";
import { CodingCliOptionsChip, useCodingCliOptions } from "@/components/chat/coding-cli-options-chip";
import { useVoicePick, VoicePickerChip } from "@/components/chat/voice-picker-chip";
import {
  answerTopicKey,
  type AgentQuestionPayload,
} from "@/lib/agent-questions/validation";
import { useChatMessageHydration } from "@/components/chat/use-chat-message-hydration";
import { useViewerProfile } from "@/components/chat/use-viewer-profile";
import {
  useStreamIntoAgentBubble,
  type StreamIntoAgentBubbleOptions,
} from "@/components/chat/use-stream-into-agent-bubble";
import { fetchRunSnapshot, fetchRunSnapshotWithRetry } from "@/components/chat/run-snapshot";
import {
  composeSendErrorBody,
  dedupeConversationMessages,
  latestActivityToolCallId,
  nowTime,
  runRetryPlan,
  toCopilotMessages,
  type AgentOsSendErrorPayload,
} from "@/components/chat/message-transforms";
import { drainApprovalStream } from "@/components/chat/stream-parsers";
import {
  AskUserSettledContext,
  AskUserTailQuestionContext,
} from "@/components/chat/ask-user-card";
import { SiteApprovalTailContext } from "@/components/chat/browser-site-allow-card";
import { openTailSiteApprovalId } from "@/lib/connections/browser-site-allow";
import { ChatComposerContext, type ChatCardSendOptions } from "@/components/chat/chat-composer-context";
import {
  openTailQuestionId,
  questionFromToolArgs,
} from "@/components/chat/ask-user-questions";
import {
  ApprovalStreamContext,
  CopilotRunStateContext,
  AgentOsCopilotToolRenderers,
} from "@/components/chat/tool-cards";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type {
  ChatConversation,
  ChatMessage,
  ChatMessageAttachment,
  ChatToolDispatch,
} from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug, workspaceApiPath } from "@/lib/api/workspace-fetch";
import { useWorkspaceFetchContext } from "@/lib/api/workspace-fetch-context";
import { ChannelPlatformLogo } from "@/components/chat/channel-platform-icon";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import { composerDraftKey } from "@/lib/chat/composer-drafts";
import {
  composerQueueKey,
  queuedAhead,
  queuedRowAction,
  steeredEntryInTranscript,
  withoutSteer,
} from "@/lib/chat/composer-queue";
import type { SteerResponse } from "@/lib/chat/run-steer";
import { notifyWorkspaceChanged, scheduleWorkspaceRefreshForAttachments } from "@/lib/chat/workspace-events";
import { onConnectionWake } from "@/lib/browser/connection-wake";
import { createRunStreamReconnect } from "@/lib/chat/run-stream-reconnect";
import { swapInRunCatchUp } from "@/lib/chat/rejoin-swap";
import { createChatThreadTopics, watchNoChatThread } from "@/lib/chat/thread-live";
import { isLocalEdition } from "@/lib/local-edition";
import {
  createThreadSync,
  nextThreadPollMs,
  shouldSyncSharedThread,
  shouldSyncThreadOnWake,
} from "@/lib/chat/thread-sync";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Re-check soon after an attach ends: a follow-up run may already be going. */
const ATTACH_END_RECHECK_MS = 1_000;

/** An attach shorter than this never really streamed; retry it with backoff. */
const ATTACH_FAILED_UNDER_MS = 3_000;

/**
 * After a real absence (sleep, a long while in the background, a dropped
 * network) the live topic's socket may be dead without knowing it yet —
 * Realtime notices at a missed heartbeat (every 25 s) and rejoins. Poll as if
 * there were no topic until it has had time to.
 */
const LIVE_TOPIC_DISTRUST_AFTER_WAKE_MS = 60_000;

/** A tab in the background at least this long may have lost its socket. */
const WAKE_DISTRUST_AFTER_AWAY_MS = 30_000;

/**
 * One Realtime channel per open thread, shared by every view of it. A local
 * edition runs no Realtime service, so it polls instead of opening a socket.
 */
const watchChatThread = isLocalEdition() ? watchNoChatThread : createChatThreadTopics(supabaseBrowser);

/**
 * The thread's `input` slot: the composer's own slot config, with the queued
 * messages stacked above the pill. A component rather than the config object
 * so the rows can go there at all — CopilotChatView mounts the slot inside
 * its input overlay, the one place a row "above the composer" is both in
 * flow (the overlay measures its own height for the transcript's bottom
 * padding) and clickable. Module-level so its identity never changes (a new
 * slot component remounts the editor mid-keystroke); the config it spreads
 * reaches it by context for the same reason.
 */
function ThreadComposerInput() {
  return <><ComposerQueueRows /><AgentOsComposerInput /></>;
}
// Same cast as the thread's other input replacements below: the slot type
// carries the default input's static sub-components, which a wrapper lacks.
const threadComposerInputSlot =
  ThreadComposerInput as unknown as React.ComponentProps<
    typeof CopilotChatView
  >["input"];

/**
 * Client-side watchdog for durable-run SSE streams: when no bytes arrive for
 * this long, assume the connection died behind a proxy and resume at the
 * cursor. The runtime pings a quiet stream every 20 s (long silent tool calls
 * included), so this is two missed pings plus margin — and a cursor resume
 * that turns out to be spurious is harmless: the replay is empty and the tail
 * re-attaches. A wake (sleep, back to the tab) checks sooner; see
 * `pumpRunStream`.
 */
const RUN_STREAM_STALL_TIMEOUT_MS = 45_000;

type StreamIntoAgentBubbleFn = (
  stream: ReadableStream<Uint8Array>,
  agentMsgId: string,
  signal?: AbortSignal,
  options?: StreamIntoAgentBubbleOptions,
) => Promise<void>;

/**
 * Snapshot-then-tail attach to a durable run — the one sequence behind both
 * rejoin paths (the mount reconnect, and the thread-sync check that shared
 * threads run on a timer and every thread runs on a wake), so the attach
 * protocol can't drift between them.
 *
 * Claims `liveRunIdRef` for the run's duration so hydration hands the
 * in-flight turn to the fold, paints the server-rendered catch-up the moment
 * it arrives — swapped in for whatever the view still showed of the run, in
 * one step (`swapInRunCatchUp`), so coming back mid-reply never blanks the
 * turn — then streams only the tail past the snapshot's cursor. A connection
 * that drops later catches up the same way (the reconnect's `catchUp`), so
 * nothing the viewer missed is ever re-typed. A snapshot that keeps failing
 * falls back to replaying the run from its first event, held back until it
 * has arrived and swapped in for the old rows in one paint.
 *
 * The failure contract matters as much as the happy path: claiming the run
 * makes hydration TRIM the committed copy of the turn, so an attach that
 * never painted (run ended between claim and stream, runtime answering 502
 * through a redeploy window) must request a re-hydration on the way out —
 * otherwise the transcript stays trimmed with nothing in the turn's place
 * until a full reload.
 *
 * Resolves true once the run's stream was followed to its end, false when
 * the attach never got a stream (the caller retries later).
 */
async function attachRunStream(input: {
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  sessionId: string;
  runId: string;
  agentMsgId: string;
  agentName: string;
  ctrl: AbortController;
  liveRunIdRef: React.MutableRefObject<string | null>;
  streamIntoAgentBubble: StreamIntoAgentBubbleFn;
  rehydrateSession: (sessionId: string) => void;
  updateMessages: (fn: (messages: ChatMessage[]) => ChatMessage[]) => void;
}): Promise<boolean> {
  const { apiFetch, sessionId, runId, ctrl } = input;
  input.liveRunIdRef.current = runId;
  const swapIn = (messages: ChatMessage[], seedRows: ChatMessage[] | null) =>
    swapInRunCatchUp(messages, {
      runId,
      agentMsgId: input.agentMsgId,
      sessionId,
      agentName: input.agentName,
      seedRows,
      time: new Date().toISOString(),
    });
  const catchUp = (signal: AbortSignal) =>
    fetchRunSnapshot({ apiFetch, runId, agentName: input.agentName, signal });
  try {
    const snapshot = await fetchRunSnapshotWithRetry({
      apiFetch,
      runId,
      agentName: input.agentName,
      signal: ctrl.signal,
    });
    if (ctrl.signal.aborted) return false;
    // Paint the catch-up now, not after the stream opens: until this moment
    // the view keeps showing the reply as it was.
    if (snapshot) {
      input.updateMessages((messages) =>
        dedupeConversationMessages(swapIn(messages, snapshot.seed.rows)),
      );
    }
    // The stream contains assistant events only. Reload history to pick up
    // the other participant's user message as soon as the run exists.
    input.rehydrateSession(sessionId);
    const streamRes = await apiFetch(
      `/api/chat/runs/${encodeURIComponent(runId)}/stream?after=${encodeURIComponent(
        String(snapshot?.lastSeq ?? 0),
      )}`,
      { cache: "no-store", signal: ctrl.signal },
    );
    if (!streamRes.ok || !streamRes.body || ctrl.signal.aborted) return false;
    await input.streamIntoAgentBubble(streamRes.body, input.agentMsgId, ctrl.signal, {
      seed: snapshot?.seed ?? null,
      runId,
      // No snapshot: the stream replays the run from its first event. Hold
      // it until it has arrived, and only then let the old rows give way —
      // in the same commit that paints the replay.
      ...(snapshot
        ? {}
        : { holdReplay: true, beforeFirstCommit: (messages: ChatMessage[]) => swapIn(messages, null) }),
      reconnect: createRunStreamReconnect({
        apiFetch,
        sessionId,
        runId,
        signal: ctrl.signal,
        catchUp,
      }),
      stallTimeoutMs: RUN_STREAM_STALL_TIMEOUT_MS,
    });
    return true;
  } finally {
    if (input.liveRunIdRef.current === runId) {
      input.liveRunIdRef.current = null;
    }
    if (!ctrl.signal.aborted) {
      input.rehydrateSession(sessionId);
    }
  }
}

export function ChatConversationDetail({
  conversation,
  onMarkPersisted,
  agentProfile,
  disableSchedules,
}: {
  conversation: ChatConversation;
  onMarkPersisted: (id: string) => void;
  /** Task management belongs to the app; embeds hide it. */
  disableSchedules?: boolean;
  /**
   * The owning agent's profile card (admin-agent-generated HTML + display
   * name), if it has one. On a thread with no messages yet, a toggle button
   * lets the user preview it in the otherwise-blank message area.
   */
  agentProfile?: {
    html: string;
    name: string;
    /** The agent the profile belongs to — the source of the card's accent. */
    slug?: string | null;
    templateId?: string | null;
  } | null;
}) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  // On a shared thread the message a member has just sent names its sender
  // the way the server will once the transcript re-hydrates.
  const viewerProfile = useViewerProfile();
  const {
    setConversations,
    runtimeAgents,
    runtimeReadySlugs,
    registerStream,
    unregisterStream,
    cancelStream,
    streamingConversationIds,
    sessionsInitialLoading,
    waitingSessions,
  } = useChatConversations();
  const pathname = usePathname() ?? "/";
  const searchParams = useSearchParams();
  const t = useT();
  // Channel-mirror thread (Lark etc.): the conversation actually happens on
  // the platform; the web view is a read-only transcript. The composer is
  // replaced with a platform notice and submits are hard-gated (the server
  // 403s them as well).
  const channelPlatform = conversation.channelPlatform ?? null;
  // Thread this workspace member was linked to but never granted access to
  // (`GET …/messages` answered 403 — see `useChatMessageHydration`). There is
  // nothing to render and nothing to send: the transcript is replaced by a
  // notice, and every send path bails below rather than posting into a 403.
  const accessDenied = conversation.accessDenied === true;
  const copilotRuntimeUrl = React.useMemo(
    () => workspaceApiPath(workspaceSlug, "/api/copilotkit"),
    [workspaceSlug],
  );
  // The embed authenticates via a per-request bearer (no cookie in a cross-site
  // iframe), so CopilotKit's OWN runtime fetches must carry it too — otherwise
  // its `/info` + run requests fall back to the ambient cookie (a logged-in
  // operator on the same origin) or 401 outright. A function is re-evaluated per
  // request, so a refreshed token is always current. Undefined in the app, where
  // the same-origin session cookie authenticates these calls.
  const fetchCtx = useWorkspaceFetchContext();
  const getAuthHeaders = fetchCtx?.getAuthHeaders;
  const copilotHeaders = React.useMemo(
    () => (getAuthHeaders ? () => getAuthHeaders() ?? {} : undefined),
    [getAuthHeaders],
  );
  // Final defense for the CopilotKit `agent` prop. The parent
  // `ChatPage` already gates on `runtimeReadySlugs`, but we also coerce
  // here so that any future caller that mounts <ChatConversationDetail>
  // outside of that gate (or any state-sync race) still can't blow up
  // CopilotKit's `useAgent` with a slug the runtime can't mount.
  const safeAgentSlug = React.useMemo(() => {
    const ready = new Set(runtimeReadySlugs);
    const requested =
      conversation.runtimeAgentSlug ?? conversation.agents[0] ?? null;
    if (requested && ready.has(requested)) return requested;
    if (ready.size > 0) {
      const firstReady = runtimeReadySlugs[0];
      if (firstReady) return firstReady;
    }
    return "chat";
  }, [conversation.agents, conversation.runtimeAgentSlug, runtimeReadySlugs]);
  const processingLabel = React.useMemo(
    () =>
      t("{agent} is working on it...", {
        agent: formatAgentWorkingName(
          conversation.runtimeAgentSlug ?? conversation.agents[0] ?? safeAgentSlug,
        ),
      }),
    [conversation.agents, conversation.runtimeAgentSlug, safeAgentSlug, t],
  );
  // Pick up a seeded prompt handed over from `ChatNewPage` via the `?q=`
  // URL param. We read it once on mount into local state and then strip
  // it from the URL so refreshing or sharing the link doesn't re-paste it.
  const seededPrompt =
    searchParams?.get("thread") === conversation.id ? searchParams.get("q") ?? "" : "";
  // `mode` and `mentions` are seeded by the workflow-delegation start page
  // (`/chat/train-agent`). They're attached to the first send of this
  // thread and surfaced to the runtime via `requestContext.delegation`.
  // Like `q`, we read them once on mount and strip them from the URL after
  // the first send so a refresh doesn't keep re-injecting delegation context.
  const seededDelegation = React.useMemo(() => {
    if (searchParams?.get("thread") !== conversation.id) return null;
    const mode = searchParams?.get("mode");
    if (mode !== "workflow_delegation") return null;
    const mentions = (searchParams?.get("mentions") ?? "")
      .split(",")
      .map((slug) => slug.trim().toLowerCase())
      .filter((slug) => /^[a-z0-9][a-z0-9-]{1,63}$/.test(slug));
    return {
      mode: "workflow_delegation" as const,
      target_agent_slugs: Array.from(new Set(mentions)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id]);
  const autoSendPromptRef = React.useRef(seededPrompt);
  const autoSendAttachmentsRef = React.useRef<ChatMessageAttachment[]>(
    conversation.pendingAttachments ?? [],
  );
  const autoSendStartedRef = React.useRef(false);
  const pendingDelegationRef = React.useRef(seededDelegation);
  /**
   * Keyed by the failed agent-message id. Holds enough state to replay the
   * send when the user clicks "Retry" on the error card. We capture the
   * delegation seed too because the first failed send may have died before
   * the server persisted `chat_sessions.delegation`, and dropping the seed
   * on retry would lose the @<slug> targets parsed from the URL.
   */
  const lastFailedSendRef = React.useRef<
    Map<
      string,
      {
        content: string;
        attachments: ChatMessageAttachment[];
        delegation: typeof seededDelegation;
      }
    >
  >(new Map());
  React.useEffect(() => {
    if (!searchParams) return;
    if (searchParams.get("thread") !== conversation.id) return;
    if (
      !searchParams.has("q") &&
      !searchParams.has("mode") &&
      !searchParams.has("mentions")
    ) {
      return;
    }
    const params = new URLSearchParams(searchParams.toString());
    params.delete("q");
    params.delete("mode");
    params.delete("mentions");
    const query = params.toString();
    updateShellUrl(`${pathname}${query ? `?${query}` : ""}`, "replace");
    // Run once per thread when one of the seeded params is present.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id]);
  const [pending, setPending] = React.useState(false);
  // Has the mount-time reconnect attempt (further down) finished looking for
  // a run this thread may still have in flight? Queued messages wait for it:
  // the seconds between mount and the attempt attaching are the one window
  // in which an idle-looking thread is in fact mid-reply.
  const [reconnectSettled, setReconnectSettled] = React.useState(false);
  // Profile preview on an empty thread — open by default (the blank area IS
  // the introduction surface), dismissible per thread; reset on switch.
  const [profileOpen, setProfileOpen] = React.useState(true);
  React.useEffect(() => {
    setProfileOpen(true);
  }, [conversation.id]);
  // The moment the user starts composing — focusing the input or attaching a
  // file — the profile card stops being helpful and starts covering the
  // message area, so collapse it back to its icon button. The transition is on
  // the card itself (it scales/fades toward the toggle button); this only
  // flips the flag. `setProfileOpen` is stable, so the callback never changes.
  const collapseProfile = React.useCallback(() => setProfileOpen(false), []);
  const [cancelGeneration, setCancelGeneration] = React.useState(0);
  const [proxyState, setProxyState] = React.useState<
    "idle" | "reconnecting" | "failed"
  >("idle");
  const [attachmentPreview, setAttachmentPreview] =
    React.useState<AttachmentPreview | null>(null);

  const isRunning = pending || streamingConversationIds.has(conversation.id);
  // The thread's own agent, as the author of any outgoing dispatch: the
  // "Messaged {teammate}" row wears this mark (see DispatchSenderContext).
  const dispatchSender = React.useMemo(() => {
    const slug = conversation.runtimeAgentSlug ?? conversation.threadAgentSlug ?? null;
    if (!slug) return { slug: null, name: null };
    return {
      slug,
      name:
        runtimeAgents.find((agent) => agent.slug === slug)?.name ??
        conversation.agents[0] ??
        null,
    };
  }, [conversation.agents, conversation.runtimeAgentSlug, conversation.threadAgentSlug, runtimeAgents]);
  // The composer's send and stop paths are defined further down (they need
  // `onSend`, which in turn needs the composer's `composeMessage`). Route them
  // through refs so the hook can be created here, above everything that reads
  // its draft/attachment state.
  const submitComposerRef = React.useRef<(value: string) => void>(() => {});
  const cancelRef = React.useRef<() => void>(() => {});
  const submitComposer = React.useCallback((value: string) => {
    submitComposerRef.current(value);
  }, []);
  const stopComposer = React.useCallback(() => {
    cancelRef.current();
  }, []);
  // The queue path too — it needs `composeMessage` and the queue, both below.
  const queueComposerRef = React.useRef<(value: string) => void>(() => {});
  const queueComposer = React.useCallback((value: string) => {
    queueComposerRef.current(value);
  }, []);
  // And the steer path: the draft joins the reply in progress instead of
  // waiting behind it (docs/chat-follow-up-steer.md).
  const steerComposerRef = React.useRef<(value: string) => void>(() => {});
  const steerComposer = React.useCallback((value: string) => {
    steerComposerRef.current(value);
  }, []);
  // A steer was turned down for a reason that outlasts the one message: for
  // the rest of this reply (someone else started it) or for this agent
  // computer (it is from before steering). Meanwhile Steer on a queued row
  // stops the reply and sends, and the steer keys go back to a new line,
  // instead of asking for what will be refused again.
  const [steerBlock, setSteerBlock] = React.useState<"run" | "computer" | null>(null);
  React.useEffect(() => {
    if (!isRunning) setSteerBlock((block) => (block === "run" ? null : block));
  }, [isRunning]);
  // Per-agent connection status rides in the composer's toolbar row — an amber
  // "Connect {brand}" ask while disconnected, a quiet "connected" pill once
  // linked. The owning agent's row drives the lane derivation (same as the
  // hub's chips); clicking an ask sends the canned request INTO THIS THREAD,
  // and the agent answers with its in-chat connect card (`request_connection`).
  const connectionAgentSlug =
    conversation.threadAgentSlug ?? conversation.runtimeAgentSlug ?? null;
  const connectionAgent = React.useMemo(
    () =>
      connectionAgentSlug
        ? runtimeAgents.find((agent) => agent.slug === connectionAgentSlug) ?? null
        : null,
    [connectionAgentSlug, runtimeAgents],
  );
  // Routed through a ref because `onSend` is defined further down (it needs
  // the composer) — same shape as `submitComposerRef`.
  const askConnectRef = React.useRef<(prompt: string) => void>(() => {});
  const handleAskConnect = React.useCallback((prompt: string) => {
    askConnectRef.current(prompt);
  }, []);
  // An agent that drives a coding CLI (Claude Code Cody, Codex Ada) lets the
  // sender pick that CLI's model and reasoning effort for the next message.
  const codingCli = useCodingCliOptions(connectionAgent);
  // An agent that voices scripts (Voice Kai) lets the sender pick its voice,
  // listening to samples first; it rides with every message (docs/voice.md).
  const voicePick = useVoicePick(connectionAgent);
  const composerChips = React.useMemo(
    () => (
      <AgentConnectionChips
        agent={connectionAgent}
        agentSlug={connectionAgentSlug}
        onAskAgent={(_lane, prompt) => handleAskConnect(prompt)}
        disabled={isRunning || accessDenied}
      />
    ),
    [accessDenied, connectionAgent, connectionAgentSlug, handleAskConnect, isRunning],
  );
  // Next to the send button, like the model picker of other chat apps: it is
  // about how the message is answered, not about what goes into it.
  const codingCliChip = React.useMemo(
    () =>
      codingCli.picker && connectionAgentSlug ? (
        <CodingCliOptionsChip
          agentSlug={connectionAgentSlug}
          picker={codingCli.picker}
          options={codingCli.options}
          onChange={codingCli.setOptions}
          disabled={accessDenied}
        />
      ) : null,
    [connectionAgentSlug, accessDenied, codingCli.options, codingCli.picker, codingCli.setOptions],
  );
  // Beside the coding CLI pick, for the same reason: it is about how the
  // answer is made, not what goes into the message.
  const voiceChip = React.useMemo(
    () =>
      voicePick.enabled && connectionAgentSlug ? (
        <VoicePickerChip
          agentSlug={connectionAgentSlug}
          pick={voicePick.pick}
          onChange={voicePick.setPick}
          disabled={accessDenied}
        />
      ) : null,
    [accessDenied, connectionAgentSlug, voicePick.enabled, voicePick.pick, voicePick.setPick],
  );
  // The run this view is attached to is not this person's to stop — the runs
  // index said so (`can_cancel: false`: a thread shared with them, running a
  // turn the owner or another member started). The composer greys Stop out,
  // and the preempt / fallback paths skip the DELETE the server would refuse.
  // Keyed by run id so a superseded attach can't clear a newer attach's flag.
  const [stopBlocked, setStopBlocked] = React.useState(false);
  const stopBlockedRunIdRef = React.useRef<string | null>(null);
  const markStopBlocked = React.useCallback((runId: string, blocked: boolean) => {
    if (blocked) {
      stopBlockedRunIdRef.current = runId;
      setStopBlocked(true);
    } else if (stopBlockedRunIdRef.current === runId) {
      stopBlockedRunIdRef.current = null;
      setStopBlocked(false);
    }
  }, []);
  const repoSlug = !channelPlatform && !accessDenied && drivesCodingCli(connectionAgent) ? connectionAgentSlug : null;
  const composer = useAgentOsComposer({
    repositoryAgentSlug: repoSlug,
    repositoryGithub: canPickCodingRepository(connectionAgent),
    repositoryUserId: viewerProfile?.userId,
    lastRepository: repoSlug ? threadCodingRepository(conversation) : null,
    agentSlug: safeAgentSlug,
    placeholder: pending
      ? t("Waiting for the agent computer...")
      : conversation.agents[0]
        ? t("Message {agent}...", { agent: conversation.agents[0] })
        : t("Type a message..."),
    initialDraft: seededPrompt,
    // A message typed here but not sent yet survives leaving the thread —
    // the draft belongs to this conversation, so it comes back with it.
    draftStorageKey: composerDraftKey(workspaceSlug, "thread", conversation.id),
    onSubmit: submitComposer,
    onStop: stopComposer,
    // The attached run is someone else's to stop: Stop renders greyed out.
    stopDisabled: stopBlocked,
    onQueue: queueComposer,
    onSteer: steerComposer,
    // A reply someone else is running can be watched, not steered (nor
    // stopped: the same people, as far as this view can tell before asking).
    canSteer: isRunning && !stopBlocked && steerBlock === null && !accessDenied && !channelPlatform,
    isRunning,
    // Focusing the composer collapses the empty-thread profile preview back
    // to its icon button (see `collapseProfile`).
    onFocus: collapseProfile,
    onPreviewAttachment: setAttachmentPreview,
    extraChips: composerChips,
    trailingChips:
      codingCliChip || voiceChip ? (
        <>
          {voiceChip}
          {codingCliChip}
        </>
      ) : null,
    canScheduleTasks: !disableSchedules && !accessDenied && !channelPlatform && Boolean(connectionAgent && connectionAgent.can_run !== false),
    // "Share chat history": a thread the session list has described is
    // judged by who started it and when. One it hasn't yet is a chat that
    // starts on the first send, or started a moment ago and is waiting for
    // the next list read — either way it starts now, so the notice must not
    // blink off in between. A row still being resolved from a pasted link
    // says nothing yet.
    historyChat: conversation.persisted && conversation.createdAt
      ? { startedBy: conversation.ownerUserId ?? null, startedAt: conversation.createdAt }
      : conversation.fromDeepLink && !conversation.persisted
        ? null
        : "new",
  });
  const {
    clearAttachedCommand,
    attachCommand,
    composeMessage,
    draft,
    setDraft,
    attachmentsApi,
    hasUploadingAttachment,
    stageAttachment,
    textareaRef,
    visibleAttachments,
  } = composer;
  // Messages sent while a reply is still streaming wait here and go out one
  // at a time once it ends (the flush effect sits below `onCancel`).
  const queue = useComposerQueue(composerQueueKey(workspaceSlug, conversation.id));
  // Attaching a file counts as "starting to compose" — collapse the profile
  // preview (see `collapseProfile`). Uploads-in-flight count too, so the card
  // gets out of the way the instant a file is picked, not on upload finish.
  const hasAnyAttachment =
    visibleAttachments.length > 0 || attachmentsApi.attachments.length > 0;
  React.useEffect(() => {
    if (hasAnyAttachment) collapseProfile();
  }, [hasAnyAttachment, collapseProfile]);
  /**
   * The run whose turn this component is streaming right now, set by every
   * attach path (send, mount reconnect, viewer poll) and cleared when the
   * stream ends. Hydration reads it to decide whether the trailing assistant
   * turn belongs to the live region or to the committed transcript.
   */
  const liveRunIdRef = React.useRef<string | null>(null);
  const activeAgentMsgIdRef = React.useRef<string | null>(null);
  const activeChatAbortRef = React.useRef<AbortController | null>(null);

  const lastSystemIdx = React.useMemo(() => {
    for (let i = conversation.messages.length - 1; i >= 0; i -= 1) {
      if (conversation.messages[i].role === "system") return i;
    }
    return -1;
  }, [conversation.messages]);
  // Old behaviour: render a ChatApprovalCard over the latest system
  // message when conversation.needsApproval is true. The runtime
  // conversation drives approvals via WS events instead, so we
  // suppress the seed card for it.
  const showApprovalCard =
    !conversation.runtimeAgentSlug &&
    conversation.needsApproval &&
    lastSystemIdx !== -1;
  const isRuntimeConversation = Boolean(conversation.runtimeAgentSlug);
  const copilotMessages = React.useMemo(
    () =>
      toCopilotMessages(conversation.messages, {
        showApprovalCard,
        approvalId: conversation.approvalId,
        lastSystemIdx,
      }),
    [
      conversation.approvalId,
      conversation.messages,
      lastSystemIdx,
      showApprovalCard,
    ],
  );
  // Which tool call is the newest thing in the transcript. Tool cards read this
  // off CopilotRunStateContext so a failed call can auto-expand while it is the
  // freshest event and fold to a compact row once the agent moves past it.
  const latestToolCallId = React.useMemo(
    () => latestActivityToolCallId(copilotMessages),
    [copilotMessages],
  );
  // Live `agent_run` progress, keyed by the tool call it belongs to. Built
  // from our own rows because CopilotKit's tool props never change mid-call;
  // the card reads it back through CopilotRunStateContext.
  const dispatches = React.useMemo(() => {
    const map = new Map<string, ChatToolDispatch>();
    for (const message of conversation.messages) {
      const tool = message.toolCall;
      if (tool?.dispatch) map.set(tool.toolCallId, tool.dispatch);
    }
    return map;
  }, [conversation.messages]);
  const runState = React.useMemo(
    () => ({ sessionId: conversation.id, cancelGeneration, running: pending, latestToolCallId, dispatches }),
    [conversation.id, cancelGeneration, pending, latestToolCallId, dispatches],
  );
  const handleAttachmentChipClick = useAttachmentPreviewChips(
    copilotMessages,
    setAttachmentPreview,
  );

  // Thread-wide AttachmentPreview list, keyed off every Drive attachment
  // ever sent in the conversation. Powers the `📎 <filename>` inline
  // chips rendered by AgentOsCopilotUserMessage: a chip can reference a
  // file from an earlier turn whose attachment is not on the current
  // message, so the lookup has to span the whole transcript. Server
  // re-mints `downloadUrl` per-hydrate (1h signed R2 URL), so this
  // recomputes whenever `conversation.messages` changes.
  const threadAttachmentPreviews = React.useMemo<AttachmentPreview[]>(() => {
    const out: AttachmentPreview[] = [];
    const seen = new Set<string>();
    for (const message of conversation.messages) {
      for (const attachment of message.attachments ?? []) {
        if (!attachment.downloadUrl) continue;
        if (seen.has(attachment.driveObjectId)) continue;
        seen.add(attachment.driveObjectId);
        out.push({
          driveObjectId: attachment.driveObjectId,
          filename: attachment.filename,
          mimeType: attachment.mimeType,
          downloadUrl: attachment.downloadUrl,
          previewUrl: `/api/chat/attachments/${encodeURIComponent(attachment.driveObjectId)}/preview`,
        });
      }
    }
    return out;
  }, [conversation.messages]);

  // ask_user gating: while an unanswered question is the live tail of the
  // thread we swap the composer for a "waiting for your answer" notice (with a
  // type-instead escape hatch — the card may have no free-text field, and a
  // stale question must never dead-end the thread). A user turn after the
  // question (the card's answer send, or typing via the escape hatch) ends the
  // wait and restores the composer immediately; the server superseding sweep
  // then settles the card itself.
  //
  // The tail question is read off the message list, NOT off which cards happen
  // to be mounted. Above ~50 messages the transcript is virtualized, so a card
  // unmounts whenever it scrolls out of view — deriving the gate from card
  // lifecycle made the composer appear and disappear as the user scrolled, and
  // because the composer is ~55px taller than the notice, each flip resized the
  // scroll viewport, moved the virtual window, and flipped it straight back.
  const tailQuestionId = React.useMemo(
    () => openTailQuestionId(conversation.messages),
    [conversation.messages],
  );
  // The same for a sign-in's "allow on a new site?" card: answered once a
  // message follows it (browser-site-allow-card.tsx).
  const tailSiteApprovalId = React.useMemo(
    () => openTailSiteApprovalId(conversation.messages),
    [conversation.messages],
  );
  // Questions the cards have seen answered/superseded on the server. Only ever
  // added to — see `AskUserSettledContext`. Scoped to this thread: the detail
  // is keyed by conversation id, so it remounts (and this resets) on switch.
  const [settledQuestionIds, setSettledQuestionIds] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const reportQuestionSettled = React.useCallback((questionId: string) => {
    setSettledQuestionIds((prev) => {
      if (prev.has(questionId)) return prev;
      const next = new Set(prev);
      next.add(questionId);
      return next;
    });
  }, []);
  // The thread's asked questions keyed by answer topic — powers the caption
  // popup on answer bubbles (click the caption to see what was asked).
  const askedQuestionsByTopic = React.useMemo(() => {
    const map = new Map<string, AgentQuestionPayload>();
    for (const message of conversation.messages) {
      if (message.toolCall?.name !== "ask_user") continue;
      const q = questionFromToolArgs(message.toolCall.input);
      if (q) map.set(answerTopicKey(q), q);
    }
    return map;
  }, [conversation.messages]);
  const awaitingQuestionAnswer =
    tailQuestionId !== null &&
    !settledQuestionIds.has(tailQuestionId) &&
    !channelPlatform;
  const [composeDespiteQuestion, setComposeDespiteQuestion] = React.useState(false);
  React.useEffect(() => {
    if (!awaitingQuestionAnswer) setComposeDespiteQuestion(false);
  }, [awaitingQuestionAnswer]);
  const questionWaitInputSlot = React.useMemo<
    React.ComponentProps<typeof CopilotChatView>["input"]
  >(() => {
    function QuestionWaitInput() {
      // CopilotChatView mounts the input slot inside a pointer-events-none
      // overlay (the default composer re-enables them on itself) —
      // without `pointer-events-auto` on the banner the whole thing is
      // click-transparent and the "type a reply instead" escape hatch
      // can never fire. Queued messages stay visible (and removable) above
      // it while the question holds them — see the flush effect.
      return (
        <>
          <ComposerQueueRows />
          <div className="pointer-events-auto mx-auto flex w-full max-w-3xl flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-lg border border-sky-500/25 bg-sky-500/5 px-4 py-3 text-xs text-muted-foreground">
            <MessageCircleQuestion className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
            {t("The agent is waiting for your answer — pick an option in the card above.")}
            <button
              type="button"
              onClick={() => setComposeDespiteQuestion(true)}
              className="font-medium text-sky-700 underline-offset-2 hover:underline dark:text-sky-300"
            >
              {t("Type a reply instead")}
            </button>
          </div>
        </>
      );
    }
    // Same cast as channelReadOnlyInputSlot below: the slot type carries the
    // default input's static sub-components, which a replacement lacks.
    return QuestionWaitInput as unknown as React.ComponentProps<
      typeof CopilotChatView
    >["input"];
  }, [t]);

  // Read-only composer replacement for channel-mirror threads: instead of a
  // textarea, a notice that the conversation lives on the platform. Slotted
  // into CopilotChatView's `input` so the message list keeps its layout.
  const channelReadOnlyInputSlot = React.useMemo<
    React.ComponentProps<typeof CopilotChatView>["input"]
  >(() => {
    if (!channelPlatform) return undefined;
    // Capture the narrowed value — TS doesn't carry the null-guard narrowing
    // into the nested component's closure.
    const platform = channelPlatform;
    const label = channelPlatformLabel(platform);
    function ChannelReadOnlyInput() {
      return (
        // Same pointer-events story as QuestionWaitInput above — the slot
        // mounts inside CopilotKit's pointer-events-none input overlay.
        <div className="pointer-events-auto mx-auto mb-4 flex w-full max-w-3xl items-center justify-center gap-2 rounded-lg border border-blue-500/25 bg-blue-500/5 px-4 py-3 text-xs text-muted-foreground">
          <ChannelPlatformLogo
            platform={platform}
            className="size-3.5 shrink-0 text-blue-600 dark:text-blue-300"
          />
          {t("This conversation happens on {platform}. It's read-only here — reply in {platform}.", {
            platform: label,
          })}
        </div>
      );
    }
    // The slot type carries the default input's static sub-components
    // (SendButton, …), which a pure replacement renderer doesn't have —
    // they're only referenced by the default component itself.
    return ChannelReadOnlyInput as unknown as React.ComponentProps<
      typeof CopilotChatView
    >["input"];
  }, [channelPlatform, t]);

  // Hot-path mutator: takes a transform that runs against the
  // conversation's `messages` array and applies it via setConversations.
  // Pulled out because every event handler does the same shape.
  const updateMessages = React.useCallback(
    (fn: (messages: ChatMessage[]) => ChatMessage[]) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversation.id ? { ...c, messages: fn(c.messages) } : c,
        ),
      );
    },
    [conversation.id, setConversations],
  );

  const { markSessionHydrated, rehydrateSession, showHydrationSkeleton, waitingForComputer } =
    useChatMessageHydration({
      apiFetch,
      conversation,
      setConversations,
      liveRunIdRef,
      streaming: isRunning,
    });
  const { starting: computerStarting } = useRuntimeSleeping();
  const showComputerStarting =
    !accessDenied &&
    isRuntimeConversation &&
    conversation.messages.length === 0 &&
    !pending &&
    (computerStarting || waitingForComputer);
  // Keep this thread's read stamp current while it is on screen, so the
  // sidebar's unread dot clears here and stays clear on the next poll.
  useThreadReadMarker({
    apiFetch,
    conversation,
    setConversations,
    streamingConversationIds,
  });
  // The thread transcript is not here yet. Two phases: the session index
  // hasn't resolved a deep-linked placeholder row (`sessionsInitialLoading`
  // while the row is still local/non-persisted), then the transcript fetch
  // itself (`showHydrationSkeleton`). While the agent has a profile card we
  // keep it on screen through both and float a "loading" pill over it; the
  // bare skeleton is the fallback for profile-less agents.
  const threadLoading =
    !accessDenied &&
    (showHydrationSkeleton ||
      (!conversation.persisted &&
        sessionsInitialLoading &&
        conversation.messages.length === 0));
  // Whether the empty-thread profile card is on screen. Shared between the
  // profile block and the hydration skeleton so exactly one of them renders:
  // profile (+ loading pill) when the agent has one, skeleton otherwise.
  // A locked thread shows neither — the access notice owns the whole area.
  const profileEmptyState =
    Boolean(agentProfile) &&
    !showComputerStarting &&
    !channelPlatform &&
    !accessDenied &&
    copilotMessages.length === 0 &&
    !pending;

  // Find-in-thread. Offered only once there is a transcript to search — and
  // never over a locked thread, where the access notice owns the whole pane
  // and there are no bubbles behind it to scroll to.
  const searchable = !accessDenied && !threadLoading && !showComputerStarting && copilotMessages.length > 0;
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchFocusSignal, setSearchFocusSignal] = React.useState(0);
  const openThreadSearch = React.useCallback(() => {
    setSearchOpen(true);
    setSearchFocusSignal((signal) => signal + 1);
  }, []);
  useThreadSearchHotkey(openThreadSearch, searchable);
  React.useEffect(() => {
    if (!searchable) setSearchOpen(false);
  }, [searchable]);

  const conversationAgentName = conversation.agents[0] ?? "Agent";
  // A fully received turn needs no history replacement when its terminal
  // broadcast arrives. Keep this after liveRunIdRef clears so a delayed
  // status update (or stale active-run response) cannot repaint/replay it.
  const completedRunIdsRef = React.useRef(new Set<string>());
  const markRunComplete = React.useCallback((runId: string) => {
    completedRunIdsRef.current.add(runId);
    // Specialist tools and coding CLIs can leave files without emitting a
    // workspace write event. Re-read the listing once their turn has settled.
    notifyWorkspaceChanged();
  }, []);
  // What the run's stream has said about messages steered into it, by the id
  // each is stored under: read by the agent, or given back unread. Every
  // attach path reports here (a send, the mount reconnect, the viewer poll);
  // the entries waiting above the composer are matched to it further down.
  const [steerOutcomes, setSteerOutcomes] = React.useState<
    ReadonlyMap<string, "read" | "withdrawn">
  >(() => new Map());
  const noteSteerSettled = React.useCallback(
    (steerId: string, outcome: "read" | "withdrawn") => {
      setSteerOutcomes((current) =>
        current.get(steerId) === outcome ? current : new Map(current).set(steerId, outcome),
      );
    },
    [],
  );
  const streamIntoAgentBubble = useStreamIntoAgentBubble({
    agentNames: conversation.agents,
    updateMessages,
    onRunComplete: markRunComplete,
    onSteerSettled: noteSteerSettled,
  });

  // One reconnect attempt per mount. Do not depend on streamingConversationIds
  // here — registering the stream would retrigger cleanup and abort the SSE.
  const reconnectAttemptedRef = React.useRef<Set<string>>(new Set());
  // True while the mount reconnect below is looking for a run or attaching
  // to it. The thread-sync check stands aside meanwhile: opening a thread
  // starts both, and two attaches to one run each repaint the turn.
  const mountReconnectPendingRef = React.useRef<AbortController | null>(null);
  // The thread-sync check, for paths outside its effect that know something
  // just changed (the mount reconnect finished, this tab's stream ended).
  const pollThreadRef = React.useRef<(() => void) | null>(null);
  const streamingConversationIdsRef = React.useRef(streamingConversationIds);
  React.useEffect(() => {
    streamingConversationIdsRef.current = streamingConversationIds;
  }, [streamingConversationIds]);
  // Latest message role, read by the mount-reconnect effect to decide its poll
  // budget WITHOUT putting `conversation.messages` in that effect's deps (which
  // would re-run — and re-trigger reconnect — on every stream delta).
  const lastMessageRoleRef = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    lastMessageRoleRef.current =
      conversation.messages[conversation.messages.length - 1]?.role;
  }, [conversation.messages]);

  // Detach the viewer when leaving a thread. Do NOT call `cancelStream` here —
  // that invokes the registered stop handler and DELETEs the durable background
  // run. Background runs keep going on the agent computer; the user should be able to
  // switch threads and reconnect. Only abort the local fetch/SSE reader.
  React.useEffect(() => {
    return () => {
      activeChatAbortRef.current?.abort();
      activeChatAbortRef.current = null;
      unregisterStream(conversation.id);
      updateMessages((messages) =>
        messages.filter(
          (m) =>
            !(
              m.status === "streaming" &&
              (m.id.startsWith("agent_reconnect_") || /^m_\d+_a$/.test(m.id))
            ),
        ),
      );
    };
  }, [conversation.id, unregisterStream, updateMessages]);

  React.useEffect(() => {
    if (!conversation.persisted) {
      setReconnectSettled(true);
      return;
    }
    const sessionId = conversation.id;
    // Only skip when this session still has a registered live stream (send or
    // reconnect in flight). Stale streaming bubbles from a prior visit must not
    // block re-attachment.
    if (streamingConversationIdsRef.current.has(sessionId)) {
      setReconnectSettled(true);
      return;
    }
    // One attempt per mount. The start flow opens the thread only AFTER the run
    // has started, so by the time we mount the run is already in the runs index;
    // the attempt's poll finds it immediately (the long budget just covers any
    // residual lag), the same reliable path as opening an existing thread.
    if (reconnectAttemptedRef.current.has(sessionId)) return;
    const attemptedSessions = reconnectAttemptedRef.current;
    attemptedSessions.add(sessionId);
    setReconnectSettled(false);
    const ctrl = new AbortController();
    mountReconnectPendingRef.current = ctrl;
    // Stable id for the "agent is thinking" placeholder shown while
    // we poll /api/chat/sessions/<id>/runs looking for the just-kicked-
    // off background run. Scoped to the session so a refresh during
    // polling on the same thread reuses the same id (no duplicate
    // placeholders even if the effect re-runs).
    const placeholderId = `reconnect_pending_${sessionId}`;
    (async () => {
      let placeholderInserted = false;
      // The handle this attempt registers, if it gets that far — the only
      // one its finally block may remove.
      let cancelReconnect: (() => void) | null = null;
      // The run the handle above attached to, for the finally block: `run`
      // itself is scoped to the try.
      let attachedRunId: string | null = null;
      try {
        // Render a streaming placeholder bubble immediately if the
        // conversation currently ends in a user message with no agent
        // reply. This covers the Start Chat → thread-view mount gap
        // where /api/chat is still cold-starting the runtime and the
        // runs index hasn't been populated yet. Without this, the
        // thread page sits visually empty for up to ~4.5s (the polling
        // window below) on first navigation, which reads as broken.
        updateMessages((messages) => {
          const last = messages[messages.length - 1];
          if (!last || last.role !== "human") return messages;
          if (messages.some((m) => m.id === placeholderId)) return messages;
          if (
            messages.some(
              (m) => m.status === "streaming" && m.role === "agent",
            )
          ) {
            return messages;
          }
          placeholderInserted = true;
          return [
            ...messages,
            {
              id: placeholderId,
              author: conversationAgentName,
              role: "agent",
              time: new Date().toISOString(),
              body: "",
              status: "streaming",
            },
          ];
        });
        // Poll for the active run. Threads opened from the Start chat surface
        // kick off /api/chat in parallel with the client-side thread-view
        // switch, so the runs index can be empty on the first request — we
        // don't want that race to permanently disarm the reconnect attempt.
        //
        // Budget depends on whether a run is actually expected: a thread that
        // ends in an unanswered human message (a freshly-started thread, or one
        // reconnecting to a live run) is awaiting a reply, so we poll long
        // enough to cover a runtime COLD START — when the runtime was scaled to
        // zero (or just redeployed), /api/chat blocks on the 10–30s wake before
        // it can create the run row, far past the old 4.5s window. That gap is
        // exactly why the stream "didn't start until I refreshed": the poll
        // gave up before the cold-started run appeared. Threads that already end
        // in an agent reply expect nothing, so they keep the short window (no
        // visible placeholder lingers, and we don't poll a dead session for 40s).
        const expectsRun = lastMessageRoleRef.current === "human";
        const pollBudgetMs = expectsRun ? 40_000 : 4_500;
        let run: { id: string; status: string; can_cancel?: boolean } | undefined;
        let waitedMs = 0;
        let delayMs = 600;
        for (;;) {
          if (ctrl.signal.aborted) return;
          const runsRes = await apiFetch(
            `/api/chat/sessions/${encodeURIComponent(sessionId)}/runs`,
            { cache: "no-store", signal: ctrl.signal },
          );
          if (!runsRes.ok) return;
          const body = (await runsRes.json()) as {
            runs?: Array<{ id: string; status: string; can_cancel?: boolean }>;
          };
          run = body.runs?.[0];
          if (run || ctrl.signal.aborted) break;
          if (waitedMs >= pollBudgetMs) break;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          waitedMs += delayMs;
          // Gentle backoff so a long cold-start window costs ~8 polls, not ~55.
          delayMs = Math.min(Math.round(delayMs * 1.4), 3_000);
        }
        if (!run || ctrl.signal.aborted) return;
        // A send, or the thread-sync check, got there first.
        if (streamingConversationIdsRef.current.has(sessionId) || liveRunIdRef.current !== null) return;
        const agentMsgId = `agent_reconnect_${run.id}`;
        // The rows of this run from before you left (and the "thinking"
        // placeholder above) stay on screen until the attach swaps the
        // server's catch-up in for them — see `swapInRunCatchUp`. Clearing
        // them here is what blanked the reply back to your own message.
        // Whether Stop may also END the run is the server's call — the thread
        // owner, or whoever started it (`can_cancel` on the runs index). A run
        // this person may only watch greys Stop out and detaches locally. A
        // server that doesn't say (deploy skew) gets the old owner-only rule.
        const canCancel = run.can_cancel ?? conversation.isOwner !== false;
        if (!canCancel) markStopBlocked(run.id, true);
        attachedRunId = run.id;
        cancelReconnect = () => {
          if (canCancel) {
            void apiFetch(`/api/chat/runs/${encodeURIComponent(run.id)}`, {
              method: "DELETE",
            }).catch(() => undefined);
          }
          ctrl.abort();
        };
        registerStream(conversation.id, cancelReconnect);
        await attachRunStream({
          apiFetch,
          sessionId,
          runId: run.id,
          agentMsgId,
          agentName: conversationAgentName,
          ctrl,
          liveRunIdRef,
          streamIntoAgentBubble,
          rehydrateSession,
          updateMessages,
        });
      } catch {
        // Reconnect is best-effort; normal hydration still shows the final
        // persisted transcript once the background run completes.
      } finally {
        // Strip the placeholder on every exit path that didn't replace
        // it with a real bubble — polling timeout, abort during poll,
        // /api/chat/runs/<id>/stream HTTP error, anything. Otherwise
        // the "agent is thinking" indicator would persist forever for
        // threads where no run materialized.
        if (placeholderInserted) {
          updateMessages((messages) =>
            messages.filter((m) => m.id !== placeholderId),
          );
        }
        // Only this attempt's own handle. Most attempts end here WITHOUT one —
        // they found a send already streaming, or no run at all — and the
        // unconditional unregister this used to be wiped the handle that
        // send had published: Stop then only flipped the UI, and the
        // composer's "Send now" preempt stopped nothing (the runs list
        // rebuilds each conversation's `agents` array on every refresh,
        // which re-runs this effect on idle threads, so the window was
        // open far more often than "just after mount").
        if (cancelReconnect) unregisterStream(conversation.id, cancelReconnect);
        if (attachedRunId) markStopBlocked(attachedRunId, false);
        // An aborted attempt was superseded by a newer one (or the thread was
        // left); only the attempt that ran to its end gets to say "settled".
        if (!ctrl.signal.aborted) setReconnectSettled(true);
        if (mountReconnectPendingRef.current === ctrl) {
          mountReconnectPendingRef.current = null;
          // A run that appeared after this attempt stopped looking, and whose
          // broadcast landed while the thread-sync check stood aside, would
          // otherwise wait for the next one.
          if (!ctrl.signal.aborted) pollThreadRef.current?.();
        }
      }
    })();
    return () => {
      ctrl.abort();
      // Allow a re-attempt if the user navigates away from this thread and
      // comes back — without this, the per-session attempt set would keep
      // the second visit from reconnecting at all. The dependency-array
      // change to `conversation.id` is what triggers this cleanup, so
      // clearing the entry here is exactly the boundary we want.
      attemptedSessions.delete(sessionId);
    };
  }, [
    apiFetch,
    conversationAgentName,
    conversation.id,
    conversation.isOwner,
    conversation.persisted,
    markStopBlocked,
    registerStream,
    rehydrateSession,
    streamIntoAgentBubble,
    unregisterStream,
    updateMessages,
  ]);

  // Either participant can send, and the owner may send from another device,
  // so every saved thread watches for runs it didn't start: its live topic
  // (`chat:<id>`, see src/lib/chat/thread-live.ts) announces each change, and
  // the check below re-reads the runs and transcript — attaching to a run
  // that's going, refreshing history when one starts or ends. Polling is the
  // fallback: while a run waits to be attached, while the topic is down (or
  // just after a wake), and as a slow safety net. Shared threads without a
  // topic poll as they always have; a thread only its owner sees then waits
  // for a wake.
  const syncSharedThread = shouldSyncSharedThread(conversation);
  const syncOnWake = shouldSyncThreadOnWake(conversation);
  // The latest check, for the effect below that re-checks when this tab's
  // own stream ends (a follow-up run may be waiting behind it).
  React.useEffect(() => {
    if (!syncOnWake) return;
    const sessionId = conversation.id;
    let stopped = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let attachCtrl: AbortController | null = null;
    let cancelAttach: (() => void) | null = null;
    const pollCtrl = new AbortController();
    let topicJoined = false;
    let distrustTopicUntil = 0;
    let awaitingAttach = false;
    let sawActiveRun = false;
    let failedAttaches = 0;

    const isStreaming = () =>
      streamingConversationIdsRef.current.has(sessionId) ||
      liveRunIdRef.current !== null ||
      activeChatAbortRef.current !== null ||
      // The mount reconnect is still on it: let it attach, never both.
      mountReconnectPendingRef.current !== null;

    // Never pushes back a check already due sooner; a check that runs
    // reschedules from scratch.
    let pollDueAt = Infinity;
    const schedule = (delayMs: number | null) => {
      if (stopped || delayMs === null) return;
      const dueAt = Date.now() + delayMs;
      if (pollTimer && pollDueAt <= dueAt) return;
      if (pollTimer) clearTimeout(pollTimer);
      pollDueAt = dueAt;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void poll();
      }, delayMs);
    };
    const scheduleNext = () =>
      schedule(
        nextThreadPollMs({
          shared: syncSharedThread,
          live: topicJoined && Date.now() >= distrustTopicUntil,
          awaitingAttach,
        }),
      );

    const attach = async (run: { id: string; status: string; can_cancel?: boolean }) => {
      const ctrl = new AbortController();
      attachCtrl = ctrl;
      const startedAt = Date.now();
      let streamed = false;
      const agentMsgId = `agent_reconnect_${run.id}`;
      // Whatever this view still shows of the run stays until the attach
      // swaps the server's catch-up in for it (`swapInRunCatchUp`).
      // Register so the "agent is working" indicator shows and the mount
      // reconnect / a second poll won't double-attach. Whether Stop may also
      // END the run is the server's call (`can_cancel`: the thread owner, or
      // whoever started the run). A run this person may only watch greys Stop
      // out and detaches locally. A server that doesn't say (deploy skew)
      // gets the old owner-only rule.
      const canCancel = run.can_cancel ?? conversation.isOwner !== false;
      if (!canCancel) markStopBlocked(run.id, true);
      const cancel = () => {
        if (canCancel) {
          void apiFetch(`/api/chat/runs/${encodeURIComponent(run.id)}`, {
            method: "DELETE",
          }).catch(() => undefined);
        }
        ctrl.abort();
      };
      cancelAttach = cancel;
      registerStream(sessionId, cancel);
      try {
        streamed = await attachRunStream({
          apiFetch,
          sessionId,
          runId: run.id,
          agentMsgId,
          agentName: conversationAgentName,
          ctrl,
          liveRunIdRef,
          streamIntoAgentBubble,
          rehydrateSession,
          updateMessages,
        });
      } catch {
        // Best-effort; the final transcript still hydrates when the run ends.
      } finally {
        unregisterStream(sessionId, cancel);
        if (cancelAttach === cancel) cancelAttach = null;
        markStopBlocked(run.id, false);
        if (!ctrl.signal.aborted) {
          // A follow-up run may already be going (a member sent while this
          // one streamed), or the attach came too early — the run row exists
          // a moment before its runtime run. Look again soon; an attach that
          // keeps failing backs off instead of hammering.
          const failed = !streamed || Date.now() - startedAt < ATTACH_FAILED_UNDER_MS;
          failedAttaches = failed ? failedAttaches + 1 : 0;
          awaitingAttach = true;
          schedule(
            failed
              ? Math.min(ATTACH_END_RECHECK_MS * 2 ** failedAttaches, 30_000)
              : ATTACH_END_RECHECK_MS,
          );
        }
      }
    };

    const sync = createThreadSync({
      fetchActivity: async () => {
        const res = await apiFetch(
          `/api/chat/sessions/${encodeURIComponent(sessionId)}/runs`,
          { cache: "no-store", signal: pollCtrl.signal },
        );
        const body = res.ok
          ? ((await res.json()) as { runs?: { id: string; status: string }[]; revision?: string | null })
          : null;
        if (body) sawActiveRun = Boolean(body.runs?.length);
        return body;
      },
      isStreaming,
      hasLocalRun: (runId) =>
        liveRunIdRef.current === runId || completedRunIdsRef.current.has(runId),
      rehydrate: () => rehydrateSession(sessionId),
      attach,
      // The transcript was just loaded with the thread; the first check (the
      // topic joining) only needs to note where things stand.
      freshForMs: 10_000,
    });
    const poll = async () => {
      if (stopped) return;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      try {
        if (document.visibilityState === "visible") await sync.poll();
      } catch {
        // Best-effort poll; try again next tick.
      }
      if (stopped) return;
      awaitingAttach = sawActiveRun && !isStreaming();
      scheduleNext();
    };
    pollThreadRef.current = () => void poll();

    const stopTopic = watchChatThread(sessionId, {
      // A run started, became attachable, or changed status: re-read now.
      onChange: () => void poll(),
      onJoined: (joined) => {
        topicJoined = joined;
        // Joined (or rejoined after a drop): catch up on whatever happened
        // while it wasn't. Refused or dropped: fall back to the timer.
        if (joined) void poll();
        else scheduleNext();
      },
    });
    // Back to the tab, out of sleep, or back online: background tabs get
    // their timers throttled and a sleeping Mac runs none, so check now
    // instead of waiting out the (stretched, or absent) interval. After a real
    // absence the topic's socket may be dead without knowing it yet, so poll
    // as if it were down until it has had time to notice and rejoin.
    const stopWake = onConnectionWake((wake) => {
      if (stopped) return;
      if (wake.reason !== "visible" || wake.awayMs >= WAKE_DISTRUST_AFTER_AWAY_MS) {
        distrustTopicUntil = Date.now() + LIVE_TOPIC_DISTRUST_AFTER_WAKE_MS;
      }
      void poll();
    });
    scheduleNext();
    return () => {
      stopped = true;
      pollThreadRef.current = null;
      sync.stop();
      pollCtrl.abort();
      stopTopic();
      stopWake();
      if (pollTimer) clearTimeout(pollTimer);
      attachCtrl?.abort();
      if (cancelAttach) unregisterStream(sessionId, cancelAttach);
    };
  }, [
    apiFetch,
    conversationAgentName,
    conversation.id,
    conversation.isOwner,
    syncSharedThread,
    syncOnWake,
    markStopBlocked,
    registerStream,
    rehydrateSession,
    streamIntoAgentBubble,
    unregisterStream,
    updateMessages,
  ]);

  // The follow-up may already have finished by the time the sidebar sees its
  // watch clear. Read this thread's run revision even without a live topic.
  const awaitingProcess = Boolean(waitingSessions?.[conversation.id]);
  const previousWait = React.useRef<{ id: string; waiting: boolean } | null>(null);
  React.useEffect(() => {
    const previous = previousWait.current;
    previousWait.current = { id: conversation.id, waiting: awaitingProcess };
    if (previous?.id === conversation.id && previous.waiting !== awaitingProcess) {
      pollThreadRef.current?.();
    }
  }, [awaitingProcess, conversation.id]);

  // This tab's own stream for the thread just ended (a send, the mount
  // reconnect): a run another member queued behind it may be going already,
  // and no broadcast will say so again. Look once.
  const streamingHere = streamingConversationIds.has(conversation.id);
  const wasStreamingHereRef = React.useRef(streamingHere);
  React.useEffect(() => {
    const ended = wasStreamingHereRef.current && !streamingHere;
    wasStreamingHereRef.current = streamingHere;
    if (!ended) return;
    const timer = setTimeout(() => pollThreadRef.current?.(), ATTACH_END_RECHECK_MS);
    return () => clearTimeout(timer);
  }, [streamingHere]);

  // Handed to `CopilotApprovalToolCard` via `ApprovalStreamContext`.
  // For persisted sessions the runtime's background run already tees each
  // approve-tool-call continuation into the durable NDJSON log; the initial
  // send stream and/or runs reconnect replay those deltas. Painting the same
  // SSE again in a fresh `*_a_resumed` bubble duplicates assistant prose.
  const handleApprovalStream = React.useCallback(
    async (stream: ReadableStream<Uint8Array>) => {
      if (conversation.persisted) {
        await drainApprovalStream(stream);
        return;
      }
      const time = nowTime();
      const newAgentMsgId = `m_${Date.now()}_a_resumed`;
      const agentName = conversation.agents[0] ?? "Agent";
      setConversations((prev) =>
        prev.map((c) =>
          c.id !== conversation.id
            ? c
            : {
                ...c,
                messages: [
                  ...c.messages,
                  {
                    id: newAgentMsgId,
                    author: agentName,
                    role: "agent" as const,
                    time,
                    body: "",
                    status: "streaming" as const,
                  },
                ],
              },
        ),
      );
      await streamIntoAgentBubble(stream, newAgentMsgId);
    },
    [
      conversation.agents,
      conversation.id,
      conversation.persisted,
      setConversations,
      streamIntoAgentBubble,
    ],
  );

  // The runtime conversation is the only one wired to the WS. Other
  // (seed/demo) conversations keep their old optimistic-only behaviour
  // — they don't actually round-trip anywhere.
  /**
   * Stop whatever this thread has in flight. Normally the registered handle
   * does it (DELETE the durable run, mark the bubble stopped, abort the
   * viewer). If none is on file while this view still knows a live run —
   * the handle got wiped, or was never published — fall back to the run id
   * itself: a run the UI shows as stopped while it keeps running (and keeps
   * billing) is the worst outcome, so a possibly redundant DELETE is cheap.
   * The one run never DELETEd is the one the server already said is not this
   * person's to stop (`stopBlockedRunIdRef`); that Stop only detaches.
   */
  const stopActiveRun = React.useCallback(() => {
    if (cancelStream(conversation.id)) return;
    const runId = liveRunIdRef.current;
    if (runId && stopBlockedRunIdRef.current !== runId) {
      void apiFetch(`/api/chat/runs/${encodeURIComponent(runId)}`, {
        method: "DELETE",
      }).catch(() => undefined);
    }
    const agentMsgId = activeAgentMsgIdRef.current;
    if (agentMsgId) {
      updateMessages((messages) =>
        messages.map((m) =>
          m.id === agentMsgId && m.status === "streaming"
            ? {
                ...m,
                body: m.body.trim().length > 0 ? m.body : "Stopped.",
                status: "cancelled" as const,
              }
            : m,
        ),
      );
    }
    activeChatAbortRef.current?.abort();
  }, [apiFetch, cancelStream, conversation.id, updateMessages]);

  const onSend = React.useCallback(
    async (
      overrideContent?: string,
      readyAttachments?: ChatMessageAttachment[],
      sendOpts?: ChatCardSendOptions & { fromComposer?: boolean },
    ) => {
      // Single choke point for every send path (composer, auto-send of a
      // seeded `?q=` prompt, tool cards answering through the chat context):
      // a thread the caller has no grant on can only 403, so refuse here
      // rather than paint an optimistic bubble and then an error card.
      if (accessDenied) return;
      const typed = (overrideContent ?? draft).trim();
      // Composer sends fold in the pinned command / expand a typed one; the
      // resulting `<command>` tags are SENT as-is, because the tag name is
      // what tells the agent which command this is.
      const fromComposer = sendOpts?.fromComposer === true;
      const attachments = readyAttachments ?? [];
      const trimmed = fromComposer ? composeMessage(typed, attachments) : typed;
      if (!trimmed && attachments.length === 0) return;
      // Preempt any in-flight durable run (composer stop or a prior turn still
      // streaming on the agent computer) before starting a new send.
      if (pending || streamingConversationIds.has(conversation.id)) {
        stopActiveRun();
      }
      // Title/preview should reflect either the user's text or — when they
      // sent files only — the first filename, so the sidebar doesn't show
      // an empty preview row. A command's canned prompt collapses back to
      // `/command` here so it can't bury the user's own words in the row.
      const previewText =
        collapseTemplateBlocks(trimmed, TEMPLATE_BLOCK_TAGS) || attachments
              .map((a) => a.filename)
              .filter((s) => s.length > 0)
              .join(", ");

    if (!isRuntimeConversation) {
      // Decorative seed conversations — append the user's message
      // and stop. Sending into them through the WS would just
      // confuse the runtime since they aren't bound to the agent.
      const time = nowTime();
      const userMsgId = `m_${Date.now()}_u`;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conversation.id
            ? {
                ...c,
                preview: previewText.slice(0, 80),
                updatedAt: "now",
                messages: [
                  ...c.messages,
                  {
                    id: userMsgId,
                    author: "You",
                    role: "human",
                    time,
                    body: trimmed,
                    attachments: attachments.length > 0 ? attachments : undefined,
                  },
                ],
              }
            : c,
        ),
      );
      if (!sendOpts?.keepDraft) setDraft("");
      // The pinned command left with this message.
      if (fromComposer) clearAttachedCommand();
      return;
    }

    const time = nowTime();
    const turnStartedAt = Date.now();
    const turnStartedAtIso = new Date(turnStartedAt).toISOString();
    const userMsgId = `m_${turnStartedAt}_u`;
    const agentMsgId = `m_${turnStartedAt}_a`;
    const runId =
      typeof globalThis.crypto?.randomUUID === "function"
        ? globalThis.crypto.randomUUID()
        : `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    activeAgentMsgIdRef.current = agentMsgId;

    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== conversation.id) return c;
        // Promote the placeholder title ("New chat" / "New chat N") to the
        // user's first message, matching what the server stamps on
        // chat_sessions.title. Once the user has set a real title we
        // leave it alone.
        const isPlaceholderTitle = /^New chat( \d+)?$/.test(c.title);
        return {
          ...c,
          title: isPlaceholderTitle ? previewText.slice(0, 80) : c.title,
          preview: previewText.slice(0, 80),
          updatedAt: "now",
          messages: [
            ...c.messages,
            {
              id: userMsgId,
              author: "You",
              role: "human",
              time,
              createdAt: turnStartedAtIso,
              senderIsOwner: c.isOwner !== false,
              senderLabel: c.isOwner === false ? (viewerProfile?.name ?? null) : null,
              senderAvatarUrl: c.isOwner === false ? (viewerProfile?.avatarUrl ?? null) : null,
              body: trimmed,
              attachments: attachments.length > 0 ? attachments : undefined,
            },
            {
              id: agentMsgId,
              author: c.agents[0] ?? "Agent",
              role: "agent",
              time,
              createdAt: new Date(turnStartedAt + 1).toISOString(),
              body: "",
              status: "streaming",
              runId,
            },
          ],
        };
      }),
    );
    if (!sendOpts?.keepDraft) setDraft("");
    // The pinned command left with this message.
    if (fromComposer) clearAttachedCommand();
    setPending(true);

    const abortController = new AbortController();
    activeChatAbortRef.current = abortController;
    let controlRunId: string | null = null;
    const markAgentMessageCancelled = () => {
      updateMessages((messages) =>
        messages.map((m) =>
          m.id === agentMsgId && m.status === "streaming"
            ? {
                ...m,
                body: m.body.trim().length > 0 ? m.body : "Stopped.",
                status: "cancelled" as const,
              }
            : m.id.startsWith(`${agentMsgId}_tool_`) && m.toolCall?.status === "running"
              ? {
                  ...m,
                  toolCall: {
                    ...m.toolCall,
                    status: "err" as const,
                    error: "Stopped.",
                  },
                }
            : m,
        ),
      );
    };
    // Publish the cancel handle so the sidebar can stop the durable run even
    // when the user is viewing a different thread. Before the server returns a
    // run id this falls back to aborting the viewer request.
    const cancelSend = () => {
      if (controlRunId) {
        void apiFetch(`/api/chat/runs/${encodeURIComponent(controlRunId)}`, {
          method: "DELETE",
        }).catch(() => undefined);
      }
      markAgentMessageCancelled();
      abortController.abort();
    };
    registerStream(conversation.id, cancelSend);
    const clearActiveStreamState = () => {
      if (activeChatAbortRef.current !== abortController) return;
      setPending(false);
      liveRunIdRef.current = null;
      activeAgentMsgIdRef.current = null;
      activeChatAbortRef.current = null;
      unregisterStream(conversation.id, cancelSend);
    };

    // Seed the first send of a delegation thread with the URL-derived
    // payload. The server persists this on chat_sessions.delegation, so
    // every later turn keeps the same delegation context without the
    // client having to resend it — and the server also grows the
    // `target_agent_slugs` list from any @<slug> tokens the user types
    // mid-thread. Nulling the ref here keeps subsequent client sends
    // small; the server is the source of truth for thread state.
    const delegationForRequest = pendingDelegationRef.current;
    pendingDelegationRef.current = null;
    const wasPersistedBeforeSend = conversation.persisted ?? false;
    try {
      const res = await apiFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortController.signal,
        body: JSON.stringify({
          content: trimmed,
          // The conversation's id IS the chat_sessions.id (client-minted
          // UUIDv4). The server probes for this id and treats a missing
          // row as the first send, an owned row as a follow-up, and a
          // foreign row as 403. There is no more X-Session-Id handoff.
          sessionId: conversation.id,
          agentId: conversation.runtimeAgentSlug,
          // Drive object ids only — the server re-resolves filenames /
          // mimetypes / signed URLs from drive_objects on every send so a
          // tampered client can't smuggle external URLs into the agent
          // context.
          attachments: attachments.map((a) => ({
            driveObjectId: a.driveObjectId,
          })),
          // Delegation seed for the first send of a thread started from
          // the workflow-delegation page (`/chat/train-agent`). The
          // server validates and persists it on chat_sessions.delegation
          // and replays it (plus any @<slug> tokens it parses out of
          // future messages) on every subsequent turn.
          delegation: delegationForRequest ?? undefined,
          // Card answers name the question they answered so the server's
          // supersede sweep skips that row (see ask-user-card.tsx).
          answeredQuestionId: sendOpts?.answeredQuestionId,
          // The composer's pick for the coding CLI this agent drives.
          codingCli: codingCli.requestRef.current,
          // The voice picked beside Send, for an agent that voices scripts.
          voice: voicePick.requestRef.current,
        }),
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        // Throw a structured `SendFailureError` carrying the HTTP status and
        // any JSON body the server returned. The catch block below uses
        // these fields to produce a friendly heading + technical detail
        // for the error card, instead of dumping the raw response body
        // (which is often a JSON blob like
        //   {"error":"failed to prepare runtime memory thread",...}
        // ) directly into the chat.
        throw new SendFailureError(res.status, text);
      }
      controlRunId = res.headers.get("X-Background-Run-Id");
      if (controlRunId) {
        const runIdForMessage = controlRunId;
        liveRunIdRef.current = runIdForMessage;
        updateMessages((messages) =>
          messages.map((m) =>
            m.id === agentMsgId ? { ...m, runId: runIdForMessage } : m,
          ),
        );
      }
      // First send for this thread succeeded — the server has now
      // created (or, on race, joined) the chat_sessions row keyed by
      // conversation.id. Mark the row `persisted` so the hydration
      // hook, runs-reconnect effect, pin/delete handlers, and Pinned
      // sidebar all see it as a real session. We pre-mark the session
      // "hydrated" so we don't immediately re-fetch and visually swap
      // optimistic message ids for persisted ones — that normalization
      // happens lazily on the next refresh/deep link.
      if (!wasPersistedBeforeSend) {
        markSessionHydrated(conversation.id);
        onMarkPersisted(conversation.id);
      }
      if (attachments.length > 0) {
        scheduleWorkspaceRefreshForAttachments();
      }
      const durableRunId = controlRunId;
      await streamIntoAgentBubble(
        res.body,
        agentMsgId,
        abortController.signal,
        // With a durable run id we can survive connection drops mid-answer:
        // resume from the run's event log instead of losing the rest of the
        // turn (or freezing it) the way a bare pass-through stream would —
        // jumping to the reply as it stands when the viewer comes back.
        durableRunId
          ? {
              runId: durableRunId,
              reconnect: createRunStreamReconnect({
                apiFetch,
                sessionId: conversation.id,
                runId: durableRunId,
                signal: abortController.signal,
                catchUp: (signal) =>
                  fetchRunSnapshot({
                    apiFetch,
                    runId: durableRunId,
                    agentName: conversationAgentName,
                    signal,
                  }),
              }),
              stallTimeoutMs: RUN_STREAM_STALL_TIMEOUT_MS,
            }
          : undefined,
      );
      if (abortController.signal.aborted) {
        if (!controlRunId) markAgentMessageCancelled();
        clearActiveStreamState();
        return;
      }
      clearActiveStreamState();
      // How long the turn took, for its folded activity. Hydration reads the
      // same span off the run row, but this view keeps its optimistic rows
      // until the next one, so the send that watched the run stamps it.
      const runDurationMs = Date.now() - turnStartedAt;
      updateMessages((messages) =>
        messages.map((m) => (m.id === userMsgId ? { ...m, runDurationMs } : m)),
      );
    } catch (err) {
      if (abortController.signal.aborted || (err as { name?: string } | null)?.name === "AbortError") {
        if (!controlRunId) markAgentMessageCancelled();
        clearActiveStreamState();
        return;
      }
      setPending(false);
      liveRunIdRef.current = null;
      activeAgentMsgIdRef.current = null;
      activeChatAbortRef.current = null;
      unregisterStream(conversation.id, cancelSend);
      // Capture retry state BEFORE we synthesize the error bubble so the
      // "Retry send" button on the card can replay the exact same payload
      // (including the delegation seed that was nulled out earlier in
      // this function — we put it back on `pendingDelegationRef` inside
      // `handleRetrySend`).
      lastFailedSendRef.current.set(agentMsgId, {
        content: trimmed,
        attachments,
        delegation: delegationForRequest,
      });
      const payload = buildSendErrorPayload(err);
      updateMessages((messages) =>
        messages
          .filter((m) => m.id !== agentMsgId)
          .concat([
            {
              id: agentMsgId,
              author: "system",
              role: "system",
              time,
              body: composeSendErrorBody(payload),
              status: "error",
            },
          ]),
      );
    }
  }, [
    accessDenied,
    apiFetch,
    conversation.id,
    conversation.persisted,
    conversation.runtimeAgentSlug,
    conversationAgentName,
    clearAttachedCommand,
    composeMessage,
    draft,
    setDraft,
    isRuntimeConversation,
    markSessionHydrated,
    onMarkPersisted,
    stopActiveRun,
    pending,
    registerStream,
    setConversations,
    streamIntoAgentBubble,
    streamingConversationIds,
    unregisterStream,
    updateMessages,
    viewerProfile,
  ]);

  // Card-initiated user turns (the ask_user answer) ride the exact composer
  // send path — optimistic bubble, durable run, reconnect — via context.
  const sendUserMessage = React.useCallback(
    async (text: string, opts?: ChatCardSendOptions) => {
      await onSend(text, [], opts);
    },
    [onSend],
  );

  const handleRetrySend = React.useCallback(
    (messageId: string) => {
      const saved = lastFailedSendRef.current.get(messageId);
      if (!saved) return;
      lastFailedSendRef.current.delete(messageId);
      // Restore the delegation seed so the retry carries the same
      // @<slug> targets the original send had. `onSend` will null this
      // back out before issuing the request.
      if (saved.delegation) {
        pendingDelegationRef.current = saved.delegation;
      }
      // Drop the error bubble before re-sending so the conversation
      // looks like a fresh attempt instead of "error → new user msg".
      updateMessages((messages) => messages.filter((m) => m.id !== messageId));
      void onSend(saved.content, saved.attachments);
    },
    [onSend, updateMessages],
  );

  const sendErrorCtx = React.useMemo<ChatSendErrorContextValue>(
    () => ({
      canRetry: (messageId) => lastFailedSendRef.current.has(messageId),
      retry: handleRetrySend,
    }),
    [handleRetrySend],
  );

  // The retry button on a failed run's error card. Nothing while a run is
  // going (a send would stop it) or on a thread this person can't send to;
  // a channel thread is answered on its platform, not from here.
  const canRetryRun = !isRunning && !accessDenied && !channelPlatform;
  const runRetryCtx = React.useMemo<ChatRunRetryContextValue>(
    () => ({
      planFor: (messageId) => (canRetryRun ? runRetryPlan(conversation.messages, messageId) : null),
      retry: (messageId) => {
        const plan = canRetryRun ? runRetryPlan(conversation.messages, messageId) : null;
        if (!plan) return;
        // Whatever is typed in the composer is the person's next message.
        if (plan.kind === "retry") void onSend(plan.content, plan.attachments, { keepDraft: true });
        else void onSend(t("Please continue from where you stopped."), [], { keepDraft: true });
      },
    }),
    [canRetryRun, conversation.messages, onSend, t],
  );

  // "Fork from this reply" under each finished reply; null where this chat
  // can't be forked (not saved yet, not this person's, a channel's).
  const forkCtx = useChatFork(conversation);

  React.useEffect(() => {
    const seeded = autoSendPromptRef.current.trim();
    const seededAttachments = autoSendAttachmentsRef.current;
    if ((!seeded && seededAttachments.length === 0) || autoSendStartedRef.current) return;
    // Auto-send only fires for fresh local threads (server has no row yet
    // AND no messages have streamed in). Once `persisted` flips true via
    // onMarkPersisted, future re-mounts must not re-send the seeded prompt.
    if (conversation.persisted || conversation.messages.length > 0) return;
    autoSendStartedRef.current = true;
    autoSendAttachmentsRef.current = [];
    setConversations((prev) =>
      prev.map((item) =>
        item.id === conversation.id
          ? { ...item, pendingAttachments: undefined }
          : item,
      ),
    );
    void onSend(seeded, seededAttachments);
  }, [
    conversation.id,
    conversation.messages.length,
    conversation.persisted,
    onSend,
    setConversations,
  ]);

  const onCancel = React.useCallback(() => {
    // The registered handle DELETEs the durable background run, marks the
    // streaming bubble stopped, and aborts the local /api/chat SSE viewer.
    stopActiveRun();
    setPending(false);
    setCancelGeneration((generation) => generation + 1);
  }, [stopActiveRun]);

  const onReconnectRetry = React.useCallback(() => {
    setProxyState("idle");
  }, []);

  /**
   * The composer's send path: drain the staged attachments and hand the
   * draft to `onSend` marked as a composer send (the only kind that folds
   * in a pinned command / expands a typed one). Reached through
   * `submitComposerRef` so the composer hook can be created before `onSend`
   * exists.
   */
  submitComposerRef.current = (value: string) => {
    if (channelPlatform) return;
    if (hasUploadingAttachment) return;
    const attachments = composer.consumeReadyAttachments();
    if (attachments === null) return;
    void onSend(value, attachments, {
      fromComposer: true,
    });
  };
  cancelRef.current = onCancel;
  // A connect chip's canned ask goes into THIS thread as a plain user turn —
  // no attachments, no pinned-command folding.
  askConnectRef.current = (prompt: string) => {
    if (channelPlatform) return;
    void onSend(prompt, []);
  };
  // ⌘-Enter / "Send next" while a reply streams: compose the message exactly
  // as a send would (pinned command, `@agent` dispatch) and park it, files
  // and all. The composer clears the way it does on a send — from the user's
  // side the message is on its way, just not yet.
  queueComposerRef.current = (value: string) => {
    if (channelPlatform || accessDenied || hasUploadingAttachment) return;
    const typed = value.trim();
    const attachments = composer.consumeReadyAttachments();
    if (attachments === null) return;
    const content = composeMessage(typed, attachments);
    if (content.trim().length === 0 && attachments.length === 0) return;
    queue.enqueue({
      content,
      typed,
      commandId: composer.attachedCommandId,
      attachments,
    });
    setDraft("");
    clearAttachedCommand();
  };
  // Steers whose request is still on its way to the agent computer, by queue
  // entry. Until the answer lands nobody knows whether the message was taken,
  // so the flush below leaves such an entry alone.
  const steerRequestsRef = React.useRef<Set<string>>(new Set());
  const patchQueued = queue.patch;
  const removeQueuedEntry = queue.remove;
  /**
   * Ask the agent computer to hand `content` to the running reply. The entry
   * is already above the composer, marked as on its way. A yes gives it the
   * id the message is stored under, and the run's stream settles it from
   * there (`steerOutcomes`). Anything else takes the mark off: it is then an
   * ordinary queued message and goes out when the reply ends. A steer that
   * cannot be delivered is never an error to show.
   */
  const requestSteer = React.useCallback(
    async (entryId: string, runId: string, content: string) => {
      steerRequestsRef.current.add(entryId);
      let result: SteerResponse = { delivered: false, reason: "not_running" };
      try {
        const res = await apiFetch(`/api/chat/runs/${encodeURIComponent(runId)}/steer`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content }),
        });
        if (res.ok) {
          const body = (await res.json()) as Partial<SteerResponse>;
          if (body.delivered === true && typeof body.signalId === "string") {
            result = { delivered: true, signalId: body.signalId };
          } else if (body.delivered === false && body.reason) {
            result = { delivered: false, reason: body.reason };
          }
        }
      } catch {
        // Offline, or the request died: the message waits its turn instead.
      }
      steerRequestsRef.current.delete(entryId);
      if (result.delivered) {
        const { signalId } = result;
        patchQueued(entryId, (entry) => ({ ...entry, steer: { runId, signalId } }));
        return;
      }
      if (result.reason === "not_yours") setSteerBlock("run");
      if (result.reason === "unsupported") {
        // An agent computer from before steering. Steer there is what it is
        // for a message with files: stop the reply and send this one. Done
        // here for the press that found out, so it is not a press wasted.
        setSteerBlock("computer");
        const entry = removeQueuedEntry(entryId);
        if (entry) void onSend(entry.content, entry.attachments, { keepDraft: true });
        return;
      }
      patchQueued(entryId, withoutSteer);
    },
    [apiFetch, onSend, patchQueued, removeQueuedEntry],
  );
  // The steer keys (the send shortcut plus one more key, or ⌘ / Ctrl + click
  // on Send next): compose the message as a send would and put it above the
  // composer as on its way into the reply, skipping the queue. Words only: a turn's files are staged when it starts, so a
  // draft with any goes out as its own turn. And only once this view knows
  // which run it is talking to, which in the first moments of a send it does
  // not yet. Either way the message is not lost: it queues.
  steerComposerRef.current = (value: string) => {
    if (channelPlatform || accessDenied || hasUploadingAttachment) return;
    const typed = value.trim();
    const attachments = composer.consumeReadyAttachments();
    if (attachments === null) return;
    const content = composeMessage(typed, attachments);
    if (content.trim().length === 0 && attachments.length === 0) return;
    const runId = attachments.length === 0 ? liveRunIdRef.current : null;
    const entry = queue.enqueue({
      content,
      typed,
      commandId: composer.attachedCommandId,
      attachments,
      ...(runId ? { steer: { runId, signalId: null } } : {}),
    });
    setDraft("");
    clearAttachedCommand();
    if (runId) void requestSteer(entry.id, runId, content);
  };
  // What the stream said about each steered entry: read means it is in the
  // transcript now, where the agent read it, so the entry is done; given back
  // unread means it waits its turn like any queued message.
  React.useEffect(() => {
    for (const entry of queue.entries) {
      const signalId = entry.steer?.signalId;
      if (!signalId) continue;
      const outcome = steerOutcomes.get(signalId);
      if (outcome === "read") queue.remove(entry.id);
      else if (outcome === "withdrawn") queue.patch(entry.id, withoutSteer);
    }
  }, [queue, steerOutcomes]);
  // What a queued message can do ahead of its turn right now.
  const queuedAheadNow = queuedAhead({
    isRunning,
    canStop: !stopBlocked,
    canSteer: steerBlock === null,
  });
  // A queued row's button. Steer: into the reply in progress, when it can
  // take the message (words only, a reply this person started). Where it
  // cannot, Steer does what `onSend` already does: stop the reply in flight
  // and send. With no reply running the button is Send now, the same call.
  // `keepDraft`: this message never touched the composer.
  const sendQueuedNow = React.useCallback(
    (id: string) => {
      const pending = queue.entries.find((entry) => entry.id === id);
      if (!pending || pending.steer) return;
      const action = queuedRowAction(queuedAheadNow, pending);
      if (action === "none") return;
      const runId = action === "steer" ? liveRunIdRef.current : null;
      if (runId) {
        queue.patch(id, (entry) => ({ ...entry, steer: { runId, signalId: null } }));
        void requestSteer(id, runId, pending.content);
        return;
      }
      const entry = queue.remove(id);
      if (!entry) return;
      void onSend(entry.content, entry.attachments, { keepDraft: true });
    },
    [onSend, queue, queuedAheadNow, requestSteer],
  );
  // "Edit": back into the composer as it was — the words, the pinned
  // command, the files — ahead of anything typed there since.
  const editQueued = React.useCallback(
    (id: string) => {
      const pending = queue.entries.find((entry) => entry.id === id);
      // A message on its way into the reply is no longer the sender's to edit.
      if (!pending || pending.steer || !attachmentsApi.canStage(pending.attachments)) return;
      const entry = queue.remove(id);
      if (!entry) return;
      if (entry.typed.length > 0) {
        setDraft((current) =>
          current.trim().length > 0 ? `${entry.typed}\n\n${current}` : entry.typed,
        );
      }
      composer.restoreRepository(messageCodingRepository(entry.content));
      if (entry.commandId) attachCommand(entry.commandId);
      for (const attachment of entry.attachments) stageAttachment(attachment);
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
    [attachCommand, attachmentsApi, composer.restoreRepository, queue, setDraft, stageAttachment, textareaRef],
  );
  const removeQueued = React.useCallback(
    (id: string) => {
      if (queue.entries.find((entry) => entry.id === id)?.steer) return;
      queue.remove(id);
    },
    [queue],
  );
  const queueContextValue = React.useMemo<ComposerQueueContextValue>(
    () => ({
      entries: queue.entries,
      ahead: queuedAheadNow,
      onSendNow: sendQueuedNow,
      onEdit: editQueued,
      onRemove: removeQueued,
    }),
    [editQueued, queue.entries, queuedAheadNow, removeQueued, sendQueuedNow],
  );
  // The flush: the moment the thread is idle the oldest queued message goes
  // out, and its own send keeps `isRunning` up until the next may follow.
  // Idle means the reconnect attempt has settled (a thread can look idle for
  // its first seconds after mount while a reply is in fact mid-flight) and
  // nothing is waiting on the user — an unanswered ask_user card holds the
  // queue rather than answering the agent's question with an unrelated
  // message. The runtime serializes runs per thread regardless, so a flush
  // that races a reply the client hasn't noticed yet still lands in order.
  const flushedQueueIdsRef = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    if (queue.entries.length === 0) return;
    if (!reconnectSettled || isRunning || accessDenied || channelPlatform) return;
    if (awaitingQuestionAnswer && !composeDespiteQuestion) return;
    const next = queue.entries[0];
    if (next.steer) {
      // A steered message whose reply is over (or was, when this tab opened).
      // Its request is still out: the answer decides, and this runs again
      // when it lands.
      if (steerRequestsRef.current.has(next.id)) return;
      // The agent read it: it is in the transcript, nothing to send.
      if (steeredEntryInTranscript(next, conversation.messages)) {
        queue.remove(next.id);
        return;
      }
      // Not there. On a reload, wait for the saved transcript before
      // concluding that; then it never reached the agent and goes out as an
      // ordinary message on the next pass.
      if (showHydrationSkeleton) return;
      queue.patch(next.id, withoutSteer);
      return;
    }
    if (flushedQueueIdsRef.current.has(next.id)) return;
    flushedQueueIdsRef.current.add(next.id);
    queue.remove(next.id);
    void onSend(next.content, next.attachments, { keepDraft: true });
  }, [
    accessDenied,
    awaitingQuestionAnswer,
    channelPlatform,
    composeDespiteQuestion,
    conversation.messages,
    isRunning,
    onSend,
    queue,
    reconnectSettled,
    showHydrationSkeleton,
  ]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {isRuntimeConversation && proxyState !== "idle" ? (
        <div
          className={cn(
            "flex items-center gap-2 border-b px-4 py-1.5 text-[11px]",
            proxyState === "reconnecting"
              ? "bg-amber-500/10 text-amber-800 dark:text-amber-300"
              : "bg-rose-500/10 text-rose-800 dark:text-rose-300",
          )}
          role="status"
        >
          {proxyState === "reconnecting" ? (
            <>
              <CircleDashed className="size-3 animate-spin" />
              <span>Reconnecting to the agent computer…</span>
            </>
          ) : (
            <>
              <AlertTriangle className="size-3" />
              <span>Connection lost.</span>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-6 gap-1 px-2 text-[11px]"
                onClick={onReconnectRetry}
              >
                Retry
              </Button>
            </>
          )}
        </div>
      ) : null}

      <ApprovalStreamContext.Provider value={handleApprovalStream}>
      <ChatComposerContext.Provider value={sendUserMessage}>
      <AskUserSettledContext.Provider value={reportQuestionSettled}>
      <AskUserTailQuestionContext.Provider value={tailQuestionId}>
      <SiteApprovalTailContext.Provider value={tailSiteApprovalId}>
      <CopilotRunStateContext.Provider value={runState}>
      <ChatSendErrorContext.Provider value={sendErrorCtx}>
      <ChatRunRetryContext.Provider value={runRetryCtx}>
      <ChatForkContext.Provider value={forkCtx}>
      <CopilotKit
        runtimeUrl={copilotRuntimeUrl}
        headers={copilotHeaders}
        agent={safeAgentSlug}
        threadId={conversation.id}
        properties={{
          agentId: conversation.runtimeAgentSlug,
          sessionId: conversation.id,
        }}
        showDevConsole={false}
        enableInspector={false}
      >
        <AgentOsCopilotToolRenderers />
        <AgentOsComposerHost
          composer={composer}
          markupDisabled={Boolean(channelPlatform) || accessDenied}
          className="group/thread relative min-h-0 flex-1 overflow-hidden"
          onClickCapture={handleAttachmentChipClick}
          style={
            {
              "--agent-os-copilot-processing-label": JSON.stringify(processingLabel),
            } as React.CSSProperties
          }
        >
          {showComputerStarting ? (
            <AgentComputerStarting className="pointer-events-none absolute inset-x-0 top-0 bottom-36 z-10" />
          ) : null}
          {/* Find-in-thread. The trigger sits where the empty-thread profile
              toggle does (the two never coexist — one needs a transcript, the
              other needs an empty one) and stays faded until the pane is
              hovered, so it isn't a permanent chip over the newest message.
              Pointer-less devices get it outright, having no hover to give. */}
          {searchable && !searchOpen ? (
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              title={t("Search this conversation")}
              aria-label={t("Search this conversation")}
              onClick={openThreadSearch}
              className="absolute right-3 top-2 z-20 rounded-full bg-card/95 text-muted-foreground opacity-0 shadow-sm backdrop-blur transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/thread:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <SearchIcon className="size-4" />
            </Button>
          ) : null}
          {searchable && searchOpen ? (
            <ThreadSearchBar
              messages={copilotMessages}
              focusSignal={searchFocusSignal}
              onClose={() => setSearchOpen(false)}
            />
          ) : null}
          {/* Profile preview on an empty thread: the blank message area is
              dead space until the first send, so offer the agent's profile
              card there. Deliberately kept up while the transcript is still
              loading (deep links land here before the session index / message
              hydration resolve) — the floating pill below signals the load.
              Gone as soon as the thread has any message (or an optimistic
              send is in flight) — it never overlays a real conversation. */}
          {agentProfile && profileEmptyState ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-pressed={profileOpen}
                title={profileOpen ? t("Hide profile") : t("View profile")}
                onClick={() => setProfileOpen((o) => !o)}
                className="absolute right-4 top-3 z-20 size-8 rounded-full bg-card text-muted-foreground shadow-sm hover:text-foreground"
              >
                {profileOpen ? <X className="size-4" /> : <SquareUser className="size-4" />}
              </Button>
              {/* Kept mounted (not conditionally rendered) so open/close can
                  animate: it shrinks into / grows out of the toggle button in
                  the top-right corner (`origin-top-right`). Transform and
                  opacity run on SEPARATE timelines — the card stays fully solid
                  through most of the 500ms scale and only fades in the final
                  ~140ms (delay 360ms), i.e. once it's already shrunk to ~10%.
                  Opening fades back in quickly (200ms) as it grows. Collapsed
                  (`scale-0`) → the icon button is all that's left. `aria-hidden`
                  + `pointer-events-none` drop it from the a11y tree and
                  hit-testing while closed. */}
              <div
                aria-hidden={!profileOpen}
                // iPhone app open/close feel. Scale + opacity on separate
                // timelines via an inline `transition` shorthand (Tailwind's JIT
                // won't reliably emit a comma-containing arbitrary
                // `[transition:…]` class). NOTE: Tailwind v4 `scale-*` sets the
                // individual `scale` CSS property (not `transform`), so we
                // transition `scale` — transitioning `transform` animates nothing
                // here. `origin-top-right` makes it grow out of / collapse into
                // the toggle button like an app icon.
                //   Open  — `cubic-bezier(0.34,1.56,0.64,1)` overshoots slightly
                //           past 100% then settles (the iOS icon "pop"); opacity
                //           snaps in over 200ms.
                //   Close — `cubic-bezier(0.32,0.72,0,1)` is the iOS sheet spring:
                //           the card shrinks to 15% (`scale-[0.15]`) and lands in
                //           the icon; opacity holds solid, then that small card
                //           fades over the last 180ms (delay 340ms) — shrink,
                //           THEN fade, rather than scaling into an invisible point.
                style={{
                  transition: profileOpen
                    ? "scale 520ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 200ms ease-out"
                    : "scale 520ms cubic-bezier(0.32, 0.72, 0, 1), opacity 180ms ease-out 340ms",
                }}
                className={cn(
                  "absolute left-1/2 top-14 z-10 w-[calc(100%-2rem)] max-w-3xl origin-top-right -translate-x-1/2 overflow-y-auto rounded-xl border bg-card p-4 shadow-lg [max-height:calc(100%-11rem)]",
                  profileOpen
                    ? "scale-100 opacity-100"
                    : "pointer-events-none scale-[0.15] opacity-0",
                )}
              >
                  <AgentProfileFrame
                    html={agentProfile.html}
                    title={t("{name} profile", { name: agentProfile.name })}
                    slug={agentProfile.slug}
                    name={agentProfile.name}
                    templateId={agentProfile.templateId}
                    fit="natural"
                  />
              </div>
              {/* Thread-loading badge: centered over the profile card while
                  the session index / transcript are still in flight, so a
                  deep-linked thread doesn't masquerade as an empty one. The
                  profile stays readable behind it; pointer-events pass
                  through so the card and its toggle stay interactive. */}
              {threadLoading ? (
                <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
                  <div
                    role="status"
                    className="flex items-center gap-2.5 rounded-full border bg-card/95 px-4 py-2 text-sm font-medium text-muted-foreground shadow-lg ring-1 ring-black/5 backdrop-blur"
                  >
                    <AgentIcon className="size-5 animate-spin text-foreground" />
                    {t("Loading thread…")}
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
          {accessDenied ? (
            <ThreadAccessDeniedNotice
              agentName={conversation.agents[0] ?? conversation.title}
              // Offer the "start your own chat" way out only when the caller
              // could actually run this agent. A private agent someone else
              // owns (the common case for a thread they can't read either)
              // would land them on a hub with a disabled composer.
              agentSlug={
                conversation.agentCanRun === false
                  ? null
                  : (conversation.runtimeAgentSlug ?? null)
              }
              workspaceSlug={workspaceSlug}
            />
          ) : showHydrationSkeleton && !profileEmptyState && !showComputerStarting ? (
            <ChatPanelSkeleton />
          ) : (
          <DispatchSenderContext.Provider value={dispatchSender}>
          <InlineFileReferenceProvider
            attachments={threadAttachmentPreviews}
            onPreview={setAttachmentPreview}
          >
          <AskedQuestionsContext.Provider value={askedQuestionsByTopic}>
          <ComposerQueueProvider value={queueContextValue}>
          <CopilotChatView
            className="agent-os-copilot-chat h-full"
            messages={copilotMessages}
            // `pending` is true while the user's optimistic-send is in
            // flight. `streamingConversationIds.has(...)` covers the
            // reconnect path: refreshing into an in-progress background
            // run also flips this on and keeps it on until the SSE stream
            // ends (or is cancelled). Without the OR, the user would see
            // the "agent is working" indicator only on the initial send
            // and nothing during a mid-tool refresh — exactly the
            // "missing UI to show agent is working on it" gap the user
            // hit between OCR steps.
            isRunning={isRunning}
            inputValue={draft}
            onInputChange={setDraft}
            onSubmitMessage={submitComposer}
            onStop={onCancel}
            hasExplicitThreadId
            welcomeScreen={false}
            dragOver={attachmentsApi.dragOver}
            onDragOver={attachmentsApi.handleDragOver}
            onDragLeave={attachmentsApi.handleDragLeave}
            onDrop={composer.handleAttachmentDrop}
            autoScroll="pin-to-bottom"
            messageView={{
              children: renderStableThreadMessages,
              assistantMessage: AgentOsCopilotAssistantMessage,
              // AgentOsCopilotUserMessage swaps in our own messageRenderer
              // that turns `📎 <filename>` text tokens into inline chip
              // buttons (icon + filename, click opens the existing
              // AttachmentPreviewDialog). It bakes the
              // `agent-os-copilot-user-message`/`agent-os-copilot-user-bubble`
              // classNames back in so the bubble keeps its existing styling.
              userMessage: AgentOsCopilotUserMessage,
            }}
            scrollView={ThreadScrollView}
            // The composer itself is shared with the agent hub — every slot
            // (editor, `+` / `/` / `@` buttons, connection chips, send
            // button) is built by `useAgentOsComposer`. A channel-mirror thread
            // and an unanswered ask_user question replace it with their own
            // notice instead.
            input={
              channelPlatform
                ? channelReadOnlyInputSlot
                : awaitingQuestionAnswer && !composeDespiteQuestion
                  ? questionWaitInputSlot
                  : threadComposerInputSlot
            }
          />
          </ComposerQueueProvider>
          </AskedQuestionsContext.Provider>
          </InlineFileReferenceProvider>
          </DispatchSenderContext.Provider>
          )}
        </AgentOsComposerHost>
        <AttachmentPreviewDialog
          preview={attachmentPreview}
          onOpenChange={(open) => {
            if (!open) setAttachmentPreview(null);
          }}
          onMarkUp={
            channelPlatform || accessDenied
              ? undefined
              : (file) => {
                  setAttachmentPreview(null);
                  composer.imageMarkup.api.open({ kind: "attachment", ...file });
                }
          }
        />
      </CopilotKit>
      </ChatForkContext.Provider>
      </ChatRunRetryContext.Provider>
      </ChatSendErrorContext.Provider>
      </CopilotRunStateContext.Provider>
      </SiteApprovalTailContext.Provider>
      </AskUserTailQuestionContext.Provider>
      </AskUserSettledContext.Provider>
      </ChatComposerContext.Provider>
      </ApprovalStreamContext.Provider>
    </div>
  );
}

/**
 * Fills the whole thread pane — transcript AND composer — when the caller
 * opened a link to a thread they were never granted access to.
 *
 * The composer is *absent*, not disabled: what shipped before this was a
 * blank thread with a live composer, so a member handed someone else's
 * thread link could type a message, send it, and only then be told "session
 * not found" by an error card. The lock has to be visible before the
 * keystrokes, not after them.
 */
function ThreadAccessDeniedNotice({
  agentName,
  agentSlug,
  workspaceSlug,
}: {
  agentName: string;
  agentSlug: string | null;
  workspaceSlug: string;
}) {
  const t = useT();
  return (
    <div className="absolute inset-0 grid place-items-center overflow-y-auto p-6">
      <div className="w-full max-w-md rounded-xl border bg-card px-6 py-7 text-center shadow-sm">
        <div className="mx-auto mb-4 grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
          <Lock className="size-5" />
        </div>
        <h2 className="text-sm font-semibold text-foreground">
          {t("This conversation isn't shared with you")}
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {t(
            "It belongs to another member of this agent computer. Ask whoever sent you the link to share it with you — it will then appear in your conversation list.",
          )}
        </p>
        {agentSlug ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-5"
            onClick={() =>
              updateShellUrl(
                `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?agent=${encodeURIComponent(agentSlug)}`,
              )
            }
          >
            {t("Start your own chat with {agent}", { agent: agentName })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Thrown by the `onSend` flow when the server responds with a non-2xx
 * status or when the runtime/network drops the request mid-flight. Carries
 * the HTTP status (0 for transport-level failures) and the raw response
 * body so `buildSendErrorPayload` can render a user-friendly heading +
 * one-line technical detail in the error card.
 */
class SendFailureError extends Error {
  readonly status: number;
  readonly rawBody: string;
  constructor(status: number, body: string) {
    super(body || `chat failed: ${status}`);
    this.name = "SendFailureError";
    this.status = status;
    this.rawBody = body;
  }
}

type ParsedServerError = {
  error?: string;
  detail?: string;
  body?: string;
};

function tryParseServerErrorJson(raw: string): ParsedServerError | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    return {
      error: typeof obj.error === "string" ? obj.error : undefined,
      detail: typeof obj.detail === "string" ? obj.detail : undefined,
      body: typeof obj.body === "string" ? obj.body : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Maps an `unknown` caught from `onSend` into a renderable error payload.
 * Tries hard to convert server JSON bodies into short, plain-language
 * headings so the user sees "Couldn't reach the agent computer" instead of
 * `chat failed: 500` or the raw `{"error":"..."}` blob.
 */
function buildSendErrorPayload(err: unknown): AgentOsSendErrorPayload {
  if (err instanceof SendFailureError) {
    const parsed = tryParseServerErrorJson(err.rawBody);
    return mapServerErrorToPayload(err.status, parsed, err.rawBody);
  }
  // Non-`SendFailureError` paths: AbortError is filtered earlier, so this
  // is typically a TypeError from the fetch initiator itself (e.g. invalid
  // URL, server unreachable before the request was even started).
  const message = err instanceof Error ? err.message : String(err ?? "");
  return {
    reason: "Couldn't send your message.",
    detail: message || undefined,
    status: 0,
    canRetry: true,
  };
}

function mapServerErrorToPayload(
  status: number,
  parsed: ParsedServerError | null,
  raw: string,
): AgentOsSendErrorPayload {
  // Prefer the structured detail / body the server already provided; only
  // fall back to the raw response text when we couldn't pull anything
  // useful out of the JSON shape. Truncate aggressively — the error card
  // is one-line space, not a stack-trace dumper.
  const detailSource = parsed?.detail || parsed?.body || raw || "";
  const detail = detailSource ? truncateForCard(detailSource) : undefined;
  const lower = (parsed?.detail || "").toLowerCase();
  const looksLikeNetwork = lower.startsWith("network:");

  if (status === 0) {
    return {
      reason: "Couldn't reach the agent computer.",
      detail,
      status,
      canRetry: true,
    };
  }
  if (status === 401) {
    return {
      reason: "Your session expired — refresh and try again.",
      detail,
      status,
      canRetry: false,
    };
  }
  if (status === 403) {
    return {
      reason: parsed?.error || "You don't have access to this chat.",
      detail,
      status,
      canRetry: false,
    };
  }
  if (status === 404) {
    return {
      reason: parsed?.error || "Chat session not found.",
      detail,
      status,
      canRetry: false,
    };
  }
  if (status === 400) {
    return {
      reason: parsed?.error || "That message couldn't be accepted.",
      detail,
      status,
      canRetry: false,
    };
  }
  if (status === 429) {
    return {
      reason: "Rate limited — slow down and try again.",
      detail,
      status,
      canRetry: true,
    };
  }
  if (status === 502 || status === 503 || status === 504) {
    return {
      reason: looksLikeNetwork
        ? "Couldn't reach the agent computer — it may be waking up."
        : "The agent computer is unavailable right now.",
      detail,
      status,
      canRetry: true,
    };
  }
  if (status >= 500) {
    return {
      reason: "Something went wrong on the server.",
      detail,
      status,
      canRetry: true,
    };
  }
  return {
    reason: parsed?.error || `Send failed (${status}).`,
    detail,
    status,
    canRetry: true,
  };
}

function truncateForCard(text: string, max = 220): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1)}…`;
}
