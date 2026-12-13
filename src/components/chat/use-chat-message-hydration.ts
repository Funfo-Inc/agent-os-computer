import * as React from "react";

import {
  dedupeConversationMessages,
  nowTime,
} from "@/components/chat/message-transforms";
import { pageLoadSeedRows } from "@/lib/chat/rejoin-swap";
import { stripAttachmentToolReferences } from "@/lib/chat/attachment-display";
import type { RunFoldSnapshot } from "@/lib/chat/run-fold";
import { composeHydratedTranscript } from "@/lib/chat/transcript-compose";
import { RUNTIME_SLEEP_CHANGED_EVENT } from "@/components/chat/runtime-sleep-context";
import {
  TEMPLATE_BLOCK_TAGS,
  collapseTemplateBlocks,
} from "@/components/chat/slash-command-templates";
import type {
  ChatApproval,
  ChatConversation,
  ChatMessage,
  ChatMessageAttachment,
  ChatToolCall,
} from "@/components/shell/types";
import { useT } from "@/lib/i18n";
import { isRuntimeBootingMessage, sanitizeRuntimeError } from "@/lib/runtime/unavailable";

type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// True while a conversation still carries client-minted, not-yet-persisted
// state: an optimistic user bubble (`start_…` from the Start-chat page or
// `m_<ts>_u` from the composer), an optimistic/reconnect agent bubble, or
// anything mid-stream. Used to decide whether a lingering "session not
// found" 404 is a genuine deletion (safe to drop the row) or just a
// freshly-created thread whose POST /api/chat hasn't committed yet (keep it
// — the live stream and the next sessions poll will reconcile it).
function hasPendingLocalState(conversation: { messages: ChatMessage[] }): boolean {
  return conversation.messages.some(
    (message) =>
      message.status === "streaming" ||
      message.id.startsWith("start_") ||
      message.id.startsWith("agent_reconnect_") ||
      message.id.startsWith("reconnect_pending_") ||
      /^m_\d+_[ua]$/.test(message.id),
  );
}

export function useChatMessageHydration({
  apiFetch,
  conversation,
  setConversations,
  liveRunIdRef,
  streaming = false,
}: {
  apiFetch: ApiFetch;
  conversation: ChatConversation;
  setConversations: React.Dispatch<React.SetStateAction<ChatConversation[]>>;
  /**
   * Run id of the turn this client is currently streaming, if any.
   *
   * `GET …/messages` reports `activeRun` from the control-plane run row, which
   * the runtime only reconciles lazily — so it can say "finished" while the
   * browser is still receiving the turn. When that happens the committed
   * transcript may hold a PARTIAL copy of the same turn, and rendering both it
   * and the live region duplicates the answer. The local stream is the better
   * witness of "a turn is in flight right now", so it also gets a vote.
   */
  liveRunIdRef?: React.RefObject<string | null>;
  /** The transport may still be draining after every text row is complete. */
  streaming?: boolean;
}) {
  const t = useT();
  // Hydrate persisted messages when a session-backed thread is opened. The
  // conversation list arrives with `messages: []` (we only fetch the session
  // index up front); this fills in the actual transcript on demand. Tracked
  // by sessionId in refs so re-renders mid-stream don't refetch and clobber
  // the optimistic streaming bubble. Keep in-flight separate from hydrated:
  // React Strict Mode aborts the first effect pass in dev, and an aborted
  // request must not permanently mark a session as loaded.
  const hydratedSessionsRef = React.useRef<Set<string>>(new Set());
  const hydratingSessionsRef = React.useRef<Set<string>>(new Set());
  const deferredSessionsRef = React.useRef<Set<string>>(new Set());
  // Bumped when the runtime's boot window closes, to re-run hydration for a
  // thread that failed only because nothing was serving yet. Without this the
  // "starting…" placeholder would be the user's final answer until they
  // navigated away and back.
  const [runtimeReadyTick, setRuntimeReadyTick] = React.useState(0);
  React.useEffect(() => {
    const onRuntimeChanged = () => setRuntimeReadyTick((n) => n + 1);
    window.addEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onRuntimeChanged);
    return () => window.removeEventListener(RUNTIME_SLEEP_CHANGED_EVENT, onRuntimeChanged);
  }, []);
  // `hydrating` flips on while we wait for the runtime proxy. The first hit
  // also wakes the agent computer if it was asleep, so this can take a few seconds
  // on a cold tenant — the message area shows a "Loading" indicator while
  // we're in this state.
  const [hydrating, setHydrating] = React.useState(
    () => Boolean(conversation.persisted && conversation.messages.length === 0),
  );
  // Keep transient startup outside the transcript. A session id prevents a
  // slow request for the previous thread from showing its wait state here.
  const [bootingSessionId, setBootingSessionId] = React.useState<string | null>(null);
  const hasStreamingMessage = React.useMemo(
    () => conversation.messages.some((message) => message.status === "streaming"),
    [conversation.messages],
  );
  const showHydrationSkeleton = hydrating && conversation.messages.length === 0;
  React.useEffect(() => {
    if (streaming || liveRunIdRef?.current) return;
    if (!deferredSessionsRef.current.delete(conversation.id)) return;
    hydratedSessionsRef.current.delete(conversation.id);
    setRuntimeReadyTick((n) => n + 1);
  }, [conversation.id, streaming, hasStreamingMessage, liveRunIdRef, hydrating]);
  React.useEffect(() => {
    // A URL-only row (`fromDeepLink`) is fetched too, even though nothing
    // says it's backed by a session yet: that request IS the access probe.
    // Its 404 means "unused thread id, keep the draft", where a persisted
    // row's 404 means "deleted, drop it" — see the two branches below.
    if (!conversation.persisted && !conversation.fromDeepLink) return;
    const isAccessProbe = !conversation.persisted;
    const sessionId = conversation.id;
    if (hydratedSessionsRef.current.has(sessionId)) return;
    if (hydratingSessionsRef.current.has(sessionId)) return;
    // NOTE: do not gate this effect on `hasStreamingMessage`. The runs
    // reconnect effect below can append a streaming "reconnect" bubble in
    // parallel with this hydration; if we depended on `hasStreamingMessage`,
    // its flip-to-true would re-run this effect (cancelling the in-flight
    // fetch via the AbortController cleanup), and the new run would then
    // early-return marking the session "hydrated" without ever processing
    // the response — leaving the thread visibly empty. Preserve streaming
    // bubbles inside the setConversations callback instead so live state
    // and historical transcript coexist.
    const ctrl = new AbortController();
    const hydratingSessions = hydratingSessionsRef.current;
    hydratingSessions.add(sessionId);
    setHydrating(true);
    (async () => {
      try {
        // With no stream of its own (a page load, a thread just opened), ask
        // for the in-flight turn's rows too, so the reply so far is in the
        // first paint instead of arriving after a second round of requests.
        const wantsRunSnapshot = !liveRunIdRef?.current;
        // `history=1`: a chat the caller may only read under the agent's
        // "Share chat history" switch answers with `role: "reader"` instead
        // of a 403, and the page shows it in its read-only view — a reload of
        // one opened from Recents lands there rather than on "not shared".
        const fetchMessages = () =>
          apiFetch(
            `/api/chat/sessions/${encodeURIComponent(sessionId)}/messages?history=1${isAccessProbe ? "&sessionInfo=1" : ""}${wantsRunSnapshot ? "&runSnapshot=1" : ""}`,
            { cache: "no-store", signal: ctrl.signal },
          );
        let res = await fetchMessages();
        // Tolerate the session-creation race for a freshly-started thread.
        // Start-chat opens the thread the instant the optimistic row is
        // added, which can beat the session-creating POST /api/chat to the
        // database — that POST only inserts chat_sessions *after* it has
        // prepared the runtime memory thread (slow on a cold runtime).
        // Until that insert lands, this endpoint answers "session not
        // found" (404), so for a thread that still carries an optimistic
        // bubble an early 404 is "not committed yet", not "deleted". Poll
        // briefly before giving up; the optimistic user bubble stays on
        // screen throughout (no skeleton — the row already has a message),
        // so the thread doesn't flicker. A deep link to an already-deleted
        // thread has no optimistic state, so it skips the grace window and
        // is dropped immediately below.
        const tolerateCreationRace = hasPendingLocalState(conversation);
        let notFoundText = "";
        for (
          let attempt = 0;
          tolerateCreationRace && res.status === 404 && attempt < 8;
          attempt += 1
        ) {
          notFoundText = await res.text().catch(() => "");
          if (!/session not found/i.test(notFoundText)) break;
          await new Promise((resolve) => setTimeout(resolve, 750));
          if (ctrl.signal.aborted) return;
          res = await fetchMessages();
          notFoundText = "";
        }
        if (!res.ok) {
          const text = notFoundText || (await res.text().catch(() => ""));
          // The thread exists in this workspace but was never shared with
          // the caller (someone pasted them the link). Keep the row and
          // flag it: the detail panel renders a "not shared with you"
          // notice and replaces the composer, instead of leaving a live
          // composer whose every send the API rejects.
          if (res.status === 403) {
            if (ctrl.signal.aborted) return;
            setBootingSessionId(null);
            setConversations((prev) =>
              prev.map((c) =>
                c.id === sessionId
                  ? {
                      ...c,
                      accessDenied: true,
                      persisted: false,
                      messages: [],
                      // The row was materialized off the URL, so its title
                      // is the "New chat" placeholder — which reads as the
                      // caller's own empty draft in the sidebar and the
                      // breadcrumb. Name it for what it is instead.
                      title: t("Not shared with you"),
                      preview: t("This conversation isn't shared with you"),
                    }
                  : c,
              ),
            );
            // Deliberately NOT marked hydrated: if the owner shares the
            // thread while the page is open, the next sessions poll clears
            // `accessDenied` and flips `persisted`, and this effect re-runs
            // to load the transcript the caller can now read.
            return;
          }
          // Access probe for a URL-only row: a 404 here means no session
          // has ever been created under this id (a "New chat" tab that was
          // reloaded before its first send, a stale bookmark). That's a
          // usable draft, not a dead thread — leave the row alone, and
          // don't mark it hydrated so the real transcript still loads once
          // the first send persists it.
          if (isAccessProbe) {
            if (res.status === 404 && /session not found/i.test(text)) {
              if (!ctrl.signal.aborted) setBootingSessionId(null);
              return;
            }
            throw new Error(text || `message hydration failed: ${res.status}`);
          }
          // Still missing after the grace window → the chat_sessions row is
          // genuinely gone (e.g. the session's agent was uninstalled, which
          // cascade-deletes its sessions). Drop the stale entry so the dead
          // thread disappears and the parent falls back to another
          // conversation — but never yank a thread that still carries
          // optimistic/streaming local state, which would mean we simply
          // lost the creation-race poll window on a very slow runtime. A
          // missing runtime thread for a still-valid session returns empty
          // messages (200), not a 404, so this only fires for a 404.
          if (res.status === 404 && /session not found/i.test(text)) {
            if (ctrl.signal.aborted) return;
            setBootingSessionId(null);
            setConversations((prev) => {
              const current = prev.find((c) => c.id === sessionId);
              if (current && hasPendingLocalState(current)) return prev;
              return prev.filter((c) => c.id !== sessionId);
            });
            return;
          }
          throw new Error(text || `message hydration failed: ${res.status}`);
        }
        const body = (await res.json()) as {
          messages: {
            id: string;
            role: "user" | "assistant" | "tool" | "system";
            content: string | null;
            status: "complete" | "interrupted" | "streaming" | "error";
            created_at: string;
            sender_user_id?: string | null;
            sender_label?: string | null;
            sender_avatar_url?: string | null;
            sender_is_owner?: boolean | null;
            run_duration_ms?: number | null;
            /** Joined a run already going instead of starting one (a steer). */
            steered?: true;
            attachments?: ChatMessageAttachment[];
            tool_call?: ChatToolCall;
            approval?: ChatApproval;
          }[];
          // Present when this session has a run still in flight. When set, the
          // live reconnect stream owns the trailing (in-flight) assistant turn,
          // so we trim it from the committed transcript below to avoid the
          // replay-on-top-of-hydration double render.
          /** `reader` = read-only under "Share chat history" (session-access.ts). */
          role?: "owner" | "viewer" | "reader";
          personalSession?: { title: string | null; isOwner: boolean };
          activeRun?: {
            id: string;
            userMessageId?: string | null;
            /** Kickoff text for a run whose user message memory hasn't stored yet. */
            kickoff?: string | null;
            /** The turn so far, server-folded, when asked for with `runSnapshot=1`. */
            snapshot?: RunFoldSnapshot;
          } | null;
        };
        const storedMessages = Array.isArray(body.messages) ? body.messages : [];
        if (ctrl.signal.aborted) return;
        // Someone else's chat the caller only reads: the page swaps in its
        // read-only view, which loads the transcript itself. Only the row's
        // flags change here — no composer, run attach or read stamp follows.
        if (body.role === "reader") {
          const firstUserRaw =
            storedMessages.find((message) => message.role === "user")?.content?.trim() ?? "";
          const firstUser = collapseTemplateBlocks(firstUserRaw, TEMPLATE_BLOCK_TAGS);
          setBootingSessionId(null);
          setConversations((prev) =>
            prev.map((c) =>
              c.id === sessionId
                ? {
                    ...c,
                    historyReader: true,
                    persisted: true,
                    fromDeepLink: false,
                    accessDenied: false,
                    isOwner: false,
                    isShared: false,
                    saved: false,
                    unread: false,
                    // A row rebuilt from the URL is titled "New chat"; the
                    // Recents list renames it when it lists the chat.
                    ...(isAccessProbe && firstUser ? { title: firstUser.slice(0, 80) } : null),
                  }
                : c,
            ),
          );
          hydratedSessionsRef.current.add(sessionId);
          return;
        }
        // A terminal status can reach history before this tab drains the SSE
        // tail. Without activeRun there is no anchor for removing the saved
        // copy, so composing it with the local fold duplicates the reply (and
        // tool dedupe can steal cards out of the live region). Keep the current
        // view and load a fresh transcript once the local stream has settled.
        if (!body.activeRun && liveRunIdRef?.current) {
          deferredSessionsRef.current.add(sessionId);
          return;
        }
        deferredSessionsRef.current.delete(sessionId);
        // Two witnesses of "a run is live", each covering the other's blind
        // spot: the server's activeRun row lags runtime reconciliation, and
        // the local stream ref only knows about runs THIS tab attached to.
        // Rows from either run stay protected below — first-wins here would
        // drop the locally-streamed turn whenever a stale or newer server-side
        // run (a queued task, a follow-up send) shadowed it.
        const activeTurnAnchorId = body.activeRun?.userMessageId ?? null;
        const activeRunIds = new Set(
          [body.activeRun?.id, liveRunIdRef?.current].filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          ),
        );
        const hasActiveRun = activeRunIds.size > 0;
        if (ctrl.signal.aborted) return;
        setBootingSessionId(null);
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== sessionId) return c;
            const agentName = c.agents[0] ?? "Agent";
            const hydratedMessagesRaw = storedMessages.map((m) => ({
              id: m.id,
              author:
                m.role === "assistant"
                  ? agentName
                  : m.role === "user"
                    ? "You"
                    : m.role === "system"
                      ? "System"
                      : agentName,
              role:
                m.role === "assistant"
                  ? "agent"
                  : m.role === "user"
                    ? "human"
                    : "system",
              time: new Date(m.created_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
              createdAt: m.created_at,
              senderUserId: m.sender_user_id ?? null,
              senderLabel: m.sender_label ?? null,
              senderAvatarUrl: m.sender_avatar_url ?? null,
              senderIsOwner: m.sender_is_owner ?? null,
              runDurationMs: m.run_duration_ms ?? null,
              ...(m.steered ? { steerId: m.id } : null),
              body: m.content ?? "",
              status:
                m.status === "streaming"
                  ? "streaming"
                  : m.status === "error"
                    ? "error"
                    : m.status === "interrupted"
                      ? "error"
                      : "complete",
              toolCall: m.tool_call,
              approval: m.approval,
              attachments: m.attachments,
            })) satisfies ChatMessage[];
            // The committed transcript stays whole here. Which of its rows
            // belong to the in-flight turn — and therefore give way to the
            // fold's copy — is decided by `composeHydratedTranscript` below,
            // anchored on the user message the active run is answering.
            const hydratedMessages = hydratedMessagesRaw;
            const hydratedIds = new Set(hydratedMessages.map((message) => message.id));
            // Preserve any in-flight UI state from before hydration arrived:
            //   - Local-only error bubbles (failed sends not in runtime memory).
            //   - Streaming bubbles. These come from either (a) the user
            //     kicking off a send between the click and the fetch returning
            //     (we keep their optimistic state) or (b) the runs reconnect
            //     effect attaching to a `waiting_approval` / `running` run
            //     in parallel with this hydration.
            // The old behaviour was to bail out completely when any streaming
            // message was present, which collapsed the hydrated transcript to
            // an empty bubble for any thread with an active background run.
            // Appending instead lets the user see the full history *and* the
            // live stream/optimistic state.
            // History applies this display cleanup (including collapsing blank
            // lines); optimistic sends still carry the submitted text. Compare
            // the same representation so an already-saved user bubble is not
            // mistaken for a pending send and appended below every reply.
            const hydratedHumanBodies = new Set(
              hydratedMessages
                .filter((message) => message.role === "human")
                .map((message) => stripAttachmentToolReferences(message.body))
                .filter((body) => body.length > 0),
            );
            // Reconcile the live stream tail against the committed transcript.
            // The runtime stores one assistant row per turn and never persists a
            // runId, but a streamed tool card and its committed copy share a
            // `toolCallId`. So a run is "already committed" once any of its tool
            // calls appears in the hydrated transcript — collect those runIds.
            // Without this, a turn you navigated away from mid-stream lingers as
            // stale `streaming` rows: the tool cards dedupe away against the
            // hydrated copy (by toolCallId), stranding the interleaved text rows,
            // which then collapse into one misplaced blob — and every line shows
            // twice. We drop the whole committed run's stale rows below instead.
            const hydratedToolCallIds = new Set(
              hydratedMessages
                .map((message) => message.toolCall?.toolCallId)
                .filter((id): id is string => typeof id === "string"),
            );
            const committedRunIds = new Set(
              c.messages
                .filter(
                  (message) =>
                    typeof message.runId === "string" &&
                    message.toolCall?.toolCallId != null &&
                    hydratedToolCallIds.has(message.toolCall.toolCallId),
                )
                .map((message) => message.runId as string),
            );
            // Exact committed agent bodies — catches a stale tool-less turn,
            // where there is no shared toolCallId to identify the run.
            const hydratedAgentBodies = new Set(
              hydratedMessages
                .filter((message) => message.role === "agent")
                .map((message) => message.body.trim())
                .filter((body) => body.length > 0),
            );
            const tail = c.messages.filter(
              (message) => {
                if (hydratedIds.has(message.id)) return false;
                // Run-backed user bubbles are a temporary history projection,
                // not local sends. The next response replaces/removes them.
                if (message.id.startsWith("pending_user_")) return false;
                // A steered message the fold drew inside a turn. While that
                // run is live it is a row of the live region like the rest
                // (kept below, with the region); once the run is over the
                // stored copy, under the same id, is the one to show.
                if (message.steerId && message.runId) {
                  if (activeRunIds.has(message.runId)) return true;
                  if (hydratedIds.has(message.steerId)) return false;
                }
                if (
                  message.role === "human" &&
                  hydratedHumanBodies.has(stripAttachmentToolReferences(message.body))
                ) {
                  return false;
                }
                // The live turn. Every row of it is owned by the run fold (see
                // src/lib/chat/run-fold.ts), which paints the region as one
                // ordered block and is authoritative for it — the committed
                // transcript was trimmed at the last human message precisely so
                // the fold could own everything after. Keep the whole region
                // regardless of per-row status: a completed text bubble or a
                // finished tool card inside a still-running turn is not stale
                // state, and dropping those is what left rejoined threads
                // missing their earlier steps and re-appending them out of
                // order at the bottom.
                if (message.runId && activeRunIds.has(message.runId)) return true;
                // A rejoin's still-"streaming" rows of a run that is no longer
                // live (one painted from a page load's snapshot whose attach
                // never followed it to the end) — the committed transcript
                // now has that turn.
                if (
                  message.runId &&
                  message.status === "streaming" &&
                  message.id.startsWith("agent_reconnect_")
                ) {
                  return false;
                }
                // Drop stale rows from a run already in the committed transcript
                // (matched by runId), and stale agent text already committed
                // verbatim (matched by body, for tool-less turns).
                if (message.role === "agent") {
                  if (message.runId && committedRunIds.has(message.runId)) {
                    return false;
                  }
                  if (
                    !message.toolCall &&
                    !message.approval &&
                    hydratedAgentBodies.has(message.body.trim())
                  ) {
                    return false;
                  }
                }
                return (
                  message.status === "streaming" ||
                  (message.status === "error" &&
                    message.body.trim().length > 0) ||
                  // Preserve optimistic user bubbles whether or not they
                  // carry attachments. The body-match dedupe above drops
                  // them once the runtime commits the message to Mastra
                  // memory, so this is safe; without it, new threads
                  // would flicker through "empty" because the optimistic
                  // bubble seeded by the Start Chat page gets dropped
                  // when hydration races the runtime memory commit.
                  message.role === "human"
                );
              },
            );
            // A URL-only row the probe just confirmed is a real session the
            // caller may read — typically one of their own threads older
            // than the sidebar's first page, so the session index never
            // corrects it. Promote it out of "local draft": pin / rename /
            // delete are gated on `persisted`, and the placeholder title
            // ("New chat") would otherwise outlive a thread full of
            // messages. Title off the first message, like the server does
            // when it creates a session.
            // Collapse what the composer appended (a slash command's canned
            // prompt, the `<agent-mention>` dispatch instruction) before
            // titling — 80 characters of that markup is not a title, and the
            // server stamps the collapsed form too. Nothing left means no
            // words to title by; the existing title stays.
            const firstHumanRaw =
              hydratedMessages.find((message) => message.role === "human")?.body.trim() ?? "";
            const firstHumanBody = collapseTemplateBlocks(firstHumanRaw, TEMPLATE_BLOCK_TAGS);
            const title = body.personalSession?.title?.trim() || firstHumanBody.slice(0, 80);
            const promoted =
              isAccessProbe && (body.personalSession || hydratedMessages.length > 0)
                ? {
                    persisted: true,
                    ...(body.personalSession && {
                      fromDeepLink: false,
                      isOwner: body.personalSession.isOwner,
                      isShared: !body.personalSession.isOwner,
                    }),
                    ...(title && { title }),
                    ...(firstHumanBody && { preview: firstHumanBody.slice(0, 80) }),
                  }
                : null;
            // The live turn stays at the bottom — see composeHydratedTranscript.
            // Everything else renders
            // in Mastra storage order: the runtime guarantees one user + one
            // assistant row per turn with parts in emission order, so nothing
            // here re-sorts by timestamp.
            const localLiveRegion = tail.filter(
              (message) => message.runId && activeRunIds.has(message.runId),
            );
            // The reply so far for a run this view has no rows of yet (a page
            // load): paint the server's fold now. The attach that follows
            // swaps its own, fresher catch-up in for these rows in one step.
            const liveRegion = [
              ...localLiveRegion,
              ...pageLoadSeedRows({
                activeRun: body.activeRun ?? null,
                localLiveRegion,
                agentName,
                time: nowTime(),
              }),
            ];
            const localTail = tail.filter(
              (message) => !(message.runId && activeRunIds.has(message.runId)),
            );
            // A ticket run's kickoff message does not exist in memory until the
            // run ends, so without this the thread shows an agent working with
            // no sign of what it was asked. Rendered as the head of the live
            // turn; the server stops sending it the moment the real row lands.
            const kickoffRow: ChatMessage[] =
              body.activeRun?.kickoff && body.activeRun.id
                ? [
                    {
                      id: `kickoff_${body.activeRun.id}`,
                      author: "You",
                      role: "human",
                      time: nowTime(),
                      body: body.activeRun.kickoff,
                    },
                  ]
                : [];
            return {
              ...c,
              ...promoted,
              messages: dedupeConversationMessages(
                composeHydratedTranscript({
                  committed: hydratedMessages,
                  liveRegion,
                  localTail: [...localTail, ...kickoffRow],
                  activeTurnAnchorId,
                  hasActiveRun,
                }),
              ),
            };
          }),
        );
        hydratedSessionsRef.current.add(sessionId);
      } catch (err) {
        if (ctrl.signal.aborted || (err as { name?: string } | null)?.name === "AbortError") return;
        hydratedSessionsRef.current.delete(sessionId);
        const message = err instanceof Error ? err.message : String(err);
        // A runtime that is waking or mid-redeploy has no instance serving yet,
        // so this read fails with a 503 — a normal window with a known end, not
        // a lost thread. Show the dedicated waiting state and let the retry
        // above reload the transcript by itself once the boot window closes.
        const booting = isRuntimeBootingMessage(message);
        setBootingSessionId(booting ? sessionId : null);
        if (booting) return;
        setConversations((prev) =>
          prev.map((c) => {
            if (c.id !== sessionId) return c;
            if (c.messages.length > 0) return c;
            return {
              ...c,
              messages: [
                {
                  id: `hydrate_error_${sessionId}`,
                  author: "System",
                  role: "system",
                  time: nowTime(),
                  body: `${t("Couldn't load this thread's messages")}: ${sanitizeRuntimeError(message)}`,
                  status: "error",
                },
              ],
            };
          }),
        );
      } finally {
        hydratingSessions.delete(sessionId);
        if (!ctrl.signal.aborted) setHydrating(false);
      }
    })();
    return () => {
      ctrl.abort();
      hydratingSessions.delete(sessionId);
    };
    // `conversation` is read once at effect start (for the creation-race
    // check) but intentionally kept out of the deps: hydration must key on
    // (id, persisted, fromDeepLink) only, or every streamed message delta would re-run it
    // and clobber the in-flight transcript. The final removal guard reads
    // live state inside setConversations, so the stale closure is safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    apiFetch,
    conversation.id,
    conversation.persisted,
    conversation.fromDeepLink,
    setConversations,
    t,
    // Re-hydrate when a boot window closes: the previous attempt may have
    // failed only because nothing was serving. Safe to re-run — the guards
    // above skip any session already hydrated or in flight, so this is a no-op
    // for every thread that loaded fine.
    runtimeReadyTick,
  ]);

  const markSessionHydrated = React.useCallback((sessionId: string) => {
    hydratedSessionsRef.current.add(sessionId);
  }, []);

  /**
   * Refresh history when remote activity changes, or an attach starts/ends.
   * The fold protects the live response; history supplies the sender's user
   * message and replaces the temporary rows once the turn commits.
   */
  const rehydrateSession = React.useCallback((sessionId: string) => {
    // An explicit refresh (such as attach completion) also satisfies a
    // deferred one; don't start it twice on the same completion render.
    deferredSessionsRef.current.delete(sessionId);
    hydratedSessionsRef.current.delete(sessionId);
    setRuntimeReadyTick((n) => n + 1);
  }, []);

  return {
    markSessionHydrated,
    rehydrateSession,
    hasStreamingMessage,
    showHydrationSkeleton,
    waitingForComputer: bootingSessionId === conversation.id && conversation.messages.length === 0,
  };
}
